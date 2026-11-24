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
 * Orden y reintento. Primero se comprueba que no haya reservas por atender y
 * se marca la cuenta (`usuarios/{uid}.eliminandoEn`) en UNA transacción; luego
 * se limpia por pasos y Firebase Authentication se borra al FINAL. Si algo
 * falla a medias el usuario sigue en Authentication y repetir `DELETE
 * /usuarios/yo` retoma el trabajo: cada paso tolera lo que ya se hizo.
 *
 *  1. Transacción: lee reservas futuras (409 si hay Pendiente/Confirmada) y
 *     marca la cuenta. La marca la rechaza `ReservasClienteService.crear`, que
 *     lee el mismo documento en su transacción: una reserva nueva y la baja se
 *     serializan y no pueden ganar las dos.
 *  2. Borra los avisos del propio cliente (`notificaciones.uid`).
 *  3. Cambia el nombre del cliente por «Cliente eliminado» en los avisos que
 *     recibió el negocio por sus reservas.
 *  4. Borra las subcolecciones de `usuarios/{uid}` (tokens, preferencias,
 *     límites, favoritos y las que vengan).
 *  5. Borra la foto en Supabase (si falla o no está configurado solo se
 *     registra: la baja continúa).
 *  6. Borra `usuarios/{uid}`.
 *  7. Borra el usuario de Authentication.
 *
 * Las reservas no se tocan: no copian nombre, teléfono ni correo, solo
 * `clienteUid`; el negocio ve «Cliente eliminado» porque ya no existe el
 * perfil (ver `contactoDeCliente`).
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
      await this.borrarAvisosPropios(db, uid);
      await this.anonimizarAvisosDelNegocio(db, uid, nombre);
      await this.borrarSubcolecciones(db, uid);
      await this.borrarFoto(uid, foto);
      await db.collection('usuarios').doc(uid).delete();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `No se pudo terminar de eliminar la cuenta del cliente ${uid}; repetir la petición la retoma.`,
        error,
      );
      throw new ServiceUnavailableException(MENSAJE_REINTENTAR);
    }

    await this.borrarUsuarioDeAuth(uid);
  }

  /**
   * Paso 1. Una sola transacción: lee las reservas futuras y el perfil, y solo
   * si ninguna reserva impide la baja marca la cuenta. Si el perfil ya no
   * existe (reintento tras un fallo a medias) sigue sin marcar nada.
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

  /** Paso 2. Los avisos del cliente: se leen de a un lote y se borran. */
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
   * Paso 3. Los avisos del negocio sobre las reservas del cliente (nueva
   * solicitud, cancelación, reprogramación) llevan su nombre en el texto.
   * Recorre las reservas del cliente por páginas y reescribe esos avisos por
   * lotes. Sin nombre (reintento con el perfil ya borrado) no hay nada que
   * hacer: el paso 3 siempre termina antes de borrar el perfil.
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

  /** Paso 4. `tokens`, `preferencias`, `limites`, `favoritos` y cualquier otra. */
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
   * Paso 5. Borra la foto de perfil de Supabase. La issue dice que si Supabase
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

  /** Paso 7. Último, para que un fallo anterior se pueda reintentar con la sesión. */
  private async borrarUsuarioDeAuth(uid: string): Promise<void> {
    try {
      await this.firebase.auth().deleteUser(uid);
    } catch (error) {
      // Idempotente: si Authentication ya no lo tiene, la baja está hecha.
      if ((error as { code?: string } | null)?.code === 'auth/user-not-found') {
        return;
      }
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `No se pudo eliminar al usuario ${uid} de Firebase Authentication; su perfil y datos ya se borraron, repetir la petición lo termina.`,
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
