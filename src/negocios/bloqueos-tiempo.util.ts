import { BadRequestException } from '@nestjs/common';
import type { CrearBloqueoDto } from './dto/crear-bloqueo.dto.js';

/**
 * Valida si una cadena tiene el formato AAAA-MM-DD y corresponde a una fecha real del calendario.
 */
export function esFechaValida(fechaStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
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
 */
export function diaSiguiente(fechaStr: string): string {
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const dt = new Date(Date.UTC(anio, mes - 1, dia + 1));
  const anioStr = String(dt.getUTCFullYear());
  const mesStr = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const diaStr = String(dt.getUTCDate()).padStart(2, '0');
  return `${anioStr}-${mesStr}-${diaStr}`;
}

/**
 * Convierte una fecha y hora local expresada en una zona horaria IANA a un objeto Date en UTC.
 */
export function fechaLocalAUtc(
  fechaStr: string,
  horaStr = '00:00',
  zonaHoraria = 'America/Mexico_City',
): Date {
  const [anio, mes, dia] = fechaStr.split('-').map(Number);
  const [hora, minuto] = horaStr.split(':').map(Number);

  // Fecha tentativa interpretada como UTC
  const tentativa = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, 0, 0));

  // Formateador con la zona horaria del negocio
  const formateador = new Intl.DateTimeFormat('en-US', {
    timeZone: zonaHoraria,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  });

  const partes = formateador.formatToParts(tentativa);
  const obtenerParte = (tipo: string): number =>
    parseInt(partes.find((p) => p.type === tipo)?.value ?? '0', 10);

  const tzAnio = obtenerParte('year');
  const tzMes = obtenerParte('month');
  const tzDia = obtenerParte('day');
  let tzHora = obtenerParte('hour');
  if (tzHora === 24) {
    tzHora = 0;
  }
  const tzMinuto = obtenerParte('minute');

  const tzComoUtc = Date.UTC(tzAnio, tzMes - 1, tzDia, tzHora, tzMinuto, 0, 0);
  const offset = tentativa.getTime() - tzComoUtc;

  return new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, 0, 0) + offset);
}

/**
 * Convierte cualquier representación de fecha de Firestore (Timestamp, Date, string o seconds) a Date en UTC.
 */
export function fechaAUtcDate(val: any): Date {
  if (!val) {
    return new Date();
  }
  if (val instanceof Date) {
    return val;
  }
  if (typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000);
  }
  if (typeof val === 'string') {
    return new Date(val);
  }
  return new Date(val);
}

export interface PeriodoBloqueoCalculado {
  inicioUtc: Date;
  finUtc: Date;
  motivo: string | null;
}

/**
 * Valida los parámetros del DTO y calcula el período UTC para las tres formas de bloqueo:
 * 1. Fecha completa: solo fechaInicio -> de 00:00 de ese día a 00:00 del siguiente.
 * 2. Rango de fechas: fechaInicio y fechaFin -> de 00:00 de fechaInicio a 00:00 del día después de fechaFin.
 * 3. Horas dentro de una fecha: fechaInicio, horaInicio y horaFin -> de horaInicio a horaFin de ese día.
 *
 * Aplica las validaciones (400):
 * - fechaFin no anterior a fechaInicio.
 * - las horas van juntas, solo con una fecha y con horaFin posterior a horaInicio.
 * - el período no puede terminar en el pasado.
 */
export function calcularPeriodoBloqueoUtc(
  dto: CrearBloqueoDto,
  zonaHoraria = 'America/Mexico_City',
  fechaReferencia?: Date,
): PeriodoBloqueoCalculado {
  const fechaInicio = dto.fechaInicio?.trim();
  if (!fechaInicio || !esFechaValida(fechaInicio)) {
    throw new BadRequestException(
      'La fecha de inicio es inválida o no existe en el calendario (formato AAAA-MM-DD).',
    );
  }

  const fechaFin = dto.fechaFin?.trim();
  if (fechaFin && !esFechaValida(fechaFin)) {
    throw new BadRequestException(
      'La fecha de fin es inválida o no existe en el calendario (formato AAAA-MM-DD).',
    );
  }

  if (fechaFin && fechaFin < fechaInicio) {
    throw new BadRequestException(
      'La fecha de fin no puede ser anterior a la fecha de inicio.',
    );
  }

  const tieneHoraInicio = Boolean(dto.horaInicio && dto.horaInicio.trim().length > 0);
  const tieneHoraFin = Boolean(dto.horaFin && dto.horaFin.trim().length > 0);

  // Las horas van juntas
  if ((tieneHoraInicio && !tieneHoraFin) || (!tieneHoraInicio && tieneHoraFin)) {
    throw new BadRequestException(
      'Las horas de inicio y fin deben enviarse juntas.',
    );
  }

  let inicioUtc: Date;
  let finUtc: Date;

  if (tieneHoraInicio && tieneHoraFin) {
    const horaInicio = dto.horaInicio!.trim();
    const horaFin = dto.horaFin!.trim();

    // Solo con una fecha: no se permite rango de fechas con horas
    if (fechaFin && fechaFin !== fechaInicio) {
      throw new BadRequestException(
        'El bloqueo por horas solo puede aplicarse a una sola fecha.',
      );
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horaInicio)) {
      throw new BadRequestException(
        'La hora de inicio debe tener el formato HH:mm (entre 00:00 y 23:59).',
      );
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horaFin)) {
      throw new BadRequestException(
        'La hora de fin debe tener el formato HH:mm (entre 00:00 y 23:59).',
      );
    }

    // horaFin posterior a horaInicio
    if (horaFin <= horaInicio) {
      throw new BadRequestException(
        'La hora de fin debe ser posterior a la hora de inicio.',
      );
    }

    // Forma 3: Horas dentro de una fecha
    inicioUtc = fechaLocalAUtc(fechaInicio, horaInicio, zonaHoraria);
    finUtc = fechaLocalAUtc(fechaInicio, horaFin, zonaHoraria);
  } else if (fechaFin) {
    // Forma 2: Rango de fechas (de 00:00 de fechaInicio a 00:00 del día después de fechaFin)
    inicioUtc = fechaLocalAUtc(fechaInicio, '00:00', zonaHoraria);
    const diaDespues = diaSiguiente(fechaFin);
    finUtc = fechaLocalAUtc(diaDespues, '00:00', zonaHoraria);
  } else {
    // Forma 1: Fecha completa (de 00:00 de ese día a 00:00 del siguiente)
    inicioUtc = fechaLocalAUtc(fechaInicio, '00:00', zonaHoraria);
    const diaDespues = diaSiguiente(fechaInicio);
    finUtc = fechaLocalAUtc(diaDespues, '00:00', zonaHoraria);
  }

  // Validación: El período no puede terminar en el pasado
  const ahora = fechaReferencia ?? new Date();
  if (finUtc.getTime() <= ahora.getTime()) {
    throw new BadRequestException(
      'El período de bloqueo no puede terminar en el pasado.',
    );
  }

  const motivoLimpio = dto.motivo?.trim();

  return {
    inicioUtc,
    finUtc,
    motivo: motivoLimpio && motivoLimpio.length > 0 ? motivoLimpio : null,
  };
}
