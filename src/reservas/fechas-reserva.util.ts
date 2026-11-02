/**
 * Utilidades de fechas para los filtros de reservas del negocio.
 * Las fechas de filtro viajan como AAAA-MM-DD y representan días locales del
 * negocio; las consultas a Firestore usan instantes UTC.
 */

export const ZONA_HORARIA_PREDETERMINADA = 'America/Mexico_City';

interface PartesFecha {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

/**
 * Comprueba que el texto tenga el formato AAAA-MM-DD y sea una fecha real del
 * calendario (por ejemplo, rechaza 2026-02-30).
 */
export function esFechaCalendario(texto: string): boolean {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    return false;
  }
  const [anio, mes, dia] = texto.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    fecha.getUTCFullYear() === anio &&
    fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia
  );
}

/** Suma días del calendario a una fecha AAAA-MM-DD. */
export function sumarDias(texto: string, dias: number): string {
  const [anio, mes, dia] = texto.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia + dias));
  return [
    fecha.getUTCFullYear(),
    String(fecha.getUTCMonth() + 1).padStart(2, '0'),
    String(fecha.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/**
 * Normaliza una zona horaria IANA. Si viene vacía o no es válida usa la zona
 * predeterminada para no romper la consulta.
 */
export function normalizarZonaHoraria(zonaHoraria?: unknown): string {
  if (typeof zonaHoraria !== 'string' || zonaHoraria.trim() === '') {
    return ZONA_HORARIA_PREDETERMINADA;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zonaHoraria }).format(
      new Date(),
    );
    return zonaHoraria;
  } catch {
    return ZONA_HORARIA_PREDETERMINADA;
  }
}

function partesEnZona(fecha: Date, zonaHoraria: string): PartesFecha {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: normalizarZonaHoraria(zonaHoraria),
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
 * Convierte las 00:00 de una fecha local del negocio al instante UTC que le
 * corresponde.
 */
export function inicioDiaUtc(
  fechaTexto: string,
  zonaHoraria: string = ZONA_HORARIA_PREDETERMINADA,
): Date {
  const [anio, mes, dia] = fechaTexto.split('-').map(Number);
  const tentativa = new Date(Date.UTC(anio, mes - 1, dia, 0, 0, 0, 0));
  const partes = partesEnZona(tentativa, zonaHoraria);
  const comoUtc = Date.UTC(
    partes.anio,
    partes.mes - 1,
    partes.dia,
    partes.hora,
    partes.minuto,
    partes.segundo,
  );
  const offset = tentativa.getTime() - comoUtc;
  return new Date(tentativa.getTime() + offset);
}

/**
 * Convierte un valor de Firestore (Timestamp, Date, string o número) a Date.
 * Devuelve null cuando el valor no representa una fecha válida.
 */
export function fechaAUtc(valor: unknown): Date | null {
  if (valor === null || valor === undefined) {
    return null;
  }

  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor;
  }

  if (typeof valor === 'object') {
    const conToDate = valor as { toDate?: unknown; seconds?: unknown };
    if (typeof conToDate.toDate === 'function') {
      const fecha = conToDate.toDate();
      return fecha instanceof Date && !Number.isNaN(fecha.getTime())
        ? fecha
        : null;
    }
    if (typeof conToDate.seconds === 'number') {
      return new Date(conToDate.seconds * 1000);
    }
    return null;
  }

  if (typeof valor === 'string' || typeof valor === 'number') {
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }

  return null;
}
