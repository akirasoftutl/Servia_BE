/**
 * Utilidades de calendario y zona horaria para calcular la disponibilidad
 * de un servicio. Trabajan siempre con fechas locales del negocio en formato
 * AAAA-MM-DD y con instantes UTC para comparar contra Firestore.
 */

import {
  ZONA_HORARIA_PREDETERMINADA,
  normalizarZonaHoraria,
} from './horario-tiempo.util.js';

/** Cantidad de días que cubre la ventana pública de disponibilidad. */
export const DIAS_VENTANA_DISPONIBILIDAD = 30;

/** Separación entre horarios de inicio ofrecidos, en minutos. */
export const INTERVALO_DISPONIBILIDAD_MINUTOS = 30;

export const DIAS_SEMANA = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
] as const;

export type NombreDiaSemana = (typeof DIAS_SEMANA)[number];

export interface PartesFechaLocalConSegundos {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

/**
 * Valida si una cadena tiene el formato AAAA-MM-DD y corresponde a una fecha
 * real del calendario (por ejemplo, rechaza 2026-02-30).
 * A diferencia de bloqueos, rechaza entradas no textuales antes de coercionarlas.
 */
export function esFechaTextoValida(fechaStr: string): boolean {
  if (typeof fechaStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
    return false;
  }
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    dt.getUTCFullYear() === anio &&
    dt.getUTCMonth() === mes - 1 &&
    dt.getUTCDate() === dia
  );
}

/**
 * Devuelve la fecha del día siguiente en formato AAAA-MM-DD.
 * Conserva cuatro dígitos en el año, también antes del año 1000.
 */
export function diaSiguienteIso(fechaStr: string): string {
  return sumarDias(fechaStr, 1);
}

/**
 * Suma (o resta, con valores negativos) días del calendario a una fecha
 * AAAA-MM-DD.
 */
export function sumarDias(fechaStr: string, dias: number): string {
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const dt = new Date(Date.UTC(anio, mes - 1, dia + dias));
  return formatearFechaCalendario(
    dt.getUTCFullYear(),
    dt.getUTCMonth() + 1,
    dt.getUTCDate(),
  );
}

/**
 * Genera una lista consecutiva de fechas AAAA-MM-DD a partir de `desde`.
 */
export function ventanaDeFechas(desde: string, cantidad: number): string[] {
  return Array.from({ length: cantidad }, (_, indice) =>
    sumarDias(desde, indice),
  );
}

/**
 * Devuelve el nombre del día de la semana (en español) de una fecha
 * AAAA-MM-DD. No depende de la zona horaria porque el día ya es local.
 */
export function nombreDiaSemana(fechaStr: string): NombreDiaSemana {
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const diaSemana = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay();
  return DIAS_SEMANA[diaSemana];
}

/**
 * Obtiene las partes de una fecha en la zona horaria del negocio, incluidos
 * los segundos que no devuelve la utilidad de horario.
 */
export function partesFechaLocalConSegundos(
  fecha: Date,
  zonaHoraria: string,
): PartesFechaLocalConSegundos {
  const zonas = normalizarZonaHoraria(zonaHoraria);
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zonas,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(fecha);

  const obtener = (tipo: Intl.DateTimeFormatPartTypes): number =>
    Number(partes.find((parte) => parte.type === tipo)?.value ?? '0');

  return {
    anio: obtener('year'),
    mes: obtener('month'),
    dia: obtener('day'),
    hora: obtener('hour'),
    minuto: obtener('minute'),
    segundo: obtener('second'),
  };
}

/**
 * Devuelve la fecha local del negocio en formato AAAA-MM-DD.
 */
export function fechaLocalTexto(fecha: Date, zonaHoraria: string): string {
  const { anio, mes, dia } = partesFechaLocalConSegundos(fecha, zonaHoraria);
  return formatearFechaCalendario(anio, mes, dia);
}

/**
 * Convierte una fecha y hora local expresadas en una zona horaria IANA a un
 * objeto Date en UTC. `horaStr` usa el formato HH:mm.
 * Normaliza zonas inválidas y conserva offsets históricos con segundos;
 * la conversión de bloqueos no ofrece esas garantías.
 */
export function fechaLocalAUtcConZonaNormalizada(
  fechaStr: string,
  horaStr = '00:00',
  zonaHoraria: string = ZONA_HORARIA_PREDETERMINADA,
): Date {
  const zonas = normalizarZonaHoraria(zonaHoraria);
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const [hora, minuto] = horaStr.split(':').map(Number);

  // Fecha tentativa interpretada como UTC.
  const tentativa = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, 0, 0));

  // Offset de la zona horaria en ese instante concreto.
  const partes = partesFechaLocalConSegundos(tentativa, zonas);
  const comoUtc = Date.UTC(
    partes.anio,
    partes.mes - 1,
    partes.dia,
    partes.hora,
    partes.minuto,
    partes.segundo,
    0,
  );
  const offset = tentativa.getTime() - comoUtc;

  return new Date(tentativa.getTime() + offset);
}

/**
 * Convierte cualquier representación de fecha de Firestore (Timestamp, Date,
 * string, milisegundos numéricos u objeto con seconds) a Date. Devuelve null
 * si no es válida; bloqueos devuelve Date, incluso para entradas inválidas.
 */
export function fechaAUtcDateONull(valor: unknown): Date | null {
  if (valor === null || valor === undefined) {
    return null;
  }

  let fecha: Date;

  if (valor instanceof Date) {
    fecha = valor;
  } else if (
    typeof valor === 'object' &&
    typeof (valor as { toDate?: unknown }).toDate === 'function'
  ) {
    fecha = (valor as { toDate: () => Date }).toDate();
  } else if (
    typeof valor === 'object' &&
    typeof (valor as { seconds?: unknown }).seconds === 'number'
  ) {
    fecha = new Date((valor as { seconds: number }).seconds * 1000);
  } else if (typeof valor === 'string' || typeof valor === 'number') {
    fecha = new Date(valor);
  } else {
    return null;
  }

  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

/**
 * Convierte minutos desde la medianoche a una hora HH:mm.
 */
export function minutosAHora(minutos: number): string {
  const horas = Math.floor(minutos / 60);
  const restantes = minutos % 60;
  return `${String(horas).padStart(2, '0')}:${String(restantes).padStart(2, '0')}`;
}

function formatearFechaCalendario(
  anio: number,
  mes: number,
  dia: number,
): string {
  return `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}
