import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  DocumentSnapshot,
  Query,
  QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  fechaAUtc,
  normalizarZonaHoraria,
} from '../reservas/fechas-reserva.util.js';
import type { PreferenciasNotificacionesDto } from './dto/preferencias-notificaciones.dto.js';
import type { EliminarTokenDto } from './dto/eliminar-token.dto.js';
import type { ListarNotificacionesDto } from './dto/listar-notificaciones.dto.js';
import type { RegistrarTokenDto } from './dto/registrar-token.dto.js';
import type {
  NotificacionDto,
  RespuestaNotificacionesDto,
} from './dto/respuesta-notificacion.dto.js';
import {
  CODIGOS_TOKEN_INVALIDO,
  ICONO_PUSH_WEB,
} from './notificaciones.constantes.js';
import {
  cuerpoNuevaSolicitud,
  cuerpoRecordatorioCita,
  cuerpoRecordatorioCitaNegocio,
  cuerpoReservaCanceladaPorCliente,
  cuerpoReservaCanceladaPorNegocio,
  cuerpoReservaConfirmada,
  cuerpoReservaRechazada,
  cuerpoReservaReprogramada,
  cuerpoReservaVencida,
  cuerpoSolicitudRegistrada,
} from './notificaciones-texto.util.js';

export interface NotificarDto {
  uid: string;
  tipo: string;
  reservaId?: string | null;
  titulo: string;
  cuerpo: string;
}

export interface AvisoSolicitudRegistrada {
  uid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
  venceEn: Date;
  negocioId: string;
}

export interface AvisoReservaConfirmada {
  uid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
  negocioId: string;
}

export interface AvisoReservaRechazada {
  uid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  motivo: string;
}

export interface AvisoReservaVencida {
  uid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
}

export interface AvisoReservaCanceladaPorNegocio extends AvisoReservaConfirmada {
  motivo: string;
}

export interface AvisoNuevaSolicitud {
  negocioId: string;
  clienteUid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
  venceEn: Date;
}

export interface AvisoReservaCanceladaPorCliente {
  negocioId: string;
  clienteUid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
}

/** Aviso al negocio cuando el cliente mueve una reserva (HU-N69). */
export interface AvisoReservaReprogramada {
  negocioId: string;
  clienteUid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicioAnterior: Date;
  inicioNuevo: Date;
}

/** Recordatorio de la cita al cliente (HU-C79, BE#112). */
export interface AvisoRecordatorioCita {
  negocioId: string;
  clienteUid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
}

interface CursorNotificaciones {
  uid: string;
  creadaEn: string;
  id: string;
}

/**
 * Tokens de FCM, avisos y push de Servia (MVP-28, MVP-29, D9, RN-60).
 *
 * El módulo sirve para clientes y negocios. El `uid` siempre sale del token de
 * sesión, nunca del cuerpo. `notificar` se llama después de que la operación
 * de la reserva terminó y nunca la deshace ni la rompe: cualquier fallo se
 * registra en el log.
 */
