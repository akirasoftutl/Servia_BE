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
import { servicioDe } from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';
import {
  ANTICIPACION_RECORDATORIO_MIN,
  TAMANO_LOTE_RECORDATORIOS,
} from './recordatorios-cita.constantes.js';

const MS_POR_MINUTO = 60_000;
const ESTADO_CONFIRMADA = 'confirmada';

interface CitaPorRecordar {
  negocioId: string;
  clienteUid: string;
  reservaId: string;
  folio: string;
  servicioNombre: string;
  inicio: Date;
}

/**
 * Recordatorio de la cita (HU-C79 y HU-N72, Servia_BE#112; T17).
 *
 * Cada minuto busca las reservas `confirmada` cuyo `inicio` cae dentro de los
 * próximos `ANTICIPACION_RECORDATORIO_MIN` minutos y que aún no tienen
 * `recordatorioEnviadoEn`. Cada reserva se relee en una transacción y se marca
 * con `recordatorioEnviadoEn` antes de avisar, así dos ejecuciones simultáneas
 * (o un reintento) nunca mandan dos recordatorios. El aviso va al cliente
 * (`RECORDATORIO_CITA`, siempre con push) y al negocio
 * (`RECORDATORIO_CITA_NEGOCIO`, push según `recordatorioCita`; D9, T15).
 *
 * La marca va primero: si el aviso falla después, no se reintenta (a lo más una
 * vez). Reprogramar (BE#117) borra la marca.
 */
@Injectable()
export class RecordatoriosCitaService {
  private readonly logger = new Logger(RecordatoriosCitaService.name);
  private readonly habilitado: boolean;
  private enCurso = false;

  constructor(
    private readonly firebase: FirebaseService,
    config: ConfigService,
    private readonly notificaciones?: NotificacionesService,
  ) {
    // RECORDATORIOS_AUTOMATICOS=false apaga la tarea programada.
    this.habilitado = config.get<boolean>('recordatoriosAutomaticos') ?? true;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async recordarPorTarea(): Promise<void> {
    if (!this.habilitado || this.enCurso) {
      return;
    }

    this.enCurso = true;
    try {
      const recordadas = await this.recordarCitas(new Date());
      this.logger.log(
        `Recordatorios: ${recordadas} cita(s) recordada(s) antes de su hora.`,
      );
    } catch (error) {
      // La tarea nunca debe tumbar la API; se reintenta en el siguiente minuto.
      this.logger.error(
        `No se pudieron enviar los recordatorios de cita: ${this.mensajeDeError(error)}`,
      );
    } finally {
      this.enCurso = false;
    }
  }

  /**
   * Recuerda las citas confirmadas que empiezan en `(ahora, ahora + anticipación]`
   * y no se habían recordado. Devuelve cuántas se recordaron.
   */
  async recordarCitas(ahora: Date): Promise<number> {
    const limite = new Date(
      ahora.getTime() + ANTICIPACION_RECORDATORIO_MIN * MS_POR_MINUTO,
    );
    const reservas = this.firebase.firestore().collection('reservas');
    let cursor: QueryDocumentSnapshot | undefined;
    let recordadas = 0;

    while (true) {
      let consulta: Query = reservas
        .where('estado', '==', ESTADO_CONFIRMADA)
        .where('inicio', '>', ahora)
        .where('inicio', '<=', limite)
        .orderBy('inicio', 'asc')
        .limit(TAMANO_LOTE_RECORDATORIOS);

      if (cursor) {
        consulta = consulta.startAfter(cursor);
      }

      const lote = await consulta.get();
      if (lote.empty) {
        break;
      }

      for (const documento of lote.docs) {
        // Firestore no consulta «campo ausente»: las ya recordadas se saltan aquí.
        if (documento.data()?.recordatorioEnviadoEn != null) {
          continue;
        }
        try {
          if (await this.recordarUna(documento.ref, ahora, limite)) {
            recordadas += 1;
          }
        } catch (error) {
          // Una reserva con problemas no detiene al resto del lote.
          this.logger.error(
            `No se pudo recordar la reserva '${documento.id}': ${this.mensajeDeError(error)}`,
          );
        }
      }

      if (lote.docs.length < TAMANO_LOTE_RECORDATORIOS) {
        break;
      }
      cursor = lote.docs[lote.docs.length - 1];
    }

    return recordadas;
  }

  /**
   * Relee la reserva en una transacción y, solo si sigue confirmada, dentro de
   * la ventana y sin marca, la marca. Después manda los avisos. Devuelve `true`
   * si se recordó.
   */
  private async recordarUna(
    referencia: DocumentReference,
    ahora: Date,
    limite: Date = new Date(
      ahora.getTime() + ANTICIPACION_RECORDATORIO_MIN * MS_POR_MINUTO,
    ),
  ): Promise<boolean> {
    const db = this.firebase.firestore();

    const cita = await db.runTransaction(
      async (transaccion): Promise<CitaPorRecordar | null> => {
        const snapshot = await transaccion.get(referencia);
        if (!snapshot.exists) {
          return null;
        }

        const datos = snapshot.data() ?? {};
        const inicio = fechaAUtc(datos.inicio);
        if (
          datos.estado !== ESTADO_CONFIRMADA ||
          datos.recordatorioEnviadoEn != null ||
          inicio === null ||
          inicio.getTime() <= ahora.getTime() ||
          inicio.getTime() > limite.getTime()
        ) {
          return null;
        }

        transaccion.update(referencia, { recordatorioEnviadoEn: ahora });

        return {
          negocioId: typeof datos.negocioId === 'string' ? datos.negocioId : '',
          clienteUid:
            typeof datos.clienteUid === 'string' ? datos.clienteUid : '',
          reservaId: referencia.id,
          folio: typeof datos.folio === 'string' ? datos.folio : '',
          servicioNombre: servicioDe(datos.servicio).nombre,
          inicio,
        };
      },
    );

    if (!cita) {
      return false;
    }

    // BE#116: sin cuenta de cliente (borrada o en proceso) no se recuerda a nadie.
    if (!cita.clienteUid || (await this.clienteEliminado(cita.clienteUid))) {
      return false;
    }

    if (this.notificaciones) {
      // Cada aviso va por separado: si uno falla, el otro sale igual.
      await this.avisar('cliente', cita, () =>
        this.notificaciones!.avisarRecordatorioCita(cita),
      );
      if (cita.negocioId) {
        await this.avisar('negocio', cita, () =>
          this.notificaciones!.avisarRecordatorioCitaNegocio(cita),
        );
      }
    }

    return true;
  }

  private async avisar(
    destino: 'cliente' | 'negocio',
    cita: CitaPorRecordar,
    enviar: () => Promise<void>,
  ): Promise<void> {
    try {
      await enviar();
    } catch (error) {
      this.logger.error(
        `No se pudo avisar al ${destino} del recordatorio de la reserva '${cita.reservaId}': ${this.mensajeDeError(error)}`,
      );
    }
  }

  private async clienteEliminado(uid: string): Promise<boolean> {
    const perfil = await this.firebase
      .firestore()
      .collection('usuarios')
      .doc(uid)
      .get();
    return !perfil.exists || perfil.data()?.eliminandoEn != null;
  }

  private mensajeDeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
