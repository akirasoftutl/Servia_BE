import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import type {
  DocumentReference,
  Query,
  QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import {
  ROL_PENDIENTE,
  ROL_VENCIDA,
  servicioDe,
} from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';

/** Tamaño de cada lote de la consulta de pendientes vencidas. */
const TAMANO_LOTE = 100;

/**
 * Vencimiento automático de solicitudes (MVP-25).
 *
 * Cada minuto revisa las reservas `pendiente` cuyo `venceEn` ya pasó y las
 * cambia a `rechazada_vencimiento`. Cada reserva se vuelve a leer dentro de una
 * transacción para no pisar una aceptación, rechazo o cancelación que haya
 * ocurrido entre la consulta y la escritura.
 */
@Injectable()
export class VencimientoReservasService {
  private readonly logger = new Logger(VencimientoReservasService.name);
  private readonly habilitado: boolean;
  private enCurso = false;

  constructor(
    private readonly firebase: FirebaseService,
    config: ConfigService,
    private readonly notificaciones?: NotificacionesService,
  ) {
    // VENCIMIENTO_AUTOMATICO=false apaga la tarea programada (MVP-25).
    this.habilitado = config.get<boolean>('vencimientoAutomatico') ?? true;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async vencerPorTarea(): Promise<void> {
    if (!this.habilitado || this.enCurso) {
      return;
    }

    this.enCurso = true;
    try {
      const vencidas = await this.vencerPendientes(new Date());
      this.logger.log(
        `Vencimiento automático: ${vencidas} reserva(s) pendiente(s) vencida(s).`,
      );
    } catch (error) {
      // La tarea nunca debe tumbar la API: si Firebase falta o una lectura
      // falla, se registra y se reintenta en la siguiente ejecución.
      this.logger.error(
        `No se pudieron vencer las reservas pendientes: ${this.mensajeDeError(error)}`,
      );
    } finally {
      this.enCurso = false;
    }
  }

  /**
   * Marca como `rechazada_vencimiento` las reservas todavía `pendiente` cuyo
   * `venceEn` es menor o igual a `ahora`. Devuelve cuántas vencieron.
   */
  async vencerPendientes(ahora: Date): Promise<number> {
    const reservas = this.firebase.firestore().collection('reservas');
    let cursor: QueryDocumentSnapshot | undefined;
    let vencidas = 0;

    while (true) {
      let consulta: Query = reservas
        .where('estado', '==', ROL_PENDIENTE)
        .where('venceEn', '<=', ahora)
        .orderBy('venceEn', 'asc')
        .limit(TAMANO_LOTE);

      if (cursor) {
        consulta = consulta.startAfter(cursor);
      }

      const lote = await consulta.get();
      if (lote.empty) {
        break;
      }

      for (const documento of lote.docs) {
        try {
          if (await this.vencerUna(documento.ref, ahora)) {
            vencidas += 1;
          }
        } catch (error) {
          // Una reserva con problemas no detiene al resto del lote.
          this.logger.error(
            `No se pudo vencer la reserva '${documento.id}': ${this.mensajeDeError(error)}`,
          );
        }
      }

      if (lote.docs.length < TAMANO_LOTE) {
        break;
      }
      cursor = lote.docs[lote.docs.length - 1];
    }

    return vencidas;
  }

  /**
   * Relee la reserva dentro de una transacción y solo la vence si sigue
   * pendiente y su plazo ya pasó.
   */
  private async vencerUna(
    referencia: DocumentReference,
    ahora: Date,
  ): Promise<boolean> {
    const db = this.firebase.firestore();

    const aviso = await db.runTransaction(async (transaccion) => {
      const snapshot = await transaccion.get(referencia);
      if (!snapshot.exists) {
        return null;
      }

      const datos = snapshot.data() ?? {};
      const venceEn = fechaAUtc(datos.venceEn);
      if (
        datos.estado !== ROL_PENDIENTE ||
        venceEn === null ||
        venceEn.getTime() > ahora.getTime()
      ) {
        return null;
      }

      transaccion.update(referencia, {
        estado: ROL_VENCIDA,
        actualizadaEn: ahora,
      });

      return {
        uid: typeof datos.clienteUid === 'string' ? datos.clienteUid : '',
        reservaId: referencia.id,
        folio: typeof datos.folio === 'string' ? datos.folio : '',
        servicioNombre: servicioDe(datos.servicio).nombre,
      };
    });

    if (!aviso) {
      return false;
    }

    // MVP-28: el aviso se crea después de la transacción y no revierte el vencimiento.
    if (this.notificaciones && aviso.uid) {
      try {
        await this.notificaciones.avisarReservaVencida(aviso);
      } catch (error) {
        this.logger.error(
          `No se pudo crear el aviso de vencimiento de la reserva '${referencia.id}': ${this.mensajeDeError(error)}`,
        );
      }
    }

    return true;
  }

  private mensajeDeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
