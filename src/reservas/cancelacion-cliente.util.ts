import { estadoEfectivo } from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';

const VEINTICUATRO_HORAS_MS = 24 * 60 * 60 * 1000;

/** RN-49/RN-50, D4: una sola regla para cancelar y mostrar el detalle. */
export function evaluarCancelacionCliente(
  datos: Record<string, unknown>,
  ahora: Date,
): {
  cancelable: boolean;
  cancelableHasta: string | null;
  mensaje: string | null;
} {
  const estado = estadoEfectivo(datos, ahora);
  if (estado !== 'pendiente' && estado !== 'confirmada') {
    return {
      cancelable: false,
      cancelableHasta: null,
      mensaje: `Esta reserva ya no se puede cancelar porque está ${estado}.`,
    };
  }
  const inicio = fechaAUtc(datos.inicio);
  const limite = inicio
    ? new Date(
        inicio.getTime() -
          (estado === 'confirmada' ? VEINTICUATRO_HORAS_MS : 0),
      )
    : null;
  const cancelableHasta = limite?.toISOString() ?? null;
  if (!inicio || inicio.getTime() <= ahora.getTime()) {
    return {
      cancelable: false,
      cancelableHasta,
      mensaje: 'La cita ya pasó; esta reserva ya no se puede cancelar.',
    };
  }
  if (estado === 'confirmada' && limite && ahora.getTime() > limite.getTime()) {
    return {
      cancelable: false,
      cancelableHasta,
      mensaje:
        'Solo puedes cancelar una reserva confirmada hasta 24 horas antes de la cita.',
    };
  }
  return { cancelable: true, cancelableHasta, mensaje: null };
}
