import { describe, expect, it } from 'vitest';
import {
  esFechaCalendario,
  fechaAUtc,
  inicioDiaUtc,
  normalizarZonaHoraria,
  sumarDias,
  ZONA_HORARIA_PREDETERMINADA,
} from './fechas-reserva.util.js';

describe('fechas-reserva.util', () => {
  it.each([
    ['2026-11-02', true],
    ['2024-02-29', true],
    ['2026-02-30', false],
    ['2026-13-01', false],
    ['2026-1-1', false],
    ['02/11/2026', false],
    ['', false],
  ])('esFechaCalendario(%s) = %s', (fecha, esperado) => {
    expect(esFechaCalendario(fecha)).toBe(esperado);
  });

  it('suma días cruzando mes y año', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(sumarDias('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('normaliza zonas horarias inválidas a la predeterminada', () => {
    expect(normalizarZonaHoraria('America/Mexico_City')).toBe(
      'America/Mexico_City',
    );
    expect(normalizarZonaHoraria('Zona/Inventada')).toBe(
      ZONA_HORARIA_PREDETERMINADA,
    );
    expect(normalizarZonaHoraria(undefined)).toBe(ZONA_HORARIA_PREDETERMINADA);
  });

  it('convierte el inicio del día local del negocio a UTC', () => {
    expect(
      inicioDiaUtc('2026-11-02', 'America/Mexico_City').toISOString(),
    ).toBe('2026-11-02T06:00:00.000Z');
    expect(inicioDiaUtc('2026-11-02', 'UTC').toISOString()).toBe(
      '2026-11-02T00:00:00.000Z',
    );
  });

  it('convierte Timestamp, Date, texto y número a Date', () => {
    const fecha = new Date('2026-11-02T12:00:00.000Z');
    expect(fechaAUtc(fecha)).toEqual(fecha);
    expect(fechaAUtc({ toDate: () => fecha })).toEqual(fecha);
    expect(fechaAUtc({ seconds: 0 })).toEqual(new Date(0));
    expect(fechaAUtc('2026-11-02T12:00:00.000Z')).toEqual(fecha);
    expect(fechaAUtc(0)).toEqual(new Date(0));
    expect(fechaAUtc('no-es-fecha')).toBeNull();
    expect(fechaAUtc(undefined)).toBeNull();
    expect(fechaAUtc({})).toBeNull();
  });
});
