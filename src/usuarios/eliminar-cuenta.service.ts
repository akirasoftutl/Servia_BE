import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  FieldValue,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { SupabaseService } from '../comun/supabase/supabase.service.js';
import { normalizarFoto } from '../negocios/fotos.util.js';
import {
  anonimizarAviso,
  MAX_RESERVAS_EN_409,
  reservasQueImpiden,
  type ReservaQueImpide,
} from './cliente-eliminado.util.js';
import { FotoPerfilService } from './foto-perfil.service.js';

/** Tope de operaciones de un lote de Firestore. */
const LOTE = 500;
/** Tope de valores de un filtro `in` en Firestore. */
const MAX_IN = 30;

const MENSAJE_REINTENTAR =
  'No se pudo eliminar tu cuenta. Vuelve a intentarlo en unos minutos.';
const MENSAJE_AUTH =
  'No se pudo eliminar tu usuario. Vuelve a intentarlo en unos minutos.';

/**
 * Eliminar la cuenta del cliente (HU-C14, T18, Servia_BE#116). El uid llega
 * siempre del token (RN-04).
 *
 * Orden (criterio 6 de la issue). Authentication se borra ANTES de la limpieza:
 *
 *  1. Transacción: lee reservas futuras (409 si hay Pendiente/Confirmada) y
 *     marca la cuenta (`usuarios/{uid}.eliminandoEn`). La marca la rechaza
 *     `ReservasClienteService.crear`, que lee el mismo documento en su
 *     transacción: una reserva nueva y la baja se serializan y no pueden ganar
 *     las dos.
 *  2. Borra el usuario de Authentication. Si falla (salvo `auth/user-not-found`,
 *     que cuenta como hecho) responde 503 y, como todavía no se borró nada,
 *     QUITA la marca: el perfil, los tokens y todo lo demás siguen intactos y
 *     la cuenta sigue usable. Repetir la petición es seguro.
 *  3. Limpieza de mejor esfuerzo. Desde aquí el cliente ya no puede iniciar
 *     sesión y la respuesta es 204 pase lo que pase: cada fallo se registra con
 *     el uid (sin datos personales) y los demás pasos se intentan igual. Pasos:
 *     avisos propios, avisos del negocio anonimizados, subcolecciones de
 *     `usuarios/{uid}` (tokens, preferencias, límites, favoritos,
 *     favoritosServicios y las que vengan), foto en Supabase y, al final,
 *     `usuarios/{uid}`.
 *
 * Qué queda huérfano si la limpieza falla, y por qué no hay reintento: el
 * token del cliente deja de servir al borrarse su usuario, así que repetir
 * `DELETE /usuarios/yo` ya no es posible. Quedan avisos, subcolecciones o la
 * foto sin borrar. Rastro recuperable: `usuarios/{uid}` solo se borra si todos
 * los pasos de Firestore terminaron; si alguno falló, el documento sigue con
 * `eliminandoEn` (y su `foto`, y el nombre que usa la anonimización), así que
 * soporte o un barrido puede encontrarlo (`eliminandoEn != null`), terminar la
 * limpieza y borrarlo. Mientras tanto la marca impide crear reservas. Una foto
 * que falla en Supabase solo se registra y no retiene el perfil (la issue).
 *
 * Las reservas no se tocan: no copian nombre, teléfono ni correo, solo
 * `clienteUid`; el negocio ve «Cliente eliminado» porque el perfil ya no
 * existe o está marcado (ver `contactoDeCliente`).
 */
@Injectable()
export class EliminarCuentaService {
  private readonly logger = new Logger(EliminarCuentaService.name);

  constructor(
    private readonly firebase: FirebaseService,
    private readonly fotoPerfil: FotoPerfilService,
    private readonly supabase: SupabaseService,
  ) {}

  async eliminar(uid: string): Promise<void> {
    const db = this.firebase.firestore();

    let nombre = '';
    let foto: unknown;
    try {
      ({ nombre, foto } = await this.bloquearCuenta(db, uid));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `No se pudo comprobar la baja de la cuenta del cliente ${uid}.`,
        error,
      );
      throw new ServiceUnavailableException(MENSAJE_REINTENTAR);
    }

    // Todavía no se borró nada: si Authentication falla se quita la marca y
    // la cuenta queda intacta y usable.
    try {
      await this.borrarUsuarioDeAuth(uid);
    } catch (error) {
      await this.quitarMarca(db, uid);
      throw error;
    }

