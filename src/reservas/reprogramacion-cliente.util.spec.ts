import { describe, expect, it } from 'vitest';
import { evaluarReprogramacionCliente } from './reprogramacion-cliente.util.js';

const AHORA = new Date('2026-11-09T15:00:00.000Z');
const HORA = 3600000;
const VENCIDA =
  'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.';
const PASO = 'La cita ya pasó; esta reserva ya no se puede cambiar.';

function evaluar(datos: Record<string, unknown>) {
  return evaluarReprogramacionCliente(datos, AHORA);
}

describe('evaluarReprogramacionCliente (decisión T18)', () => {
  describe('Pendiente', () => {
    it('es reprogramable mientras no venza y la cita no haya empezado; hasta = inicio', () => {
      const inicio = new Date(AHORA.getTime() + 2 * HORA);
      expect(
        evaluar({
          estado: 'pendiente',
          inicio,
          venceEn: new Date(AHORA.getTime() + 1),
        }),
      ).toEqual({
        reprogramable: true,
        reprogramableHasta: inicio.toISOString(),
        motivoNoReprogramable: null,
      });
    });

    it('no exige las 24 horas de la Confirmada', () => {
      const inicio = new Date(AHORA.getTime() + 30 * 60 * 1000);
      expect(
        evaluar({
          estado: 'pendiente',
          inicio,
          venceEn: inicio,
        }),
      ).toMatchObject({ reprogramable: true });
    });

    it('vencida (venceEn <= ahora) no es reprogramable aunque siga guardada como pendiente', () => {
      expect(
        evaluar({
          estado: 'pendiente',
          inicio: new Date(AHORA.getTime() + 48 * HORA),
          venceEn: AHORA,
        }),
      ).toEqual({
        reprogramable: false,
        reprogramableHasta: null,
        motivoNoReprogramable: VENCIDA,
      });
    });

    it.each([
      ['en el pasado', -HORA],
      ['justo ahora', 0],
    ])('con la cita %s no es reprogramable', (_caso, desfase) => {
      const inicio = new Date(AHORA.getTime() + desfase);
      expect(
        evaluar({
          estado: 'pendiente',
          inicio,
          venceEn: new Date(AHORA.getTime() + HORA),
        }),
      ).toMatchObject({
        reprogramable: false,
        reprogramableHasta: inicio.toISOString(),
        motivoNoReprogramable: PASO,
      });
    });
  });

  describe('Confirmada', () => {
    it('es reprogramable con más de 24 horas; hasta = inicio - 24 h', () => {
      const inicio = new Date(AHORA.getTime() + 48 * HORA);
      expect(evaluar({ estado: 'confirmada', inicio })).toEqual({
        reprogramable: true,
        reprogramableHasta: new Date(
          inicio.getTime() - 24 * HORA,
        ).toISOString(),
        motivoNoReprogramable: null,
      });
    });

    it('incluye el borde de 24 horas exactas', () => {
      expect(
        evaluar({
          estado: 'confirmada',
          inicio: new Date(AHORA.getTime() + 24 * HORA),
        }),
      ).toMatchObject({ reprogramable: true });
    });

    it('con 24 horas menos 1 ms ya no es reprogramable', () => {
      expect(
        evaluar({
          estado: 'confirmada',
          inicio: new Date(AHORA.getTime() + 24 * HORA - 1),
        }),
      ).toMatchObject({
        reprogramable: false,
        motivoNoReprogramable:
          'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
      });
    });

    it('con la cita pasada no es reprogramable', () => {
      expect(
        evaluar({
          estado: 'confirmada',
          inicio: new Date(AHORA.getTime() - HORA),
        }),
      ).toMatchObject({ reprogramable: false, motivoNoReprogramable: PASO });
    });
  });

  it.each([
    ['cancelada', 'Esta reserva ya no se puede cambiar porque está cancelada.'],
    ['rechazada', 'Esta reserva ya no se puede cambiar porque está rechazada.'],
    [
      'completada',
      'Esta reserva ya no se puede cambiar porque está completada.',
    ],
    ['rechazada_vencimiento', VENCIDA],
  ])('%s no es reprogramable', (estado, motivo) => {
    expect(
      evaluar({
        estado,
        inicio: new Date(AHORA.getTime() + 72 * HORA),
      }),
    ).toEqual({
      reprogramable: false,
      reprogramableHasta: null,
      motivoNoReprogramable: motivo,
    });
  });
});
