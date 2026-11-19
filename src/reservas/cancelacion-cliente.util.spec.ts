import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { evaluarCancelacionCliente } from './cancelacion-cliente.util.js';

// 20:30 y 23:59 de México: el día UTC ya es el siguiente.
const RELOJES = ['2026-11-20T02:30:00.000Z', '2026-11-20T05:59:00.000Z'];
describe('evaluarCancelacionCliente (D4)', () => {
  it.each(RELOJES)('C2: 24 h exactas y ±1 ms, reloj %s', (iso) => {
    const ahora = new Date(iso);
    for (const desfase of [-1, 0, 1]) {
      const inicio = new Date(ahora.getTime() + 86400000 + desfase);
      expect(
        evaluarCancelacionCliente(
          { estado: 'confirmada', inicio: Timestamp.fromDate(inicio) },
          ahora,
        ),
      ).toEqual({
        cancelable: desfase >= 0,
        cancelableHasta: new Date(inicio.getTime() - 86400000).toISOString(),
        mensaje:
          desfase < 0
            ? 'Solo puedes cancelar una reserva confirmada hasta 24 horas antes de la cita.'
            : null,
      });
    }
  });
  it.each(['pendiente', 'confirmada'])(
    'C2: cita pasada gana sobre límite (%s)',
    (estado) => {
      const ahora = new Date(RELOJES[0]);
      for (const desfase of [-1, 0]) {
        expect(
          evaluarCancelacionCliente(
            { estado, inicio: new Date(ahora.getTime() + desfase) },
            ahora,
          ),
        ).toMatchObject({
          cancelable: false,
          mensaje: 'La cita ya pasó; esta reserva ya no se puede cancelar.',
        });
      }
    },
  );
  it('C1: Pendiente solo antes de inicio', () => {
    const ahora = new Date(RELOJES[0]);
    const inicio = new Date(ahora.getTime() + 1);
    expect(
      evaluarCancelacionCliente({ estado: 'pendiente', inicio }, ahora),
    ).toEqual({
      cancelable: true,
      cancelableHasta: inicio.toISOString(),
      mensaje: null,
    });
  });
  it.each(['cancelada', 'rechazada', 'rechazada_vencimiento', 'completada'])(
    'C4: estado terminal %s',
    (estado) => {
      expect(
        evaluarCancelacionCliente({ estado }, new Date(RELOJES[0])),
      ).toEqual({
        cancelable: false,
        cancelableHasta: null,
        mensaje: `Esta reserva ya no se puede cancelar porque está ${estado}.`,
      });
    },
  );
  it.each([-1, 0])('C4: Pendiente vencida efectiva (%s ms)', (desfase) => {
    const ahora = new Date(RELOJES[0]);
    expect(
      evaluarCancelacionCliente(
        {
          estado: 'pendiente',
          inicio: new Date(ahora.getTime() + 3600000),
          venceEn: new Date(ahora.getTime() + desfase),
        },
        ahora,
      ),
    ).toEqual({
      cancelable: false,
      cancelableHasta: null,
      mensaje:
        'Esta reserva ya no se puede cancelar porque está rechazada_vencimiento.',
    });
  });
});
