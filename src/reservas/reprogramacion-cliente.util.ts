import { estadoEfectivo } from './estado-efectivo.util.js';
import { fechaAUtc } from './fechas-reserva.util.js';

const VEINTICUATRO_HORAS_MS = 24 * 60 * 60 * 1000;

/**
 * Regla propuesta en la decisión T18 (22/11/2026), pendiente de confirmación
 * con el PO: solo una reserva Confirmada se puede reprogramar, y solo hasta
 * 24 horas antes de la cita (borde incluido). Ni Pendiente, ni estados
 * terminales, ni citas empezadas se pueden mover.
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
  if (estado !== 'confirmada') {
    return {
      reprogramable: false,
      reprogramableHasta: null,
      motivoNoReprogramable: `Esta reserva ya no se puede cambiar porque está ${estado}.`,
    };
  }

  const inicio = fechaAUtc(datos.inicio);
  const limite = inicio
    ? new Date(inicio.getTime() - VEINTICUATRO_HORAS_MS)
    : null;
  const reprogramableHasta = limite?.toISOString() ?? null;

  if (!inicio || inicio.getTime() <= ahora.getTime()) {
    return {
      reprogramable: false,
      reprogramableHasta,
      motivoNoReprogramable:
        'La cita ya pasó; esta reserva ya no se puede cambiar.',
    };
  }

  if (limite && ahora.getTime() > limite.getTime()) {
    return {
      reprogramable: false,
      reprogramableHasta,
      motivoNoReprogramable:
        'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
    };
  }

  return { reprogramable: true, reprogramableHasta, motivoNoReprogramable: null };
}
