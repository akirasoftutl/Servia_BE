import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { FieldValue } from 'firebase-admin/firestore';
import type {
  DocumentSnapshot,
  Firestore,
  Query,
  QueryDocumentSnapshot,
  Transaction,
} from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { leerDireccion } from '../negocios/direccion.util.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import type {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from '../negocios/dto/respuesta-disponibilidad.dto.js';
import { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import { evaluarCancelacionCliente } from './cancelacion-cliente.util.js';
import type { CrearReservaDto } from './dto/crear-reserva.dto.js';
import type { DisponibilidadReprogramacionQueryDto } from './dto/disponibilidad-reprogramacion-query.dto.js';
import type { RespuestaDetalleReservaClienteDto } from './dto/respuesta-detalle-reserva-cliente.dto.js';
import type {
  ListarReservasClienteDto,
  VistaReservasCliente,
} from './dto/listar-reservas-cliente.dto.js';
import type { ReprogramarReservaDto } from './dto/reprogramar-reserva.dto.js';
import type { RespuestaReprogramacionDto } from './dto/respuesta-reprogramacion.dto.js';
import type { RespuestaReservaCreadaDto } from './dto/respuesta-reserva-creada.dto.js';
import type {
  NegocioReservaClienteDto,
  ReservaClienteDto,
  RespuestaReservasClienteDto,
} from './dto/respuesta-reserva-cliente.dto.js';
import {
  estadoEfectivo,
  ROL_PENDIENTE,
  servicioDe,
} from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';
import { generarFolio } from './folio.util.js';
import { evaluarReprogramacionCliente } from './reprogramacion-cliente.util.js';

/** RN-57: el negocio tiene hasta 2 horas para responder. */
const PLAZO_RESPUESTA_MS = 2 * 60 * 60 * 1000;
const INTENTOS_FOLIO = 5;

interface Pagina {
  documentos: QueryDocumentSnapshot[];
  siguiente: string | null;
}

/**
 * Solicitud de reserva del cliente (MVP-18).
 *
 * La verificación de disponibilidad (RN-31, RN-40) y la creación de la reserva
 * ocurren en la misma transacción de Firestore: si dos clientes piden el mismo
 * horario a la vez, solo una transacción lo toma y la otra recibe 409.
 */
@Injectable()
export class ReservasClienteService {
  private readonly logger = new Logger(ReservasClienteService.name);

  /** Generador del folio candidato; las pruebas lo sustituyen. */
  generarFolio: () => string = () => generarFolio();

  constructor(
    private readonly firebase: FirebaseService,
    private readonly disponibilidad: DisponibilidadService,
    private readonly notificaciones: NotificacionesService,
  ) {}

  /** RN-45/RN-49/RN-50: releer y cambiar el estado en la misma transacción. */
  async cancelar(usuario: UsuarioAutenticado | undefined, id: string) {
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }
    const db = this.firebase.firestore();
    const ref = db.collection('reservas').doc(id);
    let reservaCancelada: Record<string, unknown> = {};
    const respuesta = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      const datos = snapshot.data() ?? {};
      // RN-45: misma respuesta para inexistente y ajena, antes de evaluar reglas.
      if (!snapshot.exists || datos.clienteUid !== clienteUid) {
        throw new NotFoundException('La reserva no existe.');
      }
      const ahora = new Date();
      const evaluacion = evaluarCancelacionCliente(datos, ahora);
      if (!evaluacion.cancelable) {
        throw new ConflictException(evaluacion.mensaje!);
      }
      tx.update(ref, {
        estado: 'cancelada',
        canceladaPor: 'cliente',
        canceladaEn: ahora,
        actualizadaEn: ahora,
      });
      reservaCancelada = datos;
      return {
        id,
        folio: typeof datos.folio === 'string' ? datos.folio : '',
        estado: 'cancelada' as const,
        canceladaPor: 'cliente' as const,
        canceladaEn: ahora.toISOString(),
      };
    });

    // MVP-29: el negocio recibe el aviso después de la transacción; un fallo
    // solo se registra en el log y no rompe la cancelación.
    try {
      const inicio = fechaAUtc(reservaCancelada.inicio);
      if (inicio && typeof reservaCancelada.negocioId === 'string') {
        await this.notificaciones.avisarReservaCanceladaPorCliente({
          negocioId: reservaCancelada.negocioId,
          clienteUid,
          reservaId: id,
          folio: respuesta.folio,
          servicioNombre: servicioDe(reservaCancelada.servicio).nombre,
          inicio,
        });
      }
    } catch (error) {
      this.logger.error(
        `No se pudo crear el aviso de cancelación de la reserva ${id}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
    return respuesta;
  }

  /**
   * HU-C71 a HU-C73: relee y mueve una reserva propia en la misma transacción.
   * El cliente y el negocio salen de la reserva leída, nunca del cuerpo.
   * La regla de cuándo se puede mover (T18: Pendiente no vencida antes de la
   * cita o Confirmada hasta 24 h antes) está en `evaluarReprogramacionCliente`,
   * la misma que usa el detalle (HU-C74). La reserva vuelve a Pendiente y su
   * horario anterior queda libre (D2, RN-41). `venceEn`: una Confirmada recibe
   * min(ahora + 2 h, nuevo inicio); una Pendiente conserva el suyo, acotado al
   * nuevo inicio, sin alargarlo (RN-57; confirmada por el PO, 22-24/11/2026).
   */
  async reprogramar(
    usuario: UsuarioAutenticado | undefined,
    id: string,
    dto: ReprogramarReservaDto,
  ): Promise<RespuestaReprogramacionDto> {
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }
    const inicio = new Date(dto.inicio);
    if (Number.isNaN(inicio.getTime())) {
      throw new BadRequestException('La fecha y hora de inicio no es válida.');
    }

    const db = this.firebase.firestore();
    const ref = db.collection('reservas').doc(id);
    let anterior: Record<string, unknown> = {};
    let servicioNombre = '';

    const respuesta = await db
      .runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const datos = snapshot.data() ?? {};
        // RN-45: misma respuesta para inexistente y ajena, antes de evaluar reglas.
        if (!snapshot.exists || datos.clienteUid !== clienteUid) {
          throw new NotFoundException('La reserva no existe.');
        }
        const ahora = new Date();
        const evaluacion = evaluarReprogramacionCliente(datos, ahora);
        if (!evaluacion.reprogramable) {
          throw new ConflictException(evaluacion.motivoNoReprogramable!);
        }

        const negocioId =
          typeof datos.negocioId === 'string' ? datos.negocioId : '';
        const servicioGuardado = servicioDe(datos.servicio);
        const servicioId = dto.servicioId ?? servicioGuardado.id;

        // «Sin cambios» se decide antes de leer disponibilidad: no hace falta
        // consultar nada para rechazar una petición que no mueve la reserva.
        const inicioGuardado = fechaAUtc(datos.inicio);
        if (
          inicioGuardado?.getTime() === inicio.getTime() &&
          servicioId === servicioGuardado.id
        ) {
          throw new BadRequestException(
            'No hay cambios: elige otra fecha, otra hora u otro servicio.',
          );
        }

        // Misma comprobación que al crear, excluyendo la reserva que se mueve:
        // si solo la cambiamos 30 minutos, su propio intervalo no debe chocar.
        const { servicioRef, servicio, fin } =
          await this.disponibilidad.comprobarInicioEnTransaccion(
            tx,
            db,
            negocioId,
            servicioId,
            inicio,
            ahora,
            id,
          );

        // D5/RN-57, T18 (confirmada por el PO): una Confirmada que pasa a
        // Pendiente es una solicitud nueva para el negocio, con plazo de 2 h.
        // Una Pendiente conserva su plazo: moverla nunca lo alarga, solo lo
        // acota al nuevo inicio. No es vencida (se rechazó arriba), así que su
        // `venceEn` guardado siempre está en el futuro.
        const venceEnGuardado = fechaAUtc(datos.venceEn);
        const venceEnPlazo = Math.min(
          ahora.getTime() + PLAZO_RESPUESTA_MS,
          inicio.getTime(),
        );
        const venceEn = new Date(
          datos.estado === 'pendiente' && venceEnGuardado
            ? Math.min(venceEnGuardado.getTime(), venceEnPlazo)
            : venceEnPlazo,
        );
        tx.update(ref, {
          inicio,
          fin,
          servicio,
          estado: 'pendiente',
          venceEn,
          actualizadaEn: ahora,
          reprogramadaEn: ahora,
          // BE#112: la nueva hora se recordará de nuevo cuando se confirme.
          recordatorioEnviadoEn: FieldValue.delete(),
        });
        if (servicioId !== servicioGuardado.id) {
          // D6: el servicio nuevo ya tiene reservas y no se puede eliminar.
          tx.update(servicioRef, { tuvoReservas: true });
        }
        // Candado por negocio (D3, RN-40), igual que al crear.
        tx.update(db.collection('negocios').doc(negocioId), {
          actualizadoEn: FieldValue.serverTimestamp(),
        });

        anterior = datos;
        servicioNombre = servicio.nombre;
        return {
          id,
          folio: typeof datos.folio === 'string' ? datos.folio : '',
          estado: 'pendiente' as const,
          inicio: inicio.toISOString(),
          fin: fin.toISOString(),
          precio: servicio.precio,
          duracionMin: servicio.duracionMin,
          venceEn: venceEn.toISOString(),
          reprogramadaEn: ahora.toISOString(),
        } satisfies RespuestaReprogramacionDto;
      })
      .catch((error: unknown) => {
        if (esTransaccionAbortada(error)) {
          throw new ConflictException(
            'El horario elegido ya no está disponible. Elige otro horario.',
          );
        }
        throw error;
      });

    // HU-N69: el aviso va después de la transacción; un fallo solo se loguea.
    try {
      const inicioAnterior = fechaAUtc(anterior.inicio);
      if (inicioAnterior && typeof anterior.negocioId === 'string') {
        await this.notificaciones.avisarReservaReprogramada({
          negocioId: anterior.negocioId,
          clienteUid,
          reservaId: id,
          folio: respuesta.folio,
          servicioNombre,
          inicioAnterior,
          inicioNuevo: inicio,
        });
      }
    } catch (error) {
      this.logger.error(
        `No se pudo crear el aviso de reprogramación de la reserva ${id}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
    return respuesta;
  }

  /** HU-C72: disponibilidad para mover la reserva, sin contarla como ocupada. */
  async consultarDisponibilidad(
    usuario: UsuarioAutenticado | undefined,
    id: string,
    query: DisponibilidadReprogramacionQueryDto,
  ): Promise<DiaDisponibilidadDto[] | HoraDisponibilidadDto[]> {
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const db = this.firebase.firestore();
    const snapshot = await db.collection('reservas').doc(id).get();
    const datos = snapshot.data() ?? {};
    // RN-45: no revelar si la reserva es de otro cliente.
    if (!snapshot.exists || datos.clienteUid !== clienteUid) {
      throw new NotFoundException('La reserva no existe.');
    }
    const negocioId =
      typeof datos.negocioId === 'string' ? datos.negocioId : '';
    const servicioId = query.servicioId ?? servicioDe(datos.servicio).id;
    if (!negocioId || !servicioId) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    return this.disponibilidad.consultar(
      negocioId,
      servicioId,
      query.fecha,
      id,
    );
  }

  /** Detalle propio (RN-45), con vencimiento efectivo al leer (RN-58, D5). */
  async obtenerDetalle(
    usuario: UsuarioAutenticado | undefined,
    id: string,
  ): Promise<RespuestaDetalleReservaClienteDto> {
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    if (!id || id.includes('/') || id.trim().length === 0) {
      throw new BadRequestException('La reserva no es válida.');
    }

    const db = this.firebase.firestore();
    const snapshot = await db.collection('reservas').doc(id).get();
    if (!snapshot.exists) {
      throw new NotFoundException('Reserva no encontrada.');
    }
    const datos = snapshot.data() ?? {};
    // RN-45: no revelar si una reserva de otro cliente existe.
    if (datos.clienteUid !== clienteUid) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    const ahora = new Date();
    const estado = estadoEfectivo(datos, ahora);
    const cancelacion = evaluarCancelacionCliente(datos, ahora);
    const reprogramacion = evaluarReprogramacionCliente(datos, ahora);
    const negocioId =
      typeof datos.negocioId === 'string' ? datos.negocioId : '';
    const negocioSnapshot = negocioId
      ? await db.collection('negocios').doc(negocioId).get()
      : null;
    const negocio = negocioSnapshot?.exists
      ? (negocioSnapshot.data() ?? {})
      : {};
    const mostrarMotivo =
      estado === 'rechazada' ||
      (estado === 'cancelada' && datos.canceladaPor === 'negocio');

    return {
      id: snapshot.id,
      folio: typeof datos.folio === 'string' ? datos.folio : '',
      estado,
      inicio: fechaAUtc(datos.inicio)?.toISOString() ?? '',
      fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
      venceEn: fechaAUtc(datos.venceEn)?.toISOString() ?? null,
      servicio: servicioDe(datos.servicio),
      negocio: {
        id: negocioId,
        nombre: typeof negocio.nombre === 'string' ? negocio.nombre : '',
        direccionTexto: leerDireccion(negocio).direccionTexto,
        telefono: typeof negocio.telefono === 'string' ? negocio.telefono : '',
      },
      observaciones:
        typeof datos.observaciones === 'string' ? datos.observaciones : null,
      motivo:
        mostrarMotivo && typeof datos.motivo === 'string' ? datos.motivo : null,
      cancelable: cancelacion.cancelable,
      cancelableHasta: cancelacion.cancelableHasta,
      reprogramable: reprogramacion.reprogramable,
      reprogramableHasta: reprogramacion.reprogramableHasta,
      motivoNoReprogramable: reprogramacion.motivoNoReprogramable,
    };
  }

  /**
   * Reservas del cliente autenticado para la pantalla «Mis reservas».
   *
   * - Solo lee reservas con `clienteUid` igual al uid del token (RN-45).
   * - «Próximas»: estado efectivo Pendiente o Confirmada con inicio posterior a
   *   ahora, de la más cercana a la más lejana.
   * - «Historial»: todas las demás, de la más reciente a la más antigua.
   * - Una Pendiente con `venceEn` vencido se devuelve como
   *   `rechazada_vencimiento` aunque la tarea programada no haya corrido
   *   (RN-58, D5).
   */
  async listar(
    usuario: UsuarioAutenticado | undefined,
    filtro: ListarReservasClienteDto,
  ): Promise<RespuestaReservasClienteDto> {
    // RN-45: el cliente sale del token, nunca de un parámetro de la petición.
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    const ahora = new Date();
    const vista = filtro.vista ?? 'proximas';
    if (vista !== 'proximas' && vista !== 'historial') {
      throw new BadRequestException(
        'La vista debe ser "proximas" u "historial".',
      );
    }

    const pagina = await this.leerPagina(clienteUid, vista, filtro, ahora);
    const negocios = await this.cargarNegocios(pagina.documentos);

    return {
      items: pagina.documentos.map((documento) =>
        this.aReserva(documento, ahora, negocios),
      ),
      siguiente: pagina.siguiente,
    };
  }

  /** Construye la consulta sobre el índice clienteUid + inicio de cada vista. */
  private consulta(
    clienteUid: string,
    vista: VistaReservasCliente,
    ahora: Date,
  ): Query {
    let consulta: Query = this.firebase
      .firestore()
      .collection('reservas')
      .where('clienteUid', '==', clienteUid);

    consulta =
      vista === 'proximas'
        ? consulta.where('inicio', '>', ahora).orderBy('inicio', 'asc')
        : consulta.orderBy('inicio', 'desc');

    return consulta;
  }

  /** Complemento de «próximas»: pasado o con un estado ya resuelto. */
  private perteneceAVista(
    documento: QueryDocumentSnapshot,
    vista: VistaReservasCliente,
    ahora: Date,
  ): boolean {
    const datos = documento.data() ?? {};
    const estado = estadoEfectivo(datos, ahora);
    const inicio = fechaAUtc(datos.inicio);
    const esFutura = inicio !== null && inicio.getTime() > ahora.getTime();
    const esPendienteOConfirmada =
      estado === ROL_PENDIENTE || estado === 'confirmada';

    return vista === 'proximas'
      ? esFutura && esPendienteOConfirmada
      : !esFutura || !esPendienteOConfirmada;
  }

  private async leerPagina(
    clienteUid: string,
    vista: VistaReservasCliente,
    filtro: ListarReservasClienteDto,
    ahora: Date,
  ): Promise<Pagina> {
    const cursor = await this.cursorDelCliente(clienteUid, filtro.cursor);
    let consulta = this.consulta(clienteUid, vista, ahora);
    if (cursor) {
      consulta = consulta.startAfter(cursor);
    }

    // El estado efectivo no se puede consultar en Firestore: se filtra en
    // memoria leyendo lotes hasta completar la página (RN-58).
    const documentos: QueryDocumentSnapshot[] = [];
    while (documentos.length <= filtro.limite) {
      const faltan = filtro.limite + 1 - documentos.length;
      const snapshot = await consulta.limit(faltan).get();

      for (const documento of snapshot.docs) {
        if (this.perteneceAVista(documento, vista, ahora)) {
          documentos.push(documento);
          if (documentos.length > filtro.limite) {
            break;
          }
        }
      }

      if (
        documentos.length > filtro.limite ||
        snapshot.docs.length < faltan ||
        snapshot.docs.length === 0
      ) {
        break;
      }

      consulta = consulta.startAfter(snapshot.docs[snapshot.docs.length - 1]);
    }

    const pagina = documentos.slice(0, filtro.limite);
    return {
      documentos: pagina,
      siguiente:
        documentos.length > filtro.limite && pagina.length > 0
          ? pagina[pagina.length - 1].id
          : null,
    };
  }

  private async cursorDelCliente(
    clienteUid: string,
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

    if (!snapshot.exists || snapshot.data()?.clienteUid !== clienteUid) {
      throw new BadRequestException(
        'El cursor no corresponde a una reserva del cliente.',
      );
    }

    return snapshot;
  }

  /** Una sola lectura por negocio distinto de la página (D5). */
  private async cargarNegocios(
    documentos: QueryDocumentSnapshot[],
  ): Promise<Map<string, NegocioReservaClienteDto>> {
    const ids = [
      ...new Set(
        documentos
          .map((documento) => documento.data()?.negocioId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    ];

    const negocios = this.firebase.firestore().collection('negocios');
    const entradas = await Promise.all(
      ids.map(async (id) => {
        const snapshot = await negocios.doc(id).get();
        const datos = snapshot.exists ? (snapshot.data() ?? {}) : {};
        return [
          id,
          {
            id,
            nombre: typeof datos.nombre === 'string' ? datos.nombre : '',
          },
        ] as const;
      }),
    );

    return new Map(entradas);
  }

  private aReserva(
    documento: QueryDocumentSnapshot,
    ahora: Date,
    negocios: Map<string, NegocioReservaClienteDto>,
  ): ReservaClienteDto {
    const datos = documento.data() ?? {};
    const negocioId =
      typeof datos.negocioId === 'string' ? datos.negocioId : '';

    return {
      id: documento.id,
      folio: typeof datos.folio === 'string' ? datos.folio : '',
      estado: estadoEfectivo(datos, ahora),
      inicio: fechaAUtc(datos.inicio)?.toISOString() ?? '',
      fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
      servicio: servicioDe(datos.servicio),
      negocio: negocios.get(negocioId) ?? { id: negocioId, nombre: '' },
    };
  }

  async crear(
    usuario: UsuarioAutenticado | undefined,
    dto: CrearReservaDto,
  ): Promise<RespuestaReservaCreadaDto> {
    // RN-03/RN-35: el cliente sale del token, nunca del cuerpo.
    const clienteUid = usuario?.uid;
    if (!clienteUid) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    const inicio = new Date(dto.inicio);
    if (Number.isNaN(inicio.getTime())) {
      throw new BadRequestException('La fecha y hora de inicio no es válida.');
    }

    const db = this.firebase.firestore();
    const reservaRef = db.collection('reservas').doc();

    const { creada, servicioNombre } = await db
      .runTransaction(async (tx) => {
        // HU-C14: la baja de la cuenta marca usuarios/{uid} en su propia
        // transacción; al leerlo aquí, una reserva nueva y la baja no pueden
        // confirmarse las dos (Firestore reintenta la que leyó el perfil viejo).
        const perfil = await tx.get(db.collection('usuarios').doc(clienteUid));
        if (!perfil.exists) {
          throw new ForbiddenException(
            'Tu cuenta ya no existe y no puede crear reservas.',
          );
        }
        if (perfil.data()?.eliminandoEn != null) {
          throw new ForbiddenException(
            'Tu cuenta se está eliminando y ya no puede crear reservas.',
          );
        }
        const ahora = new Date();
        const { servicioRef, servicio, fin } =
          await this.disponibilidad.comprobarInicioEnTransaccion(
            tx,
            db,
            dto.negocioId,
            dto.servicioId,
            inicio,
            ahora,
          );
        const folio = await this.folioUnico(tx, db);
        // RN-57: vence a las 2 horas o a la hora de inicio, lo que pase primero.
        const venceEn = new Date(
          Math.min(ahora.getTime() + PLAZO_RESPUESTA_MS, inicio.getTime()),
        );

        tx.create(reservaRef, {
          folio,
          clienteUid,
          negocioId: dto.negocioId,
          // MVP-09: copia del servicio en este momento.
          servicio,
          inicio,
          fin,
          estado: 'pendiente', // RN-55
          observaciones: dto.observaciones || null,
          venceEn,
          creadaEn: ahora,
          actualizadaEn: ahora,
        });
        // D6: un servicio con reservas ya no se puede eliminar.
        tx.update(servicioRef, { tuvoReservas: true });
        // Candado por negocio (D3, RN-40): toda solicitud escribe el documento
        // del negocio que ya leyó, así Firestore serializa las solicitudes del
        // mismo negocio aunque sean de servicios distintos, sin depender de que
        // bloquee el rango de la consulta de reservas. Solo toca `actualizadoEn`,
        // que el documento ya tiene; no cambia perfilCompleto ni visible.
        tx.update(db.collection('negocios').doc(dto.negocioId), {
          actualizadoEn: FieldValue.serverTimestamp(),
        });

        return {
          creada: {
            id: reservaRef.id,
            folio,
            estado: 'pendiente' as const,
            inicio: inicio.toISOString(),
            fin: fin.toISOString(),
            precio: servicio.precio,
            duracionMin: servicio.duracionMin,
            venceEn: venceEn.toISOString(),
          } satisfies RespuestaReservaCreadaDto,
          servicioNombre: servicio.nombre,
        };
      })
      .catch((error: unknown) => {
        // Firestore reintenta la transacción unas cuantas veces; si la
        // contención no se resuelve falla con ABORTED. Para el cliente es un
        // horario que no pudo apartarse: 409 en lugar de 500.
        if (esTransaccionAbortada(error)) {
          throw new ConflictException(
            'El horario elegido ya no está disponible. Elige otro horario.',
          );
        }
        throw error;
      });

    // MVP-28: el aviso se crea después de la transacción. Un fallo al crear el
    // aviso o al mandar el push se registra, pero no cambia la respuesta.
    try {
      await this.notificaciones.avisarSolicitudRegistrada({
        uid: clienteUid,
        reservaId: creada.id,
        folio: creada.folio,
        servicioNombre,
        inicio,
        venceEn: new Date(creada.venceEn),
        negocioId: dto.negocioId,
      });
    } catch (error) {
      this.logger.error(
        `No se pudo crear el aviso al cliente de la reserva ${creada.id}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // MVP-29: el negocio recibe la solicitud nueva. También va después de la
    // transacción y un fallo solo se registra en el log.
    try {
      await this.notificaciones.avisarNuevaSolicitud({
        negocioId: dto.negocioId,
        clienteUid,
        reservaId: creada.id,
        folio: creada.folio,
        servicioNombre,
        inicio,
        venceEn: new Date(creada.venceEn),
      });
    } catch (error) {
      this.logger.error(
        `No se pudo crear el aviso al negocio de la reserva ${creada.id}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    return creada;
  }

  /** Busca un folio que ninguna reserva tenga, dentro de la transacción. */
  private async folioUnico(tx: Transaction, db: Firestore): Promise<string> {
    for (let intento = 0; intento < INTENTOS_FOLIO; intento++) {
      const folio = this.generarFolio();
      const existentes = await tx.get(
        db.collection('reservas').where('folio', '==', folio).limit(1),
      );
      if (existentes.empty) {
        return folio;
      }
    }
    throw new ServiceUnavailableException(
      'No se pudo generar el folio de la reserva. Intenta de nuevo.',
    );
  }
}

/** Código gRPC ABORTED (10) con el que Firestore agota los reintentos. */
function esTransaccionAbortada(error: unknown): boolean {
  const codigo = (error as { code?: unknown } | null)?.code;
  return codigo === 10 || codigo === 'aborted' || codigo === 'ABORTED';
}
