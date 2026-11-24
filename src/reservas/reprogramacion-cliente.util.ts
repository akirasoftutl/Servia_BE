import { estadoEfectivo } from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';

const VEINTICUATRO_HORAS_MS = 24 * 60 * 60 * 1000;

const MOTIVO_CITA_PASADA =
  'La cita ya pasó; esta reserva ya no se puede cambiar.';
const MOTIVO_VENCIDA =
  'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.';

/**
 * Regla de la decisión T18 (confirmada por el PO el 22/11/2026): el cliente
 * puede reprogramar una reserva Pendiente no vencida antes de la cita (hasta el
 * inicio) o una Confirmada hasta 24 horas antes de la cita (borde incluido,
 * mismo límite de D4). Cancelada, Rechazada, Vencida, Completada o con la cita
 * ya empezada no se pueden mover.
 *
 * El estado se toma con `estadoEfectivo`: una Pendiente con `venceEn` cumplido
 * cuenta como vencida aunque la tarea programada no haya corrido (RN-58, RN-59).
 *
 * La usan a la vez el detalle (HU-C74) y el PATCH (HU-C71/HU-C72) para que la
 * app y la API no puedan discrepar.
 */
export function evaluarReprogramacionCliente(
  datos: Record<string, unknown>,
  ahora: Date,
): {
  reprogramable: boolean;
  reprogramableHasta: string | null;
  motivoNoReprogramable: string | null;
} {
  const estado = estadoEfectivo(datos, ahora);
  if (estado !== 'pendiente' && estado !== 'confirmada') {
    return {
      reprogramable: false,
      reprogramableHasta: null,
      motivoNoReprogramable:
        estado === 'rechazada_vencimiento'
          ? MOTIVO_VENCIDA
          : `Esta reserva ya no se puede cambiar porque está ${estado}.`,
    };
  }

  const inicio = fechaAUtc(datos.inicio);
  // Pendiente: hasta el inicio de la cita. Confirmada: 24 horas antes (D4).
  const limite = inicio
    ? new Date(
        estado === 'confirmada'
          ? inicio.getTime() - VEINTICUATRO_HORAS_MS
          : inicio.getTime(),
      )
    : null;
  const reprogramableHasta = limite?.toISOString() ?? null;

  if (!inicio || inicio.getTime() <= ahora.getTime()) {
    return {
      reprogramable: false,
      reprogramableHasta,
      motivoNoReprogramable: MOTIVO_CITA_PASADA,
    };
  }

  if (estado === 'confirmada' && limite && ahora.getTime() > limite.getTime()) {
    return {
      reprogramable: false,
      reprogramableHasta,
      motivoNoReprogramable:
        'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
    };
  }

  return {
    reprogramable: true,
    reprogramableHasta,
    motivoNoReprogramable: null,
  };
}