@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);

  constructor(private readonly firebase: FirebaseService) {}

  // HU-N109, RN-06/RN-46: la ruta se deriva exclusivamente del token.
  private preferenciasDe(uid: string) {
    return this.firebase
      .firestore()
      .collection('usuarios')
      .doc(uid)
      .collection('preferencias')
      .doc('notificaciones');
  }

  async obtenerPreferencias(
    usuario: UsuarioAutenticado | undefined,
  ): Promise<PreferenciasNotificacionesDto> {
    const datos = (await this.preferenciasDe(this.uidDe(usuario)).get()).data();
    return {
      nuevaSolicitud: datos?.nuevaSolicitud !== false,
      reservaCancelada: datos?.reservaCancelada !== false,
      recordatorioCita: datos?.recordatorioCita !== false,
    };
  }

  async guardarPreferencias(
    usuario: UsuarioAutenticado | undefined,
    dto: PreferenciasNotificacionesDto,
  ): Promise<PreferenciasNotificacionesDto> {
    const referencia = this.preferenciasDe(this.uidDe(usuario));
    // BE#112: recordatorioCita es opcional en el PUT; sin él se conserva lo
    // guardado para que un panel anterior no lo apague sin querer.
    const recordatorioCita =
      dto.recordatorioCita ??
      (await referencia.get()).data()?.recordatorioCita !== false;
    const preferencias = {
      nuevaSolicitud: dto.nuevaSolicitud,
      reservaCancelada: dto.reservaCancelada,
      recordatorioCita,
    };
    await referencia.set(preferencias);
    return preferencias;
  }

  /** Guarda el token del usuario; el id es el SHA-256 del token en hexadecimal. */
  async registrarToken(
    usuario: UsuarioAutenticado | undefined,
    dto: RegistrarTokenDto,
  ): Promise<void> {
    const uid = this.uidDe(usuario);
    const token = dto.token.trim();
    const id = hashToken(token);
    const db = this.firebase.firestore();
    const ahora = new Date();

    // Un token solo pertenece a un usuario a la vez. Si estaba activo en otra
    // cuenta (mismo teléfono o navegador), se desactiva allí.
    const existentes = await db
      .collectionGroup('tokens')
      .where('token', '==', token)
      .get();
    const propios = existentes.docs.filter(
      (documento) => this.duenoDelToken(documento) === uid,
    );
    const ajenos = existentes.docs.filter(
      (documento) => this.duenoDelToken(documento) !== uid,
    );

    const lote = db.batch();
    let escribir = false;
    for (const documento of ajenos) {
      lote.update(documento.ref, { activo: false, actualizadoEn: ahora });
      escribir = true;
    }
    for (const documento of propios) {
      // Idempotente: conserva creadoEn y solo refresca actualizadoEn. Si el
      // token estaba desactivado (por ejemplo, tras cerrar sesión), se activa.
      lote.update(documento.ref, {
        token,
        plataforma: dto.plataforma,
        activo: true,
        actualizadoEn: ahora,
      });
      escribir = true;
    }
    if (escribir) {
      await lote.commit();
    }

    if (propios.length === 0) {
      await db
        .collection('usuarios')
        .doc(uid)
        .collection('tokens')
        .doc(id)
        .set({
          token,
          plataforma: dto.plataforma,
          activo: true,
          creadoEn: ahora,
          actualizadoEn: ahora,
        });
    }
  }

  /** Desactiva el token del usuario; responde igual si no existía. */
  async eliminarToken(
    usuario: UsuarioAutenticado | undefined,
    dto: EliminarTokenDto,
  ): Promise<void> {
    const uid = this.uidDe(usuario);
    const token = dto.token.trim();
    const db = this.firebase.firestore();

    const encontrados = await db
      .collectionGroup('tokens')
      .where('token', '==', token)
      .get();
    const propios = encontrados.docs.filter(
      (documento) =>
        this.duenoDelToken(documento) === uid &&
        documento.data()?.activo !== false,
    );
    if (propios.length === 0) {
      return;
    }

    const ahora = new Date();
    const lote = db.batch();
    for (const documento of propios) {
      lote.update(documento.ref, { activo: false, actualizadoEn: ahora });
    }
    await lote.commit();
  }

  /** Lista los avisos del usuario, del más nuevo al más viejo. */
  async listar(
    usuario: UsuarioAutenticado | undefined,
    filtro: ListarNotificacionesDto,
  ): Promise<RespuestaNotificacionesDto> {
    const uid = this.uidDe(usuario);
    const db = this.firebase.firestore();
    const cursor = await this.cursorDe(uid, filtro.cursor);

    let consulta: Query = db
      .collection('notificaciones')
      .where('uid', '==', uid)
      .orderBy('creadaEn', 'desc');
    if (cursor) {
      consulta = consulta.startAfter(cursor);
    }

    const snapshot = await consulta.limit(filtro.limite + 1).get();
    const documentos = snapshot.docs.slice(0, filtro.limite);
    const siguiente =
      snapshot.docs.length > filtro.limite && documentos.length > 0
        ? this.codificarCursor(uid, documentos[documentos.length - 1])
        : null;

    // El conteo es del usuario completo, no solo de la página.
    const noLeidas = (
      await db
        .collection('notificaciones')
        .where('uid', '==', uid)
        .where('leida', '==', false)
        .count()
        .get()
    ).data().count;

    return {
      items: documentos.map((documento) =>
        this.aNotificacion(documento.id, documento.data() ?? {}),
      ),
      noLeidas,
      siguiente,
    };
  }

  /** Marca un aviso como leído; 404 si no es del usuario. */
  async marcarLeida(
    usuario: UsuarioAutenticado | undefined,
    id: string,
  ): Promise<NotificacionDto> {
    const uid = this.uidDe(usuario);
    if (
      !id ||
      id.trim().length === 0 ||
      id.includes('/') ||
      id === '.' ||
      id === '..'
    ) {
      throw new NotFoundException('El aviso no existe.');
    }
    const referencia = this.firebase
      .firestore()
      .collection('notificaciones')
      .doc(id);
    const snapshot = await referencia.get();
    if (!snapshot.exists || snapshot.data()?.uid !== uid) {
      throw new NotFoundException('El aviso no existe.');
    }

    const datos = snapshot.data() ?? {};
    if (datos.leida !== true) {
      await referencia.update({ leida: true });
      datos.leida = true;
    }
    return this.aNotificacion(snapshot.id, datos);
  }

  /**
   * Crea el aviso y manda el push a los tokens activos del usuario.
   *
   * No lanza errores: se invoca después de la transacción de la reserva, así
   * que un fallo de Firestore o de FCM solo se registra en el log.
   */
  async notificar(datos: NotificarDto): Promise<void> {
    try {
      const db = this.firebase.firestore();
      const referencia = db.collection('notificaciones').doc();
      await referencia.set({
        uid: datos.uid,
        tipo: datos.tipo,
        reservaId: datos.reservaId ?? null,
        titulo: datos.titulo,
        cuerpo: datos.cuerpo,
        leida: false,
        creadaEn: new Date(),
      });

      // La bandeja siempre se crea antes de consultar la preferencia de push (D9).
      if (
        datos.tipo === 'NUEVA_SOLICITUD' ||
        datos.tipo === 'RESERVA_REPROGRAMADA' ||
        datos.tipo === 'RESERVA_CANCELADA_CLIENTE' ||
        datos.tipo === 'RECORDATORIO_CITA_NEGOCIO'
      ) {
        const preferencias = await this.obtenerPreferencias({
          uid: datos.uid,
          tipo: 'negocio',
        });
        if (datos.tipo === 'RECORDATORIO_CITA_NEGOCIO') {
          // BE#112, T15: el recordatorio del negocio solo controla el push.
          if (!preferencias.recordatorioCita) return;
        } else if (
          // Reprogramar es una solicitud que vuelve a esperar al negocio: usa
          // la preferencia de nuevas solicitudes (HU-N69, T15).
          datos.tipo === 'NUEVA_SOLICITUD' ||
          datos.tipo === 'RESERVA_REPROGRAMADA'
            ? !preferencias.nuevaSolicitud
            : !preferencias.reservaCancelada
        )
          return;
      }
      await this.enviarPush(datos.uid, referencia.id, datos);
    } catch (error) {
      this.logger.error(
        `No se pudo crear o enviar el aviso ${datos.tipo} para ${datos.uid}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /** Aviso al cliente cuando su solicitud se registra (POST /reservas). */
  async avisarSolicitudRegistrada(
    datos: AvisoSolicitudRegistrada,
  ): Promise<void> {
    const zonaHoraria = await this.zonaHorariaDelNegocio(datos.negocioId);
    await this.notificar({
      uid: datos.uid,
      tipo: 'SOLICITUD_REGISTRADA',
      reservaId: datos.reservaId,
      titulo: 'Solicitud enviada',
      cuerpo: cuerpoSolicitudRegistrada({
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        venceEn: datos.venceEn,
        zonaHoraria,
      }),
    });
  }

  /** Aviso al cliente cuando el negocio confirma su reserva (MVP-24). */
  async avisarReservaConfirmada(datos: AvisoReservaConfirmada): Promise<void> {
    const zonaHoraria = await this.zonaHorariaDelNegocio(datos.negocioId);
    await this.notificar({
      uid: datos.uid,
      tipo: 'RESERVA_CONFIRMADA',
      reservaId: datos.reservaId,
      titulo: 'Reserva confirmada',
      cuerpo: cuerpoReservaConfirmada({
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        zonaHoraria,
      }),
    });
  }

  /** Aviso al cliente cuando el negocio rechaza su solicitud (MVP-24). */
  async avisarReservaRechazada(datos: AvisoReservaRechazada): Promise<void> {
    await this.notificar({
      uid: datos.uid,
      tipo: 'RESERVA_RECHAZADA',
      reservaId: datos.reservaId,
      titulo: 'Reserva rechazada',
      cuerpo: cuerpoReservaRechazada({
        folio: datos.folio,
        servicio: datos.servicioNombre,
        motivo: datos.motivo,
      }),
    });
  }

  /** Aviso al cliente cuando vence una solicitud (MVP-25). */
  async avisarReservaVencida(datos: AvisoReservaVencida): Promise<void> {
    await this.notificar({
      uid: datos.uid,
      tipo: 'RESERVA_VENCIDA',
      reservaId: datos.reservaId,
      titulo: 'Solicitud vencida',
      cuerpo: cuerpoReservaVencida({
        folio: datos.folio,
        servicio: datos.servicioNombre,
      }),
    });
  }

  /** Aviso al cliente cuando el negocio cancela la reserva (MVP-26). */
  async avisarReservaCanceladaPorNegocio(
    datos: AvisoReservaCanceladaPorNegocio,
  ): Promise<void> {
    const zonaHoraria = await this.zonaHorariaDelNegocio(datos.negocioId);
    await this.notificar({
      uid: datos.uid,
      tipo: 'RESERVA_CANCELADA_NEGOCIO',
      reservaId: datos.reservaId,
      titulo: 'Reserva cancelada por el negocio',
      cuerpo: cuerpoReservaCanceladaPorNegocio({
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        motivo: datos.motivo,
        zonaHoraria,
      }),
    });
  }

  /** Aviso al negocio cuando el cliente cancela la reserva (MVP-29). */
  async avisarReservaCanceladaPorCliente(
    datos: AvisoReservaCanceladaPorCliente,
  ): Promise<void> {
    const [zonaHoraria, cliente] = await Promise.all([
      this.zonaHorariaDelNegocio(datos.negocioId),
      this.nombreDelCliente(datos.clienteUid),
    ]);
    await this.notificar({
      uid: datos.negocioId,
      tipo: 'RESERVA_CANCELADA_CLIENTE',
      reservaId: datos.reservaId,
      titulo: 'Reserva cancelada por el cliente',
      cuerpo: cuerpoReservaCanceladaPorCliente({
        cliente,
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        zonaHoraria,
      }),
    });
  }

  /** Aviso al negocio cuando el cliente reprograma su reserva (HU-N69). */
  async avisarReservaReprogramada(
    datos: AvisoReservaReprogramada,
  ): Promise<void> {
    const [zonaHoraria, cliente] = await Promise.all([
      this.zonaHorariaDelNegocio(datos.negocioId),
      this.nombreDelCliente(datos.clienteUid),
    ]);
    await this.notificar({
      uid: datos.negocioId,
      tipo: 'RESERVA_REPROGRAMADA',
      reservaId: datos.reservaId,
      titulo: 'Reserva reprogramada',
      cuerpo: cuerpoReservaReprogramada({
        cliente,
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicioAnterior: datos.inicioAnterior,
        inicioNuevo: datos.inicioNuevo,
        zonaHoraria,
      }),
    });
  }

  /** Aviso al negocio cuando llega una solicitud nueva (MVP-29). */
  async avisarNuevaSolicitud(datos: AvisoNuevaSolicitud): Promise<void> {
    const [zonaHoraria, cliente] = await Promise.all([
      this.zonaHorariaDelNegocio(datos.negocioId),
      this.nombreDelCliente(datos.clienteUid),
    ]);
    await this.notificar({
      uid: datos.negocioId,
      tipo: 'NUEVA_SOLICITUD',
      reservaId: datos.reservaId,
      titulo: 'Nueva solicitud',
      cuerpo: cuerpoNuevaSolicitud({
        cliente,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        venceEn: datos.venceEn,
        zonaHoraria,
      }),
    });
  }

  /** Recordatorio al cliente antes de su cita (HU-C79). Siempre con push (D9). */
  async avisarRecordatorioCita(datos: AvisoRecordatorioCita): Promise<void> {
    const zonaHoraria = await this.zonaHorariaDelNegocio(datos.negocioId);
    await this.notificar({
      uid: datos.clienteUid,
      tipo: 'RECORDATORIO_CITA',
      reservaId: datos.reservaId,
      titulo: 'Recordatorio de tu cita',
      cuerpo: cuerpoRecordatorioCita({
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        zonaHoraria,
      }),
    });
  }

  /** Recordatorio al negocio antes de una cita (HU-N72). Su push respeta `recordatorioCita`. */
  async avisarRecordatorioCitaNegocio(
    datos: AvisoRecordatorioCita,
  ): Promise<void> {
    const [zonaHoraria, cliente] = await Promise.all([
      this.zonaHorariaDelNegocio(datos.negocioId),
      this.nombreDelCliente(datos.clienteUid),
    ]);
    await this.notificar({
      uid: datos.negocioId,
      tipo: 'RECORDATORIO_CITA_NEGOCIO',
      reservaId: datos.reservaId,
      titulo: 'Recordatorio de cita',
      cuerpo: cuerpoRecordatorioCitaNegocio({
        cliente,
        folio: datos.folio,
        servicio: datos.servicioNombre,
        inicio: datos.inicio,
        zonaHoraria,
      }),
    });
  }

  private uidDe(usuario: UsuarioAutenticado | undefined): string {
    if (!usuario?.uid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    return usuario.uid;
  }

  /** El dueño de un documento `usuarios/{uid}/tokens/{id}`. */
  private duenoDelToken(documento: {
    ref: { path: string };
  }): string | undefined {
    const partes = documento.ref.path.split('/');
    return partes[0] === 'usuarios' && partes.length === 4
      ? partes[1]
      : undefined;
  }

  private async enviarPush(
    uid: string,
    notificacionId: string,
    datos: NotificarDto,
  ): Promise<void> {
    const db = this.firebase.firestore();
    const snapshot = await db
      .collection('usuarios')
      .doc(uid)
      .collection('tokens')
      .where('activo', '==', true)
      .get();

    const tokens = snapshot.docs
      .map((documento) => {
        const datosToken = documento.data();
        return {
          id: documento.id,
          token: typeof datosToken?.token === 'string' ? datosToken.token : '',
          plataforma:
            typeof datosToken?.plataforma === 'string'
              ? datosToken.plataforma
              : undefined,
        };
      })
      .filter((token) => token.token.length > 0);
    if (tokens.length === 0) {
      return;
    }

    const data: Record<string, string> = {
      tipo: datos.tipo,
      notificacionId,
    };
    if (typeof datos.reservaId === 'string' && datos.reservaId.length > 0) {
      data.reservaId = datos.reservaId;
    }

    // MVP-29: el panel recibe el icono de la PWA en los tokens web. Los tokens
    // nativos ignoran la configuración `webpush`.
    const hayTokenWeb = tokens.some((token) => token.plataforma === 'web');
    const respuesta = await this.firebase.messaging().sendEachForMulticast({
      tokens: tokens.map((token) => token.token),
      notification: { title: datos.titulo, body: datos.cuerpo },
      data,
      ...(hayTokenWeb
        ? { webpush: { notification: { icon: ICONO_PUSH_WEB } } }
        : {}),
    });

    const ahora = new Date();
    const lote = db.batch();
    let desactivar = false;
    respuesta.responses.forEach((resultado, indice) => {
      if (resultado.success) {
        return;
      }
      const codigo = resultado.error?.code;
      const token = tokens[indice];
      if (!codigo || !token || !CODIGOS_TOKEN_INVALIDO.has(codigo)) {
        return;
      }
      lote.update(
        db.collection('usuarios').doc(uid).collection('tokens').doc(token.id),
        { activo: false, actualizadoEn: ahora },
      );
      desactivar = true;
    });
    if (desactivar) {
      await lote.commit();
    }
  }

  private async cursorDe(
    uid: string,
    texto?: string,
  ): Promise<DocumentSnapshot | null> {
    if (texto === undefined) {
      return null;
    }

    let id: string;
    if (texto.startsWith('v1.')) {
      let valor: unknown;
      try {
        valor = JSON.parse(
          Buffer.from(texto.slice(3), 'base64url').toString('utf8'),
        );
      } catch {
        throw new BadRequestException('El cursor no es válido.');
      }

      const cursor = valor as Partial<CursorNotificaciones> | null;
      if (
        !cursor ||
        cursor.uid !== uid ||
        typeof cursor.id !== 'string' ||
        cursor.id.length === 0 ||
        cursor.id.includes('/') ||
        typeof cursor.creadaEn !== 'string' ||
        !Number.isFinite(Date.parse(cursor.creadaEn))
      ) {
        throw new BadRequestException(
          'El cursor no es válido para este usuario.',
        );
      }
      id = cursor.id;
    } else {
      // Compatibilidad con un id de aviso suelto.
      id = texto;
    }

    const snapshot = await this.firebase
      .firestore()
      .collection('notificaciones')
      .doc(id)
      .get();
    if (!snapshot.exists || snapshot.data()?.uid !== uid) {
      throw new BadRequestException(
        'El cursor no es válido para este usuario.',
      );
    }
    return snapshot;
  }

  private codificarCursor(
    uid: string,
    documento: QueryDocumentSnapshot,
  ): string {
    const creadaEn =
      fechaAUtc(documento.data()?.creadaEn)?.toISOString() ??
      new Date(0).toISOString();
    const cursor: CursorNotificaciones = { uid, creadaEn, id: documento.id };
    return `v1.${Buffer.from(JSON.stringify(cursor)).toString('base64url')}`;
  }

  private aNotificacion(
    id: string,
    datos: Record<string, unknown>,
  ): NotificacionDto {
    return {
      id,
      tipo: typeof datos.tipo === 'string' ? datos.tipo : '',
      reservaId: typeof datos.reservaId === 'string' ? datos.reservaId : null,
      titulo: typeof datos.titulo === 'string' ? datos.titulo : '',
      cuerpo: typeof datos.cuerpo === 'string' ? datos.cuerpo : '',
      leida: datos.leida === true,
      creadaEn: fechaAUtc(datos.creadaEn)?.toISOString() ?? '',
    };
  }

  /**
   * Nombre del cliente para el cuerpo del aviso. Si no se puede leer, se usa
   * un texto genérico para que el aviso al negocio no se pierda.
   */
  private async nombreDelCliente(uid: string): Promise<string> {
    try {
      const snapshot = await this.firebase
        .firestore()
        .collection('usuarios')
        .doc(uid)
        .get();
      const nombre = snapshot.data()?.nombre;
      if (typeof nombre === 'string' && nombre.trim().length > 0) {
        return nombre.trim();
      }
    } catch {
      this.logger.warn(
        `No se pudo leer el nombre del cliente ${uid}; se usa uno genérico.`,
      );
    }
    return 'Un cliente';
  }

  private async zonaHorariaDelNegocio(negocioId: string): Promise<string> {
    try {
      const snapshot = await this.firebase
        .firestore()
        .collection('negocios')
        .doc(negocioId)
        .get();
      return normalizarZonaHoraria(snapshot.data()?.zonaHoraria);
    } catch {
      this.logger.warn(
        `No se pudo leer la zona horaria del negocio ${negocioId}; se usa la predeterminada.`,
      );
      return normalizarZonaHoraria(undefined);
    }
  }
}

/** Id seguro del documento del token: SHA-256 en hexadecimal. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
