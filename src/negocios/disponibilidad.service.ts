import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Firestore } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { normalizarZonaHoraria, horaAMinutos } from './horario-tiempo.util.js';
import {
  DIAS_VENTANA_DISPONIBILIDAD,
  INTERVALO_DISPONIBILIDAD_MINUTOS,
  diaSiguienteIso,
  esFechaTextoValida,
  fechaAUtcDateONull,
  fechaLocalAUtcConZonaNormalizada,
  fechaLocalTexto,
  minutosAHora,
  nombreDiaSemana,
  sumarDias,
  ventanaDeFechas,
} from './disponibilidad-tiempo.util.js';
import type {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from './dto/respuesta-disponibilidad.dto.js';

interface IntervaloUtc {
  inicio: Date;
  fin: Date;
}

interface IntervaloHorario {
  abre: number;
  cierra: number;
}

const ESTADOS_QUE_OCUPAN_HORARIO = new Set(['pendiente', 'confirmada']);

@Injectable()
export class DisponibilidadService {
  constructor(private readonly firebase: FirebaseService) {}

  /**
   * Consulta la disponibilidad de un servicio de un negocio visible.
   *
   * - Sin `fecha`: devuelve los próximos 30 días como `{ fecha, disponible }`.
   * - Con `fecha`: devuelve los horarios de inicio de ese día cada 30 minutos
   *   como `{ hora, disponible }`.
   *
   * Aplica RN-28 (el servicio completo debe caber en el horario), RN-30
   * (reservas pendientes/confirmadas ocupan horario), RN-33/RN-34 (bloqueos
   * activos) y RN-39 (no ofrecer horarios que ya pasaron en la zona horaria
   * del negocio).
   */
  async consultar(
    negocioId: string,
    servicioId: string,
    fecha?: string,
  ): Promise<DiaDisponibilidadDto[] | HoraDisponibilidadDto[]> {
    const db = this.firebase.firestore();

    const negocioDoc = await db.collection('negocios').doc(negocioId).get();
    if (!negocioDoc.exists) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    const datosNegocio = negocioDoc.data() ?? {};
    if (datosNegocio.visible !== true || datosNegocio.activo === false) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    const servicioDoc = await db
      .collection('negocios')
      .doc(negocioId)
      .collection('servicios')
      .doc(servicioId)
      .get();

    if (!servicioDoc.exists) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    const datosServicio = servicioDoc.data() ?? {};
    if (datosServicio.activo !== true) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    const duracionMin = Number(datosServicio.duracionMin);
    const zonaHoraria = normalizarZonaHoraria(
      datosNegocio.zonaHoraria as string | undefined,
    );
    const ahora = new Date();
    const hoy = fechaLocalTexto(ahora, zonaHoraria);
    const ultimoDia = sumarDias(hoy, DIAS_VENTANA_DISPONIBILIDAD - 1);

    const fechaSolicitada = fecha?.trim();
    if (fechaSolicitada !== undefined) {
      this.validarFechaSolicitada(fechaSolicitada, hoy, ultimoDia);
    }

    // RN-13/RN-14: la pausa conserva la visibilidad, pero no ofrece reservas.
    if (datosNegocio.aceptaReservas === false) {
      return fechaSolicitada !== undefined
        ? []
        : ventanaDeFechas(hoy, DIAS_VENTANA_DISPONIBILIDAD).map((dia) => ({
            fecha: dia,
            disponible: false,
          }));
    }

    const horarioDoc = await db
      .collection('negocios')
      .doc(negocioId)
      .collection('horario')
      .doc('semana')
      .get();

    const datosHorario = horarioDoc.exists ? (horarioDoc.data() ?? {}) : {};

    if (fechaSolicitada !== undefined) {
      const [reservas, bloqueos] = await Promise.all([
        this.obtenerReservasOcupadas(
          db,
          negocioId,
          fechaSolicitada,
          diaSiguienteIso(fechaSolicitada),
          zonaHoraria,
          ahora,
        ),
        this.obtenerBloqueosActivos(db, negocioId),
      ]);

      return this.calcularHorarios(
        fechaSolicitada,
        datosHorario,
        duracionMin,
        zonaHoraria,
        reservas,
        bloqueos,
        ahora,
      );
    }

    const [reservas, bloqueos] = await Promise.all([
      this.obtenerReservasOcupadas(
        db,
        negocioId,
        hoy,
        diaSiguienteIso(ultimoDia),
        zonaHoraria,
        ahora,
      ),
      this.obtenerBloqueosActivos(db, negocioId),
    ]);

    return ventanaDeFechas(hoy, DIAS_VENTANA_DISPONIBILIDAD).map((dia) => ({
      fecha: dia,
      disponible: this.calcularHorarios(
        dia,
        datosHorario,
        duracionMin,
        zonaHoraria,
        reservas,
        bloqueos,
        ahora,
      ).some((horario) => horario.disponible),
    }));
  }

  /**
   * Valida que la fecha enviada exista en el calendario y esté dentro de la
   * ventana de 30 días que inicia hoy en la zona horaria del negocio.
   */
  private validarFechaSolicitada(
    fecha: string,
    hoy: string,
    ultimoDia: string,
  ): void {
    if (!esFechaTextoValida(fecha)) {
      throw new BadRequestException(
        'La fecha no es válida o no existe en el calendario (formato AAAA-MM-DD).',
      );
    }

    if (fecha < hoy) {
      throw new BadRequestException('La fecha no puede estar en el pasado.');
    }

    if (fecha > ultimoDia) {
      throw new BadRequestException(
        `La fecha debe estar dentro de los próximos ${DIAS_VENTANA_DISPONIBILIDAD} días.`,
      );
    }
  }

  /**
   * Genera los horarios de inicio del día cada 30 minutos y marca si cada uno
   * está libre. Solo genera inicios donde el servicio completo cabe antes del
   * cierre (RN-28) y descarta los que ya pasaron (RN-39).
   */
  private calcularHorarios(
    fecha: string,
    datosHorario: Record<string, unknown>,
    duracionMin: number,
    zonaHoraria: string,
    reservas: IntervaloUtc[],
    bloqueos: IntervaloUtc[],
    ahora: Date,
  ): HoraDisponibilidadDto[] {
    const intervalo = this.obtenerIntervaloHorario(datosHorario, fecha);
    if (!intervalo) {
      return [];
    }

    if (!Number.isFinite(duracionMin) || duracionMin <= 0) {
      return [];
    }

    const horarios: HoraDisponibilidadDto[] = [];

    for (
      let minutos = intervalo.abre;
      minutos + duracionMin <= intervalo.cierra;
      minutos += INTERVALO_DISPONIBILIDAD_MINUTOS
    ) {
      const hora = minutosAHora(minutos);
      const inicio = fechaLocalAUtcConZonaNormalizada(fecha, hora, zonaHoraria);

      // No se ofrecen horarios que ya pasaron.
      if (inicio.getTime() <= ahora.getTime()) {
        continue;
      }

      const fin = new Date(inicio.getTime() + duracionMin * 60_000);
      const ocupado =
        reservas.some((reserva) => this.solapa(inicio, fin, reserva)) ||
        bloqueos.some((bloqueo) => this.solapa(inicio, fin, bloqueo));

      horarios.push({ hora, disponible: !ocupado });
    }

    return horarios;
  }

  private obtenerIntervaloHorario(
    datosHorario: Record<string, unknown>,
    fecha: string,
  ): IntervaloHorario | null {
    const valor = datosHorario[nombreDiaSemana(fecha)];
    if (!valor || typeof valor !== 'object') {
      return null;
    }

    const { abre, cierra } = valor as { abre?: unknown; cierra?: unknown };
    const minutosAbre = horaAMinutos(abre);
    const minutosCierra = horaAMinutos(cierra);

    if (
      minutosAbre === null ||
      minutosCierra === null ||
      minutosCierra <= minutosAbre
    ) {
      return null;
    }

    return { abre: minutosAbre, cierra: minutosCierra };
  }

  private solapa(inicio: Date, fin: Date, intervalo: IntervaloUtc): boolean {
    return (
      intervalo.inicio.getTime() < fin.getTime() &&
      intervalo.fin.getTime() > inicio.getTime()
    );
  }

  /**
   * Obtiene las reservas pendientes y confirmadas que empiezan dentro del
   * rango consultado. El filtro por estado se hace en memoria para no requerir
   * un índice compuesto adicional.
   */
  private async obtenerReservasOcupadas(
    db: Firestore,
    negocioId: string,
    desdeFecha: string,
    hastaFechaExclusiva: string,
    zonaHoraria: string,
    ahora: Date,
  ): Promise<IntervaloUtc[]> {
    const desde = fechaLocalAUtcConZonaNormalizada(
      desdeFecha,
      '00:00',
      zonaHoraria,
    );
    const hasta = fechaLocalAUtcConZonaNormalizada(
      hastaFechaExclusiva,
      '00:00',
      zonaHoraria,
    );

    const snapshot = await db
      .collection('reservas')
      .where('negocioId', '==', negocioId)
      .where('inicio', '>=', desde)
      .where('inicio', '<', hasta)
      .get();

    return snapshot.docs
      .map((doc) => doc.data())
      .filter((datos) => {
        if (!ESTADOS_QUE_OCUPAN_HORARIO.has(String(datos.estado ?? ''))) {
          return false;
        }
        // RN-41/RN-57/RN-58: liberar al vencer aunque la tarea aún no haya corrido.
        const venceEn = fechaAUtcDateONull(datos.venceEn);
        return datos.estado !== 'pendiente' || !venceEn || venceEn > ahora;
      })
      .map((datos) => ({
        inicio: fechaAUtcDateONull(datos.inicio),
        fin: fechaAUtcDateONull(datos.fin),
      }))
      .filter(
        (intervalo): intervalo is IntervaloUtc =>
          intervalo.inicio !== null &&
          intervalo.fin !== null &&
          intervalo.fin.getTime() > intervalo.inicio.getTime(),
      );
  }

  /**
   * Obtiene los bloqueos activos del negocio. Los bloqueos con fechas
   * inválidas se ignoran para no bloquear la agenda por datos corruptos.
   */
  private async obtenerBloqueosActivos(
    db: Firestore,
    negocioId: string,
  ): Promise<IntervaloUtc[]> {
    const snapshot = await db
      .collection('negocios')
      .doc(negocioId)
      .collection('bloqueos')
      .where('activo', '==', true)
      .get();

    return snapshot.docs
      .map((doc) => doc.data())
      .filter((datos) => datos.activo === true)
      .map((datos) => ({
        inicio: fechaAUtcDateONull(datos.inicio),
        fin: fechaAUtcDateONull(datos.fin),
      }))
      .filter(
        (intervalo): intervalo is IntervaloUtc =>
          intervalo.inicio !== null &&
          intervalo.fin !== null &&
          intervalo.fin.getTime() > intervalo.inicio.getTime(),
      );
  }
}
