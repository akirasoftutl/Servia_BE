import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DocumentData,
  DocumentReference,
  Firestore,
  Query,
  Transaction,
} from 'firebase-admin/firestore';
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
  partesFechaLocalConSegundos,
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

/** Resultado de comprobar un inicio libre dentro de una transacción. */
export interface InicioComprobado {
  servicioRef: DocumentReference;
  /** Copia del servicio en este momento (MVP-09: precio y duración congelados). */
  servicio: {
    id: string;
    nombre: string;
    precio: number;
    duracionMin: number;
  };
  fin: Date;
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
    /** Reserva que se está moviendo: no se cuenta como ocupada (HU-C72). */
    excluirReservaId?: string,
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
          excluirReservaId,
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
        excluirReservaId,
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
   * Comprueba, dentro de una transacción de Firestore, que `inicio` sea un
   * horario libre para el servicio (RN-31, RN-40). Todas las lecturas pasan por
   * `tx.get`, así que la verificación y la escritura de la reserva quedan en la
   * misma transacción y dos solicitudes simultáneas no pueden tomar el mismo
   * horario. Usa el mismo cálculo que `consultar`: horario semanal, rejilla de
   * 30 minutos, el servicio completo cabe (RN-28), bloqueos activos (RN-33,
   * RN-34), Pendientes no vencidas y Confirmadas ocupan (RN-41, D2) y zona
   * horaria del negocio.
   *
   * - 404 si el negocio no existe, no es visible o está inactivo, o si el
   *   servicio no existe o está inactivo.
   * - 400 si `inicio` ya pasó o cae fuera de los próximos 30 días.
   * - 409 si el negocio pausó las reservas o el horario no está libre.
   *
   * `excluirReservaId` permite mover una reserva sin que su propio intervalo
   * choque con el nuevo horario (HU-C71/HU-C72).
   */
  async comprobarInicioEnTransaccion(
    tx: Transaction,
    db: Firestore,
    negocioId: string,
    servicioId: string,
    inicio: Date,
    ahora: Date,
    excluirReservaId?: string,
  ): Promise<InicioComprobado> {
    const negocioRef = db.collection('negocios').doc(negocioId);
    const negocioDoc = await tx.get(negocioRef);
    const datosNegocio = negocioDoc.exists ? (negocioDoc.data() ?? {}) : null;
    if (
      !datosNegocio ||
      datosNegocio.visible !== true ||
      datosNegocio.activo === false
    ) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    const servicioRef = negocioRef.collection('servicios').doc(servicioId);
    const servicioDoc = await tx.get(servicioRef);
    const datosServicio = servicioDoc.exists
      ? (servicioDoc.data() ?? {})
      : null;
    if (!datosServicio || datosServicio.activo !== true) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    const zonaHoraria = normalizarZonaHoraria(
      datosNegocio.zonaHoraria as string | undefined,
    );
    if (inicio.getTime() <= ahora.getTime()) {
      throw new BadRequestException('La hora de inicio ya pasó.');
    }
    const hoy = fechaLocalTexto(ahora, zonaHoraria);
    const fecha = fechaLocalTexto(inicio, zonaHoraria);
    this.validarFechaSolicitada(
      fecha,
      hoy,
      sumarDias(hoy, DIAS_VENTANA_DISPONIBILIDAD - 1),
    );

    // RN-13/RN-14: con las reservas pausadas no se aceptan solicitudes.
    if (datosNegocio.aceptaReservas === false) {
      throw new ConflictException(
        'El negocio no está recibiendo reservas por ahora.',
      );
    }

    const horarioDoc = await tx.get(
      negocioRef.collection('horario').doc('semana'),
    );
    const datosHorario = horarioDoc.exists ? (horarioDoc.data() ?? {}) : {};
    const bloqueos = intervalosBloqueosActivos(
      (await tx.get(this.consultaBloqueosActivos(db, negocioId))).docs.map(
        (doc) => doc.data(),
      ),
    );
    const reservas = intervalosReservasOcupadas(
      (
        await tx.get(
          this.consultaReservasDelRango(
            db,
            negocioId,
            fecha,
            diaSiguienteIso(fecha),
            zonaHoraria,
          ),
        )
      )
        .docs.filter((doc) => doc.id !== excluirReservaId)
        .map((doc) => doc.data()),
      ahora,
    );

    const duracionMin = Number(datosServicio.duracionMin);
    const { hora, minuto } = partesFechaLocalConSegundos(inicio, zonaHoraria);
    const horaLocal = minutosAHora(hora * 60 + minuto);
    const esInicioDeLaRejilla =
      fechaLocalAUtcConZonaNormalizada(
        fecha,
        horaLocal,
        zonaHoraria,
      ).getTime() === inicio.getTime();
    const libre =
      esInicioDeLaRejilla &&
      this.calcularHorarios(
        fecha,
        datosHorario,
        duracionMin,
        zonaHoraria,
        reservas,
        bloqueos,
        ahora,
      ).some((horario) => horario.hora === horaLocal && horario.disponible);

    if (!libre) {
      throw new ConflictException(
        'El horario elegido ya no está disponible. Elige otro horario.',
      );
    }

    return {
      servicioRef,
      servicio: {
        id: servicioId,
        nombre: String(datosServicio.nombre ?? ''),
        precio: Number(datosServicio.precio ?? 0),
        duracionMin,
      },
      fin: new Date(inicio.getTime() + duracionMin * 60_000),
    };
  }

