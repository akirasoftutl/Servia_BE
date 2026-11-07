import { describe, expect, it } from 'vitest';
import {
  calcularSegundosRestantes,
  estadoEfectivo,
  ROL_PENDIENTE,
  ROL_VENCIDA,
  servicioDe,
} from './estado-efectivo.util.js';

describe('estado-efectivo.util', () => {
  const ahora = new Date('2026-11-02T12:00:00.000Z');

  describe('estadoEfectivo', () => {
    it('mantiene pendiente si venceEn es posterior a ahora', () => {
      const datos = {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T13:00:00.000Z'),
      };
      expect(estadoEfectivo(datos, ahora)).toBe(ROL_PENDIENTE);
    });

    it('devuelve rechazada_vencimiento si venceEn ya pas├│ o es igual a ahora', () => {
      const vencida = {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T11:59:59.000Z'),
      };
      expect(estadoEfectivo(vencida, ahora)).toBe(ROL_VENCIDA);

      const exacta = {
        estado: 'pendiente',
        venceEn: ahora,
      };
      expect(estadoEfectivo(exacta, ahora)).toBe(ROL_VENCIDA);
    });

    it('conserva otros estados como confirmada, completada, etc.', () => {
      expect(estadoEfectivo({ estado: 'confirmada' }, ahora)).toBe(
        'confirmada',
      );
      expect(estadoEfectivo({ estado: 'cancelada' }, ahora)).toBe('cancelada');
      expect(estadoEfectivo({ estado: 'completada' }, ahora)).toBe(
        'completada',
      );
    });

    it('devuelve pendiente si el estado es desconocido o nulo', () => {
      expect(estadoEfectivo({}, ahora)).toBe(ROL_PENDIENTE);
      expect(estadoEfectivo(null, ahora)).toBe(ROL_PENDIENTE);
    });
  });

  describe('calcularSegundosRestantes', () => {
    it('calcula segundos restantes si est├í pendiente y venceEn en el futuro', () => {
      const venceEn = new Date('2026-11-02T12:01:30.000Z'); // 90 segundos despu├®s
      const datos = { estado: 'pendiente', venceEn };
      expect(calcularSegundosRestantes(datos, ROL_PENDIENTE, ahora)).toBe(90);
    });

    it('devuelve 0 si la reserva era pendiente pero ya venci├│', () => {
      const datos = {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T11:00:00.000Z'),
      };
      expect(calcularSegundosRestantes(datos, ROL_VENCIDA, ahora)).toBe(0);
    });

    it('devuelve null para estados que no son pendientes ni vencidas desde pendiente', () => {
      expect(
        calcularSegundosRestantes(
          { estado: 'confirmada' },
          'confirmada',
          ahora,
        ),
      ).toBeNull();
      expect(
        calcularSegundosRestantes({ estado: 'rechazada' }, 'rechazada', ahora),
      ).toBeNull();
    });
  });

  describe('servicioDe', () => {
    it('extrae los datos de servicio completos', () => {
      const raw = {
        id: 'srv-1',
        nombre: 'Corte cl├ísico',
        precio: 150,
        duracionMin: 45,
      };
      expect(servicioDe(raw)).toEqual({
        id: 'srv-1',
        nombre: 'Corte cl├ísico',
        precio: 150,
        duracionMin: 45,
      });
    });

    it('rellena campos por defecto si faltan o son inv├ílidos', () => {
      expect(servicioDe(null)).toEqual({
        id: '',
        nombre: '',
        precio: null,
        duracionMin: null,
      });
    });
  });
});
