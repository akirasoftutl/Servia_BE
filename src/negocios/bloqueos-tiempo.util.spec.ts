import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  calcularPeriodoBloqueoUtc,
  diaSiguiente,
  esFechaValida,
  fechaAUtcDate,
  fechaLocalAUtc,
} from './bloqueos-tiempo.util.js';

describe('bloqueos-tiempo.util', () => {
  describe('esFechaValida', () => {
    it('valida fechas correctas en formato AAAA-MM-DD', () => {
      expect(esFechaValida('2026-11-02')).toBe(true);
      expect(esFechaValida('2024-02-29')).toBe(true); // bisiesto
      expect(esFechaValida('2026-12-31')).toBe(true);
    });

    it('rechaza fechas con formato inválido o días inexistentes', () => {
      expect(esFechaValida('02-11-2026')).toBe(false);
      expect(esFechaValida('2026/11/02')).toBe(false);
      expect(esFechaValida('2026-02-29')).toBe(false); // 2026 no es bisiesto
      expect(esFechaValida('2026-04-31')).toBe(false); // abril tiene 30
      expect(esFechaValida('texto-invalido')).toBe(false);
    });
  });

  describe('diaSiguiente', () => {
    it('avanza un día correctamente dentro del mes', () => {
      expect(diaSiguiente('2026-11-02')).toBe('2026-11-03');
    });

    it('avanza correctamente a cambio de mes y de año', () => {
      expect(diaSiguiente('2026-11-30')).toBe('2026-12-01');
      expect(diaSiguiente('2026-12-31')).toBe('2027-01-01');
      expect(diaSiguiente('2024-02-28')).toBe('2024-02-29');
      expect(diaSiguiente('2026-02-28')).toBe('2026-03-01');
    });
  });

  describe('fechaLocalAUtc', () => {
    it('convierte la hora local de America/Mexico_City a UTC (+6 horas)', () => {
      const utcDate = fechaLocalAUtc(
        '2026-11-02',
        '00:00',
        'America/Mexico_City',
      );
      expect(utcDate.toISOString()).toBe('2026-11-02T06:00:00.000Z');

      const horaDate = fechaLocalAUtc(
        '2026-11-02',
        '14:00',
        'America/Mexico_City',
      );
      expect(horaDate.toISOString()).toBe('2026-11-02T20:00:00.000Z');
    });
  });

  describe('fechaAUtcDate', () => {
    it('convierte Date, objeto Timestamp o string a Date en UTC', () => {
      const d = new Date('2026-11-02T06:00:00.000Z');
      expect(fechaAUtcDate(d).toISOString()).toBe('2026-11-02T06:00:00.000Z');

      const mockTimestamp = {
        toDate: () => d,
      };
      expect(fechaAUtcDate(mockTimestamp).toISOString()).toBe(
        '2026-11-02T06:00:00.000Z',
      );

      const mockSeconds = {
        seconds: Math.floor(d.getTime() / 1000),
      };
      expect(fechaAUtcDate(mockSeconds).toISOString()).toBe(
        '2026-11-02T06:00:00.000Z',
      );
    });
  });

  describe('calcularPeriodoBloqueoUtc (MVP-11)', () => {
    // Fijamos fecha actual de referencia en 2026-11-01T00:00:00.000Z
    const fechaReferencia = new Date('2026-11-01T00:00:00.000Z');

    it('Forma 1 (Fecha completa): bloquea de 00:00 a 00:00 del día siguiente', () => {
      const resultado = calcularPeriodoBloqueoUtc(
        { fechaInicio: '2026-11-02' },
        'America/Mexico_City',
        fechaReferencia,
      );

      expect(resultado.inicioUtc.toISOString()).toBe(
        '2026-11-02T06:00:00.000Z',
      );
      expect(resultado.finUtc.toISOString()).toBe('2026-11-03T06:00:00.000Z');
      expect(resultado.motivo).toBeNull();
    });

    it('Forma 2 (Rango de fechas): de 00:00 de fechaInicio a 00:00 del día después de fechaFin con motivo', () => {
      const resultado = calcularPeriodoBloqueoUtc(
        {
          fechaInicio: '2026-11-02',
          fechaFin: '2026-11-04',
          motivo: '  Vacaciones  ',
        },
        'America/Mexico_City',
        fechaReferencia,
      );

      expect(resultado.inicioUtc.toISOString()).toBe(
        '2026-11-02T06:00:00.000Z',
      );
      expect(resultado.finUtc.toISOString()).toBe('2026-11-05T06:00:00.000Z');
      expect(resultado.motivo).toBe('Vacaciones');
    });

    it('Forma 3 (Horas dentro de una fecha): de horaInicio a horaFin de ese día', () => {
      const resultado = calcularPeriodoBloqueoUtc(
        {
          fechaInicio: '2026-11-02',
          horaInicio: '14:00',
          horaFin: '15:00',
        },
        'America/Mexico_City',
        fechaReferencia,
      );

      expect(resultado.inicioUtc.toISOString()).toBe(
        '2026-11-02T20:00:00.000Z',
      );
      expect(resultado.finUtc.toISOString()).toBe('2026-11-02T21:00:00.000Z');
    });

    it('lanza 400 si fechaInicio es inválida', () => {
      expect(() =>
        calcularPeriodoBloqueoUtc(
          { fechaInicio: '2026-02-30' },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);
    });

    it('lanza 400 si fechaFin es anterior a fechaInicio', () => {
      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-05',
            fechaFin: '2026-11-02',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);
    });

    it('lanza 400 si solo viene una de las horas', () => {
      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-02',
            horaInicio: '14:00',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-02',
            horaFin: '15:00',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);
    });

    it('lanza 400 si las horas se envían con rango de fechas distintas', () => {
      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-02',
            fechaFin: '2026-11-04',
            horaInicio: '14:00',
            horaFin: '15:00',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);
    });

    it('lanza 400 si horaFin no es posterior a horaInicio', () => {
      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-02',
            horaInicio: '15:00',
            horaFin: '14:00',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        calcularPeriodoBloqueoUtc(
          {
            fechaInicio: '2026-11-02',
            horaInicio: '14:00',
            horaFin: '14:00',
          },
          'America/Mexico_City',
          fechaReferencia,
        ),
      ).toThrow(BadRequestException);
    });

    it('lanza 400 si el período termina en el pasado', () => {
      const ahora = new Date('2026-11-05T00:00:00.000Z');
      expect(() =>
        calcularPeriodoBloqueoUtc(
          { fechaInicio: '2026-11-02' },
          'America/Mexico_City',
          ahora,
        ),
      ).toThrow(BadRequestException);
    });
  });
});
