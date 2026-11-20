import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import type {
  DocumentSnapshot,
  Query,
  QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { CancelarReservaNegocioDto } from './dto/cancelar-reserva-negocio.dto.js';
import {
  type EstadoReserva,
  type ListarReservasNegocioDto,
} from './dto/listar-reservas-negocio.dto.js';
import type {
  ClienteReservaDto,
  ReservaNegocioDto,
  RespuestaReservasNegocioDto,
} from './dto/respuesta-reserva-negocio.dto.js';
import type {
  ClienteDetalleReservaDto,
  RespuestaDetalleReservaNegocioDto,
} from './dto/respuesta-detalle-reserva-negocio.dto.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import type { RechazarReservaDto } from './dto/rechazar-reserva.dto.js';
import {
  type HorarioSemanal,
  reservaFueraDeHorario,
} from '../negocios/horario-tiempo.util.js';
import {
  calcularSegundosRestantes,
  estadoEfectivo,
  ROL_PENDIENTE,
  ROL_VENCIDA,
  servicioDe,
} from './estado-efectivo.util.js';
import {
  esFechaCalendario,
  fechaAUtc,
  inicioDiaUtc,
  normalizarZonaHoraria,
  sumarDias,
} from './fechas-reserva.util.js';

const ESTADOS_NO_PENDIENTES: EstadoReserva[] = [
  'confirmada',
  'rechazada',
  'rechazada_vencimiento',
  'cancelada',
  'completada',
];

interface RangoConsulta {
  desde?: Date;
  hastaExclusivo?: Date;
}

interface CursorPorDefecto {
  negocioId: string;
  fase: 'pendiente' | 'resto';
  inicio: string;
  id: string;
}

interface Pagina {
  documentos: QueryDocumentSnapshot[];
  siguiente: string | null;
}

type FiltroEfectivo = (documento: QueryDocumentSnapshot) => boolean;

/**
 * Consulta las reservas del negocio autenticado (MVP-22).
 *
 * - Solo lee reservas con `negocioId` igual al uid del token (RN-46).
 * - Sin estado devuelve primero las Pendientes y luego el resto.
 * - Una Pendiente con `venceEn` vencido se devuelve como `rechazada_vencimiento`.
 */
@Injectable()
export class ReservasNegocioService {
  private readonly logger = new Logger(ReservasNegocioService.name);

  constructor(
    private readonly firebase: FirebaseService,
    private readonly disponibilidad?: DisponibilidadService,
    private readonly notificaciones?: NotificacionesService,
  ) {}

  private get disponibilidadService(): DisponibilidadService {
    return this.disponibilidad ?? new DisponibilidadService(this.firebase);
  }

  async listar(
    usuario: UsuarioAutenticado | undefined,
    filtro: ListarReservasNegocioDto,
  ): Promise<RespuestaReservasNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    const ahora = new Date();
    const rango = await this.resolverRango(negocioId, filtro);
    let pagina: Pagina;

    if (filtro.vista === 'proximas') {
      if (filtro.estado !== undefined && filtro.estado !== 'confirmada') {
        throw new BadRequestException(
          'La vista de próximas solo admite el estado confirmada.',
        );
      }
      // Próximas siempre empieza en el instante actual, aunque desde sea anterior.
      const desde = rango.desde && rango.desde > ahora ? rango.desde : ahora;
      pagina = await this.leerSimple(
        negocioId,
        ['confirmada'],
        { desde, hastaExclusivo: rango.hastaExclusivo },
        filtro,
        ahora,
      );
    } else if (filtro.estado !== undefined) {
      pagina = await this.leerPorEstado(
        negocioId,
        filtro.estado,
        rango,
        filtro,
        ahora,
      );
    } else {
      pagina = await this.leerPorDefecto(negocioId, rango, filtro, ahora);
    }

    return this.construirRespuesta(pagina, ahora);
  }

  /**
   * Consulta el detalle completo de una reserva del negocio autenticado (MVP-23).
   *
   * - Solo permite consultar reservas del propio negocio (RN-46).
   * - Si la reserva no existe o es de otro negocio, responde 404 «Reserva no encontrada.».
   * - Si el id trae diagonal o es inválido, responde 400 «La reserva no es válida.».
   * - Incluye estado efectivo (una pendiente vencida viene como rechazada_vencimiento),
   *   segundosRestantes, servicio (snapshot) y cliente (nombre, teléfono, correo).
   */
  async obtenerDetalle(
    usuario: UsuarioAutenticado | undefined,
    id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const snapshot = await this.firebase
      .firestore()
      .collection('reservas')
      .doc(id)
      .get();

    if (!snapshot.exists) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    const datos = snapshot.data() ?? {};
    if (datos.negocioId !== negocioId) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    const ahora = new Date();
    const estado = estadoEfectivo(datos, ahora);
    const venceEn = fechaAUtc(datos.venceEn);
    const segundosRestantes = calcularSegundosRestantes(datos, estado, ahora);
    const servicio = servicioDe(datos.servicio);

    const clienteUid =
      typeof datos.clienteUid === 'string' ? datos.clienteUid : '';
    let cliente: ClienteDetalleReservaDto = {
      nombre: '',
      telefono: null,
      correo: null,
    };

    if (clienteUid.length > 0) {
      const usuarioSnapshot = await this.firebase
        .firestore()
        .collection('usuarios')
        .doc(clienteUid)
        .get();
      if (usuarioSnapshot.exists) {
        const datosUsuario = usuarioSnapshot.data() ?? {};
        cliente = {
          nombre:
            typeof datosUsuario.nombre === 'string' ? datosUsuario.nombre : '',
          telefono:
            typeof datosUsuario.telefono === 'string'
              ? datosUsuario.telefono
              : null,
          correo:
            typeof datosUsuario.correo === 'string'
              ? datosUsuario.correo
              : null,
        };
      }
    }

    return {
      id: snapshot.id,
      folio: typeof datos.folio === 'string' ? datos.folio : '',
      estado,
      inicio: fechaAUtc(datos.inicio)?.toISOString() ?? '',
      fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
      servicio,
      cliente,
      venceEn: venceEn?.toISOString() ?? null,
      segundosRestantes,
      observaciones:
        typeof datos.observaciones === 'string' ? datos.observaciones : null,
      motivo: typeof datos.motivo === 'string' ? datos.motivo : null,
    };
  }

  /**
   * Acepta una solicitud de reserva del negocio autenticado (MVP-24).
   *
   * - Solo permite aceptar solicitudes en estado 'pendiente' (RN-49).
   * - Si la solicitud ya venció por venceEn, responde 409 «La solicitud ya venció y no se puede aceptar ni rechazar.» (RN-59, D5).
   * - Si está en otro estado, responde 409 «Solo se pueden aceptar o rechazar solicitudes pendientes.» (RN-49, RN-52, RN-53).
   * - Si la reserva no existe o pertenece a otro negocio, responde 404 «Reserva no encontrada.» (RN-44, RN-46).
   * - Si el id trae diagonal o es inválido, responde 400 «La reserva no es válida.».
   * - Verifica que [inicio, fin) siga dentro del horario de atención del negocio con reservaFueraDeHorario (RN-61);
   *   si no, responde 409 «La reserva ya no está dentro de tu horario de atención. No se puede confirmar.».
   * - Verifica que no choque con bloqueos activos ni con otra reserva que ocupe horario (RN-56);
   *   si choca, responde 409 «El horario de esta reserva ya no está disponible. No se puede confirmar.».
   * - Guarda estado='confirmada', actualizadaEn=ahora y toca actualizadoEn del negocio como candado (RN-40).
   * - Responde 200 con el detalle actualizado de la reserva (DTO de MVP-23).
   */
  async aceptar(
    usuario: UsuarioAutenticado | undefined,
    id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const db = this.firebase.firestore();
    const ahora = new Date();

    let aviso:
      | {
          uid: string;
          folio: string;
          servicioNombre: string;
          inicio: Date;
        }
      | undefined;

    try {
      aviso = await db.runTransaction(async (tx) => {
        const reservaRef = db.collection('reservas').doc(id);
        const snapshot = await tx.get(reservaRef);

        if (!snapshot.exists) {
          throw new NotFoundException('Reserva no encontrada.');
        }

        const datos = snapshot.data() ?? {};
        if (datos.negocioId !== negocioId) {
          throw new NotFoundException('Reserva no encontrada.');
        }

        const estado = estadoEfectivo(datos, ahora);
        if (estado !== ROL_PENDIENTE) {
          if (estado === ROL_VENCIDA) {
            throw new ConflictException(
              'La solicitud ya venció y no se puede aceptar ni rechazar.',
            );
          }
          throw new ConflictException(
            'Solo se pueden aceptar o rechazar solicitudes pendientes.',
          );
        }

        const negocioRef = db.collection('negocios').doc(negocioId);
        const negocioDoc = await tx.get(negocioRef);
        const datosNegocio = negocioDoc.exists ? (negocioDoc.data() ?? {}) : {};
        const zonaHoraria = normalizarZonaHoraria(
          datosNegocio.zonaHoraria as string | undefined,
        );

        const inicio = fechaAUtc(datos.inicio);
        const fin = fechaAUtc(datos.fin);
        if (!inicio || !fin) {
          throw new BadRequestException('La reserva no tiene fechas válidas.');
        }

        const horarioDoc = await tx.get(
          negocioRef.collection('horario').doc('semana'),
        );
        const datosHorario = (
          horarioDoc.exists ? (horarioDoc.data() ?? {}) : {}
        ) as HorarioSemanal;

        if (reservaFueraDeHorario(inicio, fin, datosHorario, zonaHoraria)) {
          throw new ConflictException(
            'La reserva ya no está dentro de tu horario de atención. No se puede confirmar.',
          );
        }

        await this.disponibilidadService.comprobarHorarioDisponibleParaAceptar(
          tx,
          db,
          negocioId,
          id,
          inicio,
          fin,
          zonaHoraria,
          ahora,
        );

        tx.update(reservaRef, {
          estado: 'confirmada',
          actualizadaEn: ahora,
        });

        tx.update(negocioRef, {
          actualizadoEn: FieldValue.serverTimestamp(),
        });

        return {
          uid: typeof datos.clienteUid === 'string' ? datos.clienteUid : '',
          folio: typeof datos.folio === 'string' ? datos.folio : '',
          servicioNombre: servicioDe(datos.servicio).nombre,
          inicio,
        };
      });
    } catch (error) {
      if (esTransaccionAbortada(error)) {
        throw new ConflictException(
          'El horario elegido ya no está disponible. Elige otro horario.',
        );
      }
      throw error;
    }

    // MVP-28: el aviso se crea después de la transacción y no rompe la operación.
    if (this.notificaciones && aviso?.uid) {
      try {
        await this.notificaciones.avisarReservaConfirmada({
          uid: aviso.uid,
          reservaId: id,
          folio: aviso.folio,
          servicioNombre: aviso.servicioNombre,
          inicio: aviso.inicio,
          negocioId,
        });
      } catch (error) {
        this.logger.error(
          `No se pudo crear el aviso de confirmación de la reserva ${id}.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    return this.obtenerDetalle(usuario, id);
  }

  /**
   * Rechaza una solicitud de reserva del negocio autenticado con un motivo obligatorio (MVP-24).
   *
   * - Solo permite rechazar solicitudes en estado 'pendiente' (RN-49).
   * - Si la solicitud ya venció por venceEn, responde 409 «La solicitud ya venció y no se puede aceptar ni rechazar.» (RN-59, D5).
   * - Si está en otro estado, responde 409 «Solo se pueden aceptar o rechazar solicitudes pendientes.» (RN-49, RN-52, RN-53).
   * - Si la reserva no existe o pertenece a otro negocio, responde 404 «Reserva no encontrada.» (RN-44, RN-46).
   * - Si el id trae diagonal o es inválido, responde 400 «La reserva no es válida.».
   * - Motivo obligatorio de 1 a 500 caracteres (RN-56).
   * - Guarda estado='rechazada', motivo y actualizadaEn=ahora. El horario se libera (RN-41, D2).
   * - Responde 200 con el detalle actualizado de la reserva (DTO de MVP-23).
   */
  async rechazar(
    usuario: UsuarioAutenticado | undefined,
    id: string,
    dto: RechazarReservaDto,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const motivo = dto?.motivo?.trim();
    if (!motivo) {
      throw new BadRequestException('El motivo es obligatorio.');
    }
    if (motivo.length < 20) {
      throw new BadRequestException(
        'El motivo debe tener al menos 20 caracteres.',
      );
    }
    if (motivo.length > 500) {
      throw new BadRequestException(
        'El motivo no puede exceder los 500 caracteres.',
      );
    }

    const db = this.firebase.firestore();
    const ahora = new Date();

    let aviso:
      | {
          uid: string;
          folio: string;
          servicioNombre: string;
        }
      | undefined;

    try {
      aviso = await db.runTransaction(async (tx) => {
        const reservaRef = db.collection('reservas').doc(id);
        const snapshot = await tx.get(reservaRef);

        if (!snapshot.exists) {
          throw new NotFoundException('Reserva no encontrada.');
        }

        const datos = snapshot.data() ?? {};
        if (datos.negocioId !== negocioId) {
          throw new NotFoundException('Reserva no encontrada.');
        }

        const estado = estadoEfectivo(datos, ahora);
        if (estado !== ROL_PENDIENTE) {
          if (estado === ROL_VENCIDA) {
            throw new ConflictException(
              'La solicitud ya venció y no se puede aceptar ni rechazar.',
            );
          }
          throw new ConflictException(
            'Solo se pueden aceptar o rechazar solicitudes pendientes.',
          );
        }

        tx.update(reservaRef, {
          estado: 'rechazada',
          motivo,
          actualizadaEn: ahora,
        });

        return {
          uid: typeof datos.clienteUid === 'string' ? datos.clienteUid : '',
          folio: typeof datos.folio === 'string' ? datos.folio : '',
          servicioNombre: servicioDe(datos.servicio).nombre,
        };
      });
    } catch (error) {
      if (esTransaccionAbortada(error)) {
        throw new ConflictException(
          'El horario elegido ya no está disponible. Elige otro horario.',
        );
      }
      throw error;
    }

    // MVP-28: el aviso se crea después de la transacción y no rompe la operación.
    if (this.notificaciones && aviso?.uid) {
      try {
        await this.notificaciones.avisarReservaRechazada({
          uid: aviso.uid,
          reservaId: id,
          folio: aviso.folio,
          servicioNombre: aviso.servicioNombre,
          motivo,
        });
      } catch (error) {
        this.logger.error(
          `No se pudo crear el aviso de rechazo de la reserva ${id}.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    return this.obtenerDetalle(usuario, id);
  }

  /**
   * Cancela una reserva confirmada del negocio autenticado (MVP-26).
   *
   * - Solo permite cancelar reservas en estado 'confirmada' (RN-50).
   * - Una solicitud 'pendiente' debe rechazarse en lugar de cancelarse.
   * - Si la cita ya comenzó, responde 409.
   * - Solo permite cancelar reservas del propio negocio (RN-46).
   * - Motivo obligatorio de 1 a 500 caracteres (D4).
   */
  async cancelar(
    usuario: UsuarioAutenticado | undefined,
    id: string,
    dto: CancelarReservaNegocioDto,
  ) {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const motivo = dto?.motivo?.trim();
    if (!motivo) {
      throw new BadRequestException('El motivo es obligatorio.');
    }
    if (motivo.length < 20) {
      throw new BadRequestException(
        'El motivo debe tener al menos 20 caracteres.',
      );
    }
    if (motivo.length > 500) {
      throw new BadRequestException(
        'El motivo no puede exceder los 500 caracteres.',
      );
    }

    const db = this.firebase.firestore();
    const reservaRef = db.collection('reservas').doc(id);

    const { resultado, aviso } = await db.runTransaction(async (transaction) => {
      const documento = await transaction.get(reservaRef);
      const datos = documento.data() ?? {};

      if (!documento.exists || datos.negocioId !== negocioId) {
        throw new NotFoundException('Reserva no encontrada.');
      }

      const ahora = new Date();
      const estado = estadoEfectivo(datos, ahora);

      if (estado === ROL_PENDIENTE) {
        throw new ConflictException(
          'Las solicitudes pendientes no se cancelan: recházala.',
        );
      }
      if (estado !== 'confirmada') {
        throw new ConflictException(
          `Esta reserva ya no se puede cancelar porque está ${estado}.`,
        );
      }

      const inicio = fechaAUtc(datos.inicio);
      if (!inicio || inicio.getTime() <= ahora.getTime()) {
        throw new ConflictException(
          'La cita ya comenzó; esta reserva ya no se puede cancelar.',
        );
      }

      transaction.update(reservaRef, {
        estado: 'cancelada',
        motivo,
        canceladaPor: 'negocio',
        canceladaEn: ahora,
        actualizadaEn: ahora,
      });

      const folio = typeof datos.folio === 'string' ? datos.folio : '';
      return {
        resultado: {
          id,
          folio,
          estado: 'cancelada',
          motivo,
          canceladaPor: 'negocio',
          canceladaEn: ahora.toISOString(),
        },
        aviso: {
          uid: typeof datos.clienteUid === 'string' ? datos.clienteUid : '',
          folio,
          servicioNombre: servicioDe(datos.servicio).nombre,
          inicio,
        },
      };
    });

    // MVP-28: el aviso se crea después de la transacción y no rompe la operación.
    if (this.notificaciones && aviso.uid) {
      try {
        await this.notificaciones.avisarReservaCanceladaPorNegocio({
          uid: aviso.uid,
          reservaId: id,
          folio: aviso.folio,
          servicioNombre: aviso.servicioNombre,
          inicio: aviso.inicio,
          motivo,
          negocioId,
        });
      } catch (error) {
        this.logger.error(
          `No se pudo crear el aviso de cancelación de la reserva ${id}.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    return resultado;
  }

  /** RN-46/RN-51/RN-54: solo el dueño completa una Confirmada ya iniciada. */
  async completar(
    usuario: UsuarioAutenticado | undefined,
    id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const db = this.firebase.firestore();
    const reservaRef = db.collection('reservas').doc(id);
    return db.runTransaction(async (transaction) => {
      const documento = await transaction.get(reservaRef);
      const datos = documento.data() ?? {};
      // Misma respuesta antes de evaluar el estado de una reserva ajena (RN-46).
      if (!documento.exists || datos.negocioId !== negocioId) {
        throw new NotFoundException('La reserva no existe.');
      }
      const ahora = new Date();
      const estado = estadoEfectivo(datos, ahora);
      if (estado !== 'confirmada') {
        throw new ConflictException(
          `Esta reserva no se puede marcar como completada porque está ${estado}.`,
        );
      }
      const inicio = fechaAUtc(datos.inicio);
      if (!inicio || inicio.getTime() > ahora.getTime()) {
        throw new ConflictException(
          'La cita todavía no empieza; solo puedes marcar como completada una reserva cuando ya comenzó.',
        );
      }

      const clienteUid =
        typeof datos.clienteUid === 'string' ? datos.clienteUid : '';
      const clienteDoc = clienteUid
        ? await transaction.get(db.collection('usuarios').doc(clienteUid))
        : undefined;
      const cliente = clienteDoc?.data() ?? {};
      transaction.update(reservaRef, {
        estado: 'completada',
        completadaEn: ahora,
        actualizadaEn: ahora,
      });
      return {
        id,
        folio: typeof datos.folio === 'string' ? datos.folio : '',
        estado: 'completada',
        inicio: inicio.toISOString(),
        fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
        servicio: servicioDe(datos.servicio),
        cliente: {
          nombre: typeof cliente.nombre === 'string' ? cliente.nombre : '',
          telefono:
            typeof cliente.telefono === 'string' ? cliente.telefono : null,
          correo: typeof cliente.correo === 'string' ? cliente.correo : null,
        },
        venceEn: fechaAUtc(datos.venceEn)?.toISOString() ?? null,
        segundosRestantes: null,
        observaciones:
          typeof datos.observaciones === 'string' ? datos.observaciones : null,
        motivo: typeof datos.motivo === 'string' ? datos.motivo : null,
      };
    });
  }

  private async leerSimple(
    negocioId: string,
    estados: EstadoReserva[],
    rango: RangoConsulta,
    filtro: ListarReservasNegocioDto,
    ahora: Date,
    estadoBuscado?: EstadoReserva,
  ): Promise<Pagina> {
    let consulta = this.consulta(negocioId, estados, rango);
    const cursor = await this.obtenerCursor(negocioId, filtro.cursor);
    if (cursor) {
      consulta = consulta.startAfter(cursor);
    }

    const filtroEfectivo =
      estadoBuscado === ROL_PENDIENTE || estadoBuscado === ROL_VENCIDA
        ? (documento: QueryDocumentSnapshot) =>
            estadoEfectivo(documento.data(), ahora) === estadoBuscado
        : undefined;

    return this.leerPagina(consulta, filtro.limite, filtroEfectivo);
  }

  private async leerPorEstado(
    negocioId: string,
    estado: EstadoReserva,
    rango: RangoConsulta,
    filtro: ListarReservasNegocioDto,
    ahora: Date,
  ): Promise<Pagina> {
    // Al filtrar por vencidas también se incluyen las Pendientes cuyo venceEn pasó.
    const estados: EstadoReserva[] =
      estado === ROL_VENCIDA ? [ROL_PENDIENTE, ROL_VENCIDA] : [estado];
    return this.leerSimple(negocioId, estados, rango, filtro, ahora, estado);
  }

  private async leerPorDefecto(
    negocioId: string,
    rango: RangoConsulta,
    filtro: ListarReservasNegocioDto,
    ahora: Date,
  ): Promise<Pagina> {
    const cursor = await this.cursorPorDefecto(negocioId, filtro.cursor, ahora);
    const documentos: QueryDocumentSnapshot[] = [];

    // Las Pendientes siempre van antes que cualquier otro estado.
    const fasePendiente = cursor === null || cursor.fase === ROL_PENDIENTE;

    if (fasePendiente) {
      let consultaPendientes = this.consulta(
        negocioId,
        [ROL_PENDIENTE],
        rango,
      ).orderBy(FieldPath.documentId(), 'asc');
      if (cursor) {
        consultaPendientes = consultaPendientes.startAfter(
          new Date(cursor.inicio),
          cursor.id,
        );
      }
      const pendientes = await this.leerPagina(
        consultaPendientes,
        filtro.limite + 1,
        (documento) =>
          estadoEfectivo(documento.data(), ahora) === ROL_PENDIENTE,
      );
      documentos.push(...pendientes.documentos);
    }

    if (documentos.length <= filtro.limite) {
      const faltan = filtro.limite + 1 - documentos.length;
      let consultaResto = this.consulta(
        negocioId,
        [...ESTADOS_NO_PENDIENTES, ROL_PENDIENTE],
        rango,
      ).orderBy(FieldPath.documentId(), 'asc');
      // El cursor solo aplica al resto cuando la página anterior terminó ahí.
      if (!fasePendiente && cursor) {
        consultaResto = consultaResto.startAfter(
          new Date(cursor.inicio),
          cursor.id,
        );
      }
      const resto = await this.leerPagina(
        consultaResto,
        faltan,
        (documento) =>
          estadoEfectivo(documento.data(), ahora) !== ROL_PENDIENTE,
      );
      documentos.push(...resto.documentos);
    }

    const pagina = this.paginar(documentos, filtro.limite);
    if (pagina.siguiente) {
      const ultimo = pagina.documentos[pagina.documentos.length - 1];
      const posicion: CursorPorDefecto = {
        negocioId,
        fase:
          estadoEfectivo(ultimo.data(), ahora) === ROL_PENDIENTE
            ? 'pendiente'
            : 'resto',
        inicio: fechaAUtc(ultimo.data().inicio)!.toISOString(),
        id: ultimo.id,
      };
      pagina.siguiente = `v1.${Buffer.from(JSON.stringify(posicion)).toString('base64url')}`;
    }
    return pagina;
  }

  private async cursorPorDefecto(
    negocioId: string,
    texto: string | undefined,
    ahora: Date,
  ): Promise<CursorPorDefecto | null> {
    if (texto === undefined) return null;
    if (texto.startsWith('v1.')) {
      try {
        const valor: unknown = JSON.parse(
          Buffer.from(texto.slice(3), 'base64url').toString('utf8'),
        );
        const cursor = valor as Partial<CursorPorDefecto> | null;
        if (
          cursor &&
          cursor.negocioId === negocioId &&
          (cursor.fase === 'pendiente' || cursor.fase === 'resto') &&
          typeof cursor.id === 'string' &&
          cursor.id.length > 0 &&
          !cursor.id.includes('/') &&
          typeof cursor.inicio === 'string' &&
          Number.isFinite(Date.parse(cursor.inicio))
        ) {
          return cursor as CursorPorDefecto;
        }
      } catch {
        // Un cursor inválido nunca cambia el ámbito del negocio (RN-46).
      }
      throw new BadRequestException(
        'El cursor no es válido para este negocio.',
      );
    }
    // Compatibilidad con los ids emitidos antes de introducir cursores estables.
    const documento = await this.obtenerCursor(negocioId, texto);
    const inicio = fechaAUtc(documento?.data()?.inicio);
    if (!documento || !inicio)
      throw new BadRequestException('El cursor no es válido.');
    return {
      negocioId,
      fase:
        estadoEfectivo(documento.data(), ahora) === ROL_PENDIENTE
          ? 'pendiente'
          : 'resto',
      inicio: inicio.toISOString(),
      id: documento.id,
    };
  }

  private consulta(
    negocioId: string,
    estados: EstadoReserva[],
    rango: RangoConsulta,
  ): Query {
    const reservas = this.firebase.firestore().collection('reservas');
    // RN-46: solo reservas del negocio del token.
    let consulta: Query = reservas.where('negocioId', '==', negocioId);

    consulta =
      estados.length === 1
        ? consulta.where('estado', '==', estados[0])
        : consulta.where('estado', 'in', estados);

    if (rango.desde) {
      consulta = consulta.where('inicio', '>=', rango.desde);
    }
    if (rango.hastaExclusivo) {
      consulta = consulta.where('inicio', '<', rango.hastaExclusivo);
    }

    return consulta.orderBy('inicio', 'asc');
  }

  private async leerPagina(
    consulta: Query,
    limite: number,
    filtroEfectivo?: FiltroEfectivo,
  ): Promise<Pagina> {
    if (!filtroEfectivo) {
      const snapshot = await consulta.limit(limite + 1).get();
      return this.paginar(snapshot.docs, limite);
    }

    const documentos: QueryDocumentSnapshot[] = [];
    let actual = consulta;

    while (documentos.length <= limite) {
      const faltan = limite + 1 - documentos.length;
      const snapshot = await actual.limit(faltan).get();

      for (const documento of snapshot.docs) {
        if (filtroEfectivo(documento)) {
          documentos.push(documento);
        }
        if (documentos.length > limite) {
          break;
        }
      }

      if (
        documentos.length > limite ||
        snapshot.docs.length < faltan ||
        snapshot.docs.length === 0
      ) {
        break;
      }

      actual = actual.startAfter(snapshot.docs[snapshot.docs.length - 1]);
    }

    return this.paginar(documentos, limite);
  }

  private paginar(documentos: QueryDocumentSnapshot[], limite: number): Pagina {
    const pagina = documentos.slice(0, limite);
    return {
      documentos: pagina,
      siguiente:
        documentos.length > limite && pagina.length > 0
          ? pagina[pagina.length - 1].id
          : null,
    };
  }

  private async obtenerCursor(
    negocioId: string,
    cursor?: string,
  ): Promise<DocumentSnapshot | null> {
    if (cursor === undefined) {
      return null;
    }

    const snapshot = await this.firebase
      .firestore()
      .collection('reservas')
      .doc(cursor)
      .get();

    if (!snapshot.exists || snapshot.data()?.negocioId !== negocioId) {
      throw new BadRequestException(
        'El cursor no corresponde a una reserva del negocio.',
      );
    }

    return snapshot;
  }

  private async resolverRango(
    negocioId: string,
    filtro: ListarReservasNegocioDto,
  ): Promise<RangoConsulta> {
    if (filtro.desde === undefined && filtro.hasta === undefined) {
      return {};
    }

    if (filtro.desde !== undefined && !esFechaCalendario(filtro.desde)) {
      throw new BadRequestException(
        'La fecha desde no es una fecha válida (AAAA-MM-DD).',
      );
    }
    if (filtro.hasta !== undefined && !esFechaCalendario(filtro.hasta)) {
      throw new BadRequestException(
        'La fecha hasta no es una fecha válida (AAAA-MM-DD).',
      );
    }
    if (
      filtro.desde !== undefined &&
      filtro.hasta !== undefined &&
      filtro.hasta < filtro.desde
    ) {
      throw new BadRequestException(
        'La fecha hasta no puede ser anterior a la fecha desde.',
      );
    }

    const zonaHoraria = await this.zonaHorariaDelNegocio(negocioId);

    return {
      desde:
        filtro.desde !== undefined
          ? inicioDiaUtc(filtro.desde, zonaHoraria)
          : undefined,
      hastaExclusivo:
        filtro.hasta !== undefined
          ? inicioDiaUtc(sumarDias(filtro.hasta, 1), zonaHoraria)
          : undefined,
    };
  }

  private async zonaHorariaDelNegocio(negocioId: string): Promise<string> {
    const negocio = await this.firebase
      .firestore()
      .collection('negocios')
      .doc(negocioId)
      .get();
    return normalizarZonaHoraria(negocio.data()?.zonaHoraria);
  }

  private async construirRespuesta(
    pagina: Pagina,
    ahora: Date,
  ): Promise<RespuestaReservasNegocioDto> {
    const clientes = await this.cargarClientes(pagina.documentos);
    return {
      items: pagina.documentos.map((documento) =>
        this.aReserva(documento, ahora, clientes),
      ),
      siguiente: pagina.siguiente,
    };
  }

  private async cargarClientes(
    documentos: QueryDocumentSnapshot[],
  ): Promise<Map<string, ClienteReservaDto>> {
    const ids = [
      ...new Set(
        documentos
          .map((documento) => documento.data()?.clienteUid)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    ];

    const usuarios = this.firebase.firestore().collection('usuarios');
    const entradas = await Promise.all(
      ids.map(async (id) => {
        const snapshot = await usuarios.doc(id).get();
        const datos = snapshot.exists ? (snapshot.data() ?? {}) : {};
        return [
          id,
          {
            nombre: typeof datos.nombre === 'string' ? datos.nombre : '',
            telefono:
              typeof datos.telefono === 'string' ? datos.telefono : null,
          },
        ] as const;
      }),
    );

    return new Map(entradas);
  }

  private aReserva(
    documento: QueryDocumentSnapshot,
    ahora: Date,
    clientes: Map<string, ClienteReservaDto>,
  ): ReservaNegocioDto {
    const datos = documento.data() ?? {};
    const venceEn = fechaAUtc(datos.venceEn);
    const estado = estadoEfectivo(datos, ahora);

    const servicio = servicioDe(datos.servicio);
    const clienteUid =
      typeof datos.clienteUid === 'string' ? datos.clienteUid : '';

    return {
      id: documento.id,
      folio: typeof datos.folio === 'string' ? datos.folio : '',
      estado,
      inicio: fechaAUtc(datos.inicio)?.toISOString() ?? '',
      fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
      servicio,
      cliente: clientes.get(clienteUid) ?? { nombre: '', telefono: null },
      venceEn: venceEn?.toISOString() ?? null,
      segundosRestantes: calcularSegundosRestantes(datos, estado, ahora),
    };
  }
}
/** Código gRPC ABORTED (10) con el que Firestore agota los reintentos. */
function esTransaccionAbortada(error: unknown): boolean {
  const codigo = (error as { code?: unknown } | null)?.code;
  return codigo === 10 || codigo === 'aborted' || codigo === 'ABORTED';
}