    await this.limpiar(db, uid, nombre, foto);
  }

  /**
   * Paso 3. Mejor esfuerzo: nunca lanza. Cada paso va por separado para que
   * uno que falla no deje sin hacer los demás. El perfil se borra solo si
   * todo lo de Firestore terminó; si no, queda como rastro (ver arriba).
   */
  private async limpiar(
    db: Firestore,
    uid: string,
    nombre: string,
    foto: unknown,
  ): Promise<void> {
    const fallos: string[] = [];
    const paso = async (nombrePaso: string, accion: () => Promise<void>) => {
      try {
        await accion();
      } catch (error) {
        fallos.push(nombrePaso);
        this.logger.error(
          `Cliente ${uid} ya borrado de Authentication; falló la limpieza (${nombrePaso}) y queda sin borrar.`,
          error,
        );
      }
    };

    await paso('avisos propios', () => this.borrarAvisosPropios(db, uid));
    await paso('avisos del negocio', () =>
      this.anonimizarAvisosDelNegocio(db, uid, nombre),
    );
    await paso('subcolecciones', () => this.borrarSubcolecciones(db, uid));
    await this.borrarFoto(uid, foto);
    if (fallos.length > 0) {
      this.logger.error(
        `Cliente ${uid}: usuarios/${uid} se conserva con eliminandoEn porque falló la limpieza (${fallos.join(', ')}); hay que terminarla a mano.`,
      );
      return;
    }
    await paso('perfil', async () => {
      await db.collection('usuarios').doc(uid).delete();
    });
  }

  /**
   * Quita `eliminandoEn` cuando Authentication falló, para que la cuenta siga
   * usable. Si tampoco se puede (o el perfil ya no existe), solo se registra:
   * un reintento de la baja no necesita que la marca se haya quitado.
   */
  private async quitarMarca(db: Firestore, uid: string): Promise<void> {
    try {
      await db
        .collection('usuarios')
        .doc(uid)
        .update({ eliminandoEn: FieldValue.delete() });
    } catch (error) {
      this.logger.error(
        `No se pudo quitar eliminandoEn de la cuenta del cliente ${uid} tras fallar Authentication.`,
        error,
      );
    }
  }

  /**
   * Paso 1. Una sola transacción: lee las reservas futuras y el perfil, y solo
   * si ninguna reserva impide la baja marca la cuenta. Si el perfil no
   * existe no marca nada.
   */
  private async bloquearCuenta(
    db: Firestore,
    uid: string,
  ): Promise<{ nombre: string; foto: unknown }> {
    const perfilRef = db.collection('usuarios').doc(uid);
    return db.runTransaction(async (tx) => {
      const ahora = new Date();
      const [perfil, futuras] = await Promise.all([
        tx.get(perfilRef),
        tx.get(
          db
            .collection('reservas')
            .where('clienteUid', '==', uid)
            .where('inicio', '>', ahora),
        ),
      ]);

      const impiden = reservasQueImpiden(futuras.docs, ahora);
      if (impiden.length > 0) throw conflictoPorReservas(impiden);

      const datos = perfil.exists ? (perfil.data() ?? {}) : {};
      // Defensa adicional al claim del token: solo cuentas de cliente (RN-09).
      if (datos.tipo !== undefined && datos.tipo !== 'cliente') {
        throw new ForbiddenException(
          'Esta ruta solo está disponible para cuentas de cliente.',
        );
      }
      if (perfil.exists && datos.eliminandoEn == null) {
        tx.update(perfilRef, { eliminandoEn: FieldValue.serverTimestamp() });
      }
      return {
        nombre: typeof datos.nombre === 'string' ? datos.nombre : '',
        foto: datos.foto,
      };
    });
  }

  /** Limpieza: los avisos del cliente: se leen de a un lote y se borran. */
  private async borrarAvisosPropios(db: Firestore, uid: string): Promise<void> {
    for (;;) {
      const pagina = await db
        .collection('notificaciones')
        .where('uid', '==', uid)
        .limit(LOTE)
        .get();
      if (pagina.empty) return;
      const lote = db.batch();
      for (const aviso of pagina.docs) lote.delete(aviso.ref);
      await lote.commit();
    }
  }

  /**
   * Limpieza: los avisos del negocio sobre las reservas del cliente (nueva
   * solicitud, cancelación, reprogramación) llevan su nombre en el texto.
   * Recorre las reservas del cliente por páginas y reescribe esos avisos por
   * lotes. Sin nombre (perfil sin el campo) no hay nada que hacer.
   */
  private async anonimizarAvisosDelNegocio(
    db: Firestore,
    uid: string,
    nombre: string,
  ): Promise<void> {
    if (nombre.trim().length === 0) return;

    let ultima: QueryDocumentSnapshot | undefined;
    for (;;) {
      let consulta = db
        .collection('reservas')
        .where('clienteUid', '==', uid)
        .orderBy('inicio')
        .select('inicio')
        .limit(LOTE);
      if (ultima) consulta = consulta.startAfter(ultima);
      const reservas = await consulta.get();
      if (reservas.empty) return;
      ultima = reservas.docs[reservas.size - 1];

      const ids = reservas.docs.map((reserva) => reserva.id);
      for (let i = 0; i < ids.length; i += MAX_IN) {
        const avisos = await db
          .collection('notificaciones')
          .where('reservaId', 'in', ids.slice(i, i + MAX_IN))
          .get();
        let lote = db.batch();
        let enLote = 0;
        for (const aviso of avisos.docs) {
          const datos = aviso.data();
          // Solo los avisos del negocio; los del cliente ya se borraron.
          if (datos.uid === uid || typeof datos.cuerpo !== 'string') continue;
          const cuerpo = anonimizarAviso(datos.cuerpo, nombre);
          if (cuerpo === null) continue;
          lote.update(aviso.ref, { cuerpo });
          if (++enLote === LOTE) {
            await lote.commit();
            lote = db.batch();
            enLote = 0;
          }
        }
        if (enLote > 0) await lote.commit();
      }

      if (reservas.size < LOTE) return;
    }
  }

  /** Limpieza: `tokens`, `preferencias`, `limites`, `favoritos`, `favoritosServicios` y cualquier otra. */
  private async borrarSubcolecciones(
    db: Firestore,
    uid: string,
  ): Promise<void> {
    const colecciones = await db
      .collection('usuarios')
      .doc(uid)
      .listCollections();
    for (const coleccion of colecciones) {
      await db.recursiveDelete(coleccion);
    }
  }

  /**
   * Limpieza: borra la foto de perfil de Supabase. La issue dice que si Supabase
   * falla o no está configurado solo se registra y la baja sigue: el archivo
   * queda huérfano, pero la cuenta no se queda a medias por un servicio ajeno.
   */
  private async borrarFoto(uid: string, foto: unknown): Promise<void> {
    const url = normalizarFoto(foto)?.url;
    if (!url) return;
    try {
      this.supabase.verificarConfigurado();
    } catch {
      this.logger.warn(
        `Supabase no está configurado: la foto ${this.supabase.rutaDesdeUrl(url) ?? url} del cliente ${uid} sigue en el almacenamiento y hay que borrarla a mano.`,
      );
      return;
    }
    try {
      await this.fotoPerfil.borrarArchivo(uid, foto);
    } catch (error) {
      this.logger.error(
        `No se pudo borrar la foto del cliente ${uid} de Supabase; sigue en el almacenamiento.`,
        error,
      );
    }
  }

  /** Paso 2. Lanza 503 si falla; `auth/user-not-found` cuenta como hecho. */
  private async borrarUsuarioDeAuth(uid: string): Promise<void> {
    try {
      await this.firebase.auth().deleteUser(uid);
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'auth/user-not-found') {
        return;
      }
      this.logger.error(
        `No se pudo eliminar al usuario ${uid} de Firebase Authentication; no se borró nada más.`,
        error,
      );
      throw new ServiceUnavailableException(MENSAJE_AUTH);
    }
  }
}

function conflictoPorReservas(impiden: ReservaQueImpide[]): ConflictException {
  const visibles = impiden.slice(0, MAX_RESERVAS_EN_409);
  const resto = impiden.length - visibles.length;
  const folios =
    visibles.map((reserva) => reserva.folio).join(', ') +
    (resto > 0 ? ` y ${resto} más` : '');
  return new ConflictException({
    statusCode: 409,
    message: `No puedes eliminar tu cuenta porque tienes reservas pendientes o confirmadas: ${folios}. Cancélalas o espera a que terminen.`,
    error: 'Conflict',
    total: impiden.length,
    reservas: visibles,
  });
}
