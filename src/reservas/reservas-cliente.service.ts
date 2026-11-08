import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import type { CrearReservaDto } from './dto/crear-reserva.dto.js';
import type { RespuestaReservaCreadaDto } from './dto/respuesta-reserva-creada.dto.js';
import { generarFolio } from './folio.util.js';

/** RN-57: el negocio tiene hasta 2 horas para responder. */
const PLAZO_RESPUESTA_MS = 2 * 60 * 60 * 1000;
const INTENTOS_FOLIO = 5;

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
