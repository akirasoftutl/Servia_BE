import { describe, expect, it } from 'vitest';
import {
  ZONA_HORARIA_PREDETERMINADA,
  diaSiguiente,
  esFechaValida,
  fechaAUtcDate,
  fechaLocalAUtc,
  fechaLocalTexto,
  horaAMinutos,
  minutosAHora,
  nombreDiaSemana,
  normalizarZonaHoraria,
  partesFechaLocal,
  sumarDias,
  ventanaDeFechas,
} from './disponibilidad-tiempo.util.js';

describe('disponibilidad-tiempo.util', () => {
  describe('esFechaValida', () => {
    it.each([
      ['2026-11-02', true],
      ['2028-02-29', true],
      ['2026-02-29', false],
      ['2026-13-01', false],
      ['2026-00-10', false],
      ['02-11-2026', false],
      ['2026-1-2', false],
      ['', false],
      ['ayer', false],
    ])('%s es válida: %s', (fecha, esperado) => {
      expect(esFechaValida(fecha)).toBe(esperado);
    });
  });

  describe('aritmética de fechas', () => {
    it('avanza y retrocede entre meses y años sin depender de la zona horaria', () => {
      expect(diaSiguiente('2026-11-02')).toBe('2026-11-03');
      expect(diaSiguiente('2026-12-31')).toBe('2027-01-01');
      expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
      expect(sumarDias('2028-03-01', -1)).toBe('2028-02-29');
    });

    it('genera la ventana consecutiva de 30 días', () => {
      const ventana = ventanaDeFechas('2026-11-02', 30);
      expect(ventana).toHaveLength(30);
      expect(ventana[0]).toBe('2026-11-02');
      expect(ventana[29]).toBe('2026-12-01');
    });

    it('obtiene el día de la semana sin desplazarlo por zona horaria', () => {
      expect(nombreDiaSemana('2026-11-02')).toBe('lunes');
      expect(nombreDiaSemana('2026-11-08')).toBe('domingo');
    });
  });

  describe('zona horaria', () => {
    it('convierte un instante UTC a las partes locales del negocio', () => {
      expect(
        partesFechaLocal(
          new Date('2026-11-02T12:00:00.000Z'),
          'America/Mexico_City',
        ),
      ).toEqual({
        anio: 2026,
        mes: 11,
        dia: 2,
        hora: 6,
        minuto: 0,
        segundo: 0,
      });
      expect(
        fechaLocalTexto(
          new Date('2026-11-02T20:00:00.000Z'),
          'Asia/Tokyo',
        ),
      ).toBe('2026-11-03');
    });

    it('convierte una hora local del negocio a UTC', () => {
      expect(
        fechaLocalAUtc(
          '2026-11-02',
          '09:00',
          'America/Mexico_City',
        ).toISOString(),
      ).toBe('2026-11-02T15:00:00.000Z');
      expect(
        fechaLocalAUtc('2026-11-03', '00:00', 'Asia/Tokyo').toISOString(),
      ).toBe('2026-11-02T15:00:00.000Z');
    });

    it('usa la zona predeterminada si la zona del negocio no es válida', () => {
      expect(normalizarZonaHoraria('Zona/Inexistente')).toBe(
        ZONA_HORARIA_PREDETERMINADA,
      );
      expect(normalizarZonaHoraria('')).toBe(ZONA_HORARIA_PREDETERMINADA);
      expect(normalizarZonaHoraria(undefined)).toBe(
        ZONA_HORARIA_PREDETERMINADA,
      );
      expect(normalizarZonaHoraria('Asia/Tokyo')).toBe('Asia/Tokyo');
    });
  });

  describe('horas', () => {
    it.each([
      ['00:00', 0],
      ['09:30', 570],
      ['18:00', 1080],
      ['23:59', 1439],
      ['24:00', null],
      ['9:00', null],
      ['09:60', null],
      ['', null],
      [undefined, null],
    ])('convierte %s a minutos: %s', (hora, esperado) => {
      expect(horaAMinutos(hora)).toBe(esperado);
    });

    it('convierte minutos a HH:mm', () => {
      expect(minutosAHora(0)).toBe('00:00');
      expect(minutosAHora(570)).toBe('09:30');
      expect(minutosAHora(1080)).toBe('18:00');
    });
  });

  describe('fechaAUtcDate', () => {
    it('acepta Date, Timestamp, segundos y cadenas', () => {
      const fecha = new Date('2026-11-02T15:00:00.000Z');
      expect(fechaAUtcDate(fecha)).toBe(fecha);
      expect(fechaAUtcDate({ toDate: () => fecha })).toBe(fecha);
      expect(
        fechaAUtcDate({ seconds: Math.floor(fecha.getTime() / 1000) }),
      ).toEqual(fecha);
      expect(fechaAUtcDate('2026-11-02T15:00:00.000Z')).toEqual(fecha);
    });

    it('devuelve null para valores ausentes o inválidos', () => {
      expect(fechaAUtcDate(undefined)).toBeNull();
      expect(fechaAUtcDate(null)).toBeNull();
      expect(fechaAUtcDate('no-es-fecha')).toBeNull();
      expect(fechaAUtcDate({})).toBeNull();
    });
  });
});
