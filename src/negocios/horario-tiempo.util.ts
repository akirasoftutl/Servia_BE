/**
 * Utilidades de calendario y zona horaria para el horario semanal de atención
 * (MVP-10). Las horas del horario son locales del negocio; las reservas se
 * guardan en UTC, así que aquí convertimos los instantes UTC a la hora local
 * del negocio para saber si una reserva queda dentro del horario.
 */

export const ZONA_HORARIA_PREDETERMINADA = 'America/Mexico_City';

/** Días del horario en el orden en que se guardan y se muestran. */
export const DIAS_HORARIO = [
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
] as const;

export type DiaHorario = (typeof DIAS_HORARIO)[number];

/** Nombres de día indexados por el valor de Date#getUTCDay() (0 = domingo). */
const DIAS_POR_INDICE_UTC = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
] as const satisfies readonly DiaHorario[];

export interface IntervaloHorario {
  abre: string;
  cierra: string;
}

export type HorarioSemanal = Record<DiaHorario, IntervaloHorario | null>;

export interface PartesFechaLocal {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
}

/**
 * Devuelve una zona horaria IANA válida o la predeterminada si no viene o es
 * inválida. Evita que un dato corrupto en Firestore rompa el cálculo.
 */
export function normalizarZonaHoraria(zonaHoraria?: string | null): string {
  if (!zonaHoraria || typeof zonaHoraria !== 'string') {
    return ZONA_HORARIA_PREDETERMINADA;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zonaHoraria }).format();
    return zonaHoraria;
  } catch {
    return ZONA_HORARIA_PREDETERMINADA;
  }
}

/**
 * Convierte una fecha UTC a sus partes de calendario y hora local en la zona
 * horaria indicada. Usamos `hourCycle: 'h23'` para que la medianoche sea 00 y
 * no 24.
 */
export function partesFechaLocal(
  fecha: Date,
  zonaHoraria: string,
): PartesFechaLocal {
  const formateador = new Intl.DateTimeFormat('en-US', {
    timeZone: normalizarZonaHoraria(zonaHoraria),
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });

  const partes = formateador.formatToParts(fecha);
  const valor = (tipo: string): number =>
    Number.parseInt(
      partes.find((parte) => parte.type === tipo)?.value ?? '0',
      10,
    );

  const hora = valor('hour');
  return {
    anio: valor('year'),
    mes: valor('month'),
    dia: valor('day'),
    hora: hora === 24 ? 0 : hora,
    minuto: valor('minute'),
  };
}

/** Devuelve el día del horario (lunes…domingo) de una fecha local. */
export function diaHorarioLocal(partes: PartesFechaLocal): DiaHorario {
  const diaSemana = new Date(
    Date.UTC(partes.anio, partes.mes - 1, partes.dia),
  ).getUTCDay();
  return DIAS_POR_INDICE_UTC[diaSemana];
}

/** Convierte una hora HH:mm a minutos desde la medianoche, o null si es inválida. */
export function horaAMinutos(hora: unknown): number | null {
  if (typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    return null;
  }
  const [horas, minutos] = hora.split(':').map(Number);
  return horas * 60 + minutos;
}

function claveFechaLocal(partes: PartesFechaLocal): string {
  return `${partes.anio}-${partes.mes}-${partes.dia}`;
}

/**
 * Indica si una reserva (inicio y fin en UTC) queda fuera del horario local
 * del negocio. Se considera fuera cuando:
 * - el día local de inicio es de descanso;
 * - la reserva empieza antes de la apertura;
 * - la reserva termina después del cierre;
 * - la reserva cruza la medianoche local (el horario es de un solo turno por
 *   día y no admite turnos nocturnos).
 */
export function reservaFueraDeHorario(
  inicio: Date,
  fin: Date,
  horario: HorarioSemanal,
  zonaHoraria: string,
): boolean {
  const partesInicio = partesFechaLocal(inicio, zonaHoraria);
  const partesFin = partesFechaLocal(fin, zonaHoraria);
  const dia = diaHorarioLocal(partesInicio);
  const intervalo = horario[dia];

  if (!intervalo) {
    return true;
  }

  const abre = horaAMinutos(intervalo.abre);
  const cierra = horaAMinutos(intervalo.cierra);
  if (abre === null || cierra === null) {
    return true;
  }

  if (claveFechaLocal(partesInicio) !== claveFechaLocal(partesFin)) {
    return true;
  }

  const inicioMinutos = partesInicio.hora * 60 + partesInicio.minuto;
  const finMinutos = partesFin.hora * 60 + partesFin.minuto;

  return inicioMinutos < abre || finMinutos > cierra;
}