  /**
   * Comprueba, dentro de una transacción de Firestore, que una solicitud pendiente
   * pueda ser aceptada por el negocio sin chocar con bloqueos activos ni con
   * otras reservas que ocupan horario (confirmadas o pendientes no vencidas) (MVP-24).
   *
   * Excluye la reserva que se está aceptando (
eservaId) para no colisionar consigo misma.
   */
  async comprobarHorarioDisponibleParaAceptar(
    tx: Transaction,
    db: Firestore,
    negocioId: string,
    reservaId: string,
    inicio: Date,
    fin: Date,
    zonaHoraria: string,
    ahora: Date = new Date(),
  ): Promise<void> {
    const fecha = fechaLocalTexto(inicio, zonaHoraria);
    const bloqueosSnapshot = await tx.get(
      this.consultaBloqueosActivos(db, negocioId),
    );
    const bloqueos = intervalosBloqueosActivos(
      bloqueosSnapshot.docs.map((doc) => doc.data()),
    );

    const reservasSnapshot = await tx.get(
      this.consultaReservasDelRango(
        db,
        negocioId,
        fecha,
        diaSiguienteIso(fecha),
        zonaHoraria,
      ),
    );
    const reservasOcupadas = intervalosReservasOcupadas(
      reservasSnapshot.docs
        .filter((doc) => doc.id !== reservaId)
        .map((doc) => doc.data()),
      ahora,
    );

    const chocaConReserva = reservasOcupadas.some((intervalo) =>
      this.solapa(inicio, fin, intervalo),
    );
    const chocaConBloqueo = bloqueos.some((intervalo) =>
      this.solapa(inicio, fin, intervalo),
    );

    if (chocaConReserva || chocaConBloqueo) {
      throw new ConflictException(
        'El horario de esta reserva ya no está disponible. No se puede confirmar.',
      );
    }
  }

  /**
   * Obtiene las reservas pendientes y confirmadas que empiezan dentro del
   * rango consultado. El filtro por estado se hace en memoria para no requerir
   * un índice compuesto adicional. `excluirReservaId` deja fuera la reserva
   * que se está reprogramando (HU-C72).
   */
  private async obtenerReservasOcupadas(
    db: Firestore,
    negocioId: string,
    desdeFecha: string,
    hastaFechaExclusiva: string,
    zonaHoraria: string,
    ahora: Date,
    excluirReservaId?: string,
  ): Promise<IntervaloUtc[]> {
    const snapshot = await this.consultaReservasDelRango(
      db,
      negocioId,
      desdeFecha,
      hastaFechaExclusiva,
      zonaHoraria,
    ).get();
    return intervalosReservasOcupadas(
      snapshot.docs
        .filter((doc) => doc.id !== excluirReservaId)
        .map((doc) => doc.data()),
      ahora,
    );
  }

  private consultaReservasDelRango(
    db: Firestore,
    negocioId: string,
    desdeFecha: string,
    hastaFechaExclusiva: string,
    zonaHoraria: string,
  ): Query {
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

    return db
      .collection('reservas')
      .where('negocioId', '==', negocioId)
      .where('inicio', '>=', desde)
      .where('inicio', '<', hasta);
  }

  /**
   * Obtiene los bloqueos activos del negocio. Los bloqueos con fechas
   * inválidas se ignoran para no bloquear la agenda por datos corruptos.
   */
  private async obtenerBloqueosActivos(
    db: Firestore,
    negocioId: string,
  ): Promise<IntervaloUtc[]> {
    const snapshot = await this.consultaBloqueosActivos(db, negocioId).get();
    return intervalosBloqueosActivos(snapshot.docs.map((doc) => doc.data()));
  }

  private consultaBloqueosActivos(db: Firestore, negocioId: string): Query {
    return db
      .collection('negocios')
      .doc(negocioId)
      .collection('bloqueos')
      .where('activo', '==', true);
  }
}

function intervalosValidos(
  intervalos: Array<{ inicio: Date | null; fin: Date | null }>,
): IntervaloUtc[] {
  return intervalos.filter(
    (intervalo): intervalo is IntervaloUtc =>
      intervalo.inicio !== null &&
      intervalo.fin !== null &&
      intervalo.fin.getTime() > intervalo.inicio.getTime(),
  );
}

/**
 * Intervalos de las reservas que ocupan horario: Confirmadas y Pendientes no
 * vencidas. RN-41/RN-57/RN-58: una Pendiente con `venceEn` pasado libera el
 * horario aunque la tarea de vencimiento aún no haya corrido.
 */
export function intervalosReservasOcupadas(
  reservas: DocumentData[],
  ahora: Date,
): IntervaloUtc[] {
  return intervalosValidos(
    reservas
      .filter((datos) => {
        if (!ESTADOS_QUE_OCUPAN_HORARIO.has(String(datos.estado ?? ''))) {
          return false;
        }
        const venceEn = fechaAUtcDateONull(datos.venceEn);
        return datos.estado !== 'pendiente' || !venceEn || venceEn > ahora;
      })
      .map((datos) => ({
        inicio: fechaAUtcDateONull(datos.inicio),
        fin: fechaAUtcDateONull(datos.fin),
      })),
  );
}

/** Intervalos de los bloqueos activos con fechas válidas. */
export function intervalosBloqueosActivos(bloqueos: DocumentData[]): IntervaloUtc[] {
  return intervalosValidos(
    bloqueos
      .filter((datos) => datos.activo === true)
      .map((datos) => ({
        inicio: fechaAUtcDateONull(datos.inicio),
        fin: fechaAUtcDateONull(datos.fin),
      })),
  );
}
