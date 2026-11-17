import {
  ESTADOS_RESERVA,
  type EstadoReserva,
} from './dto/listar-reservas-negocio.dto.js';
import type { ServicioReservaDto } from './dto/respuesta-reserva-negocio.dto.js';
import { fechaAUtc } from './fechas-reserva.util.js';

export const ROL_PENDIENTE: EstadoReserva = 'pendiente';
export const ROL_VENCIDA: EstadoReserva = 'rechazada_vencimiento';

/**
 * Determina el estado efectivo de una reserva en un momento dado.
 * Si la reserva está 'pendiente' pero su 'venceEn' ya expiró (<= ahora),
 * se considera efectivamente 'rechazada_vencimiento'.
 */
export function estadoEfectivo(datos: unknown, ahora: Date): EstadoReserva {
  const reserva =
    typeof datos === 'object' && datos !== null
      ? (datos as Record<string, unknown>)
      : {};
  const estado = reserva.estado;

  if (estado === ROL_PENDIENTE) {
    const venceEn = fechaAUtc(reserva.venceEn);
    if (venceEn && venceEn.getTime() <= ahora.getTime()) {
      return ROL_VENCIDA;
    }
    return ROL_PENDIENTE;
  }

  return ESTADOS_RESERVA.includes(estado as EstadoReserva)
    ? (estado as EstadoReserva)
    : ROL_PENDIENTE;
}

/**
 * Calcula los segundos restantes antes de que expire una reserva.
 * - Si es 'pendiente' y tiene venceEn en el futuro: segundos restantes (> 0).
 * - Si era 'pendiente' pero ya venció: 0.
 * - En cualquier otro caso: null.
 */
export function calcularSegundosRestantes(
  datos: unknown,
  estado: EstadoReserva,
  ahora: Date,
): number | null {
  const reserva =
    typeof datos === 'object' && datos !== null
      ? (datos as Record<string, unknown>)
      : {};
  const estadoAlmacenado =
    typeof reserva.estado === 'string' ? reserva.estado : '';
  const venceEn = fechaAUtc(reserva.venceEn);

  if (estado === ROL_PENDIENTE && venceEn) {
    return Math.max(0, Math.ceil((venceEn.getTime() - ahora.getTime()) / 1000));
  }

  if (estado === ROL_VENCIDA && estadoAlmacenado === ROL_PENDIENTE) {
    return 0;
  }

  return null;
}

/**
 * Extrae y normaliza los campos de un snapshot de servicio guardado en la reserva.
 */
export function servicioDe(valor: unknown): ServicioReservaDto {
  const servicio =
    typeof valor === 'object' && valor !== null
      ? (valor as Record<string, unknown>)
      : {};
  return {
    id: typeof servicio.id === 'string' ? servicio.id : '',
    nombre: typeof servicio.nombre === 'string' ? servicio.nombre : '',
    precio: typeof servicio.precio === 'number' ? servicio.precio : null,
    duracionMin:
      typeof servicio.duracionMin === 'number' ? servicio.duracionMin : null,
  };
}
