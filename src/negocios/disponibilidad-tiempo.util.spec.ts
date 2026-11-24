import {
  diaSiguiente as diaSiguienteBloqueos,
  esFechaValida as esFechaValidaBloqueos,
  fechaAUtcDate as fechaAUtcDateBloqueos,
  fechaLocalAUtc as fechaLocalAUtcBloqueos,
} from './bloqueos-tiempo.util.js';
import { partesFechaLocal as partesFechaLocalHorario } from './horario-tiempo.util.js';
import { describe, expect, it } from 'vitest';
import {
  ZONA_HORARIA_PREDETERMINADA,
  normalizarZonaHoraria,
  horaAMinutos,
} from './horario-tiempo.util.js';
import {
  diaSiguienteIso,
  esFechaTextoValida,
  fechaAUtcDateONull,
  fechaLocalAUtcConZonaNormalizada,
  fechaLocalTexto,
  minutosAHora,
  nombreDiaSemana,
  partesFechaLocalConSegundos,
  sumarDias,
  ventanaDeFechas,
} from './disponibilidad-tiempo.util.js';

describe('disponibilidad-tiempo.util', () => {
  describe('esFechaTextoValida', () => {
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
      expect(esFechaTextoValida(fecha)).toBe(esperado);
    });
  });

  describe('aritmética de fechas', () => {
    it('avanza y retrocede entre meses y años sin depender de la zona horaria', () => {
      expect(diaSiguienteIso('2026-11-02')).toBe('2026-11-03');
      expect(diaSiguienteIso('2026-12-31')).toBe('2027-01-01');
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
        partesFechaLocalConSegundos(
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
        fechaLocalTexto(new Date('2026-11-02T20:00:00.000Z'), 'Asia/Tokyo'),
      ).toBe('2026-11-03');
    });

    it('convierte una hora local del negocio a UTC', () => {
      expect(
        fechaLocalAUtcConZonaNormalizada(
          '2026-11-02',
          '09:00',
          'America/Mexico_City',
        ).toISOString(),
      ).toBe('2026-11-02T15:00:00.000Z');
      expect(
        fechaLocalAUtcConZonaNormalizada(
          '2026-11-03',
          '00:00',
          'Asia/Tokyo',
        ).toISOString(),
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

  describe('fechaAUtcDateONull', () => {
    it('acepta Date, Timestamp, segundos y cadenas', () => {
      const fecha = new Date('2026-11-02T15:00:00.000Z');
      expect(fechaAUtcDateONull(fecha)).toBe(fecha);
      expect(fechaAUtcDateONull({ toDate: () => fecha })).toBe(fecha);
      expect(
        fechaAUtcDateONull({ seconds: Math.floor(fecha.getTime() / 1000) }),
      ).toEqual(fecha);
      expect(fechaAUtcDateONull('2026-11-02T15:00:00.000Z')).toEqual(fecha);
    });

    it('devuelve null para valores ausentes o inválidos', () => {
      expect(fechaAUtcDateONull(undefined)).toBeNull();
      expect(fechaAUtcDateONull(null)).toBeNull();
      expect(fechaAUtcDateONull('no-es-fecha')).toBeNull();
      expect(fechaAUtcDateONull({})).toBeNull();
    });
  });
});

// Estas diferencias impiden sustituir las variantes de disponibilidad por las de dev.
describe('contratos propios de disponibilidad', () => {
  it('rechaza entradas no textuales sin coerción ni excepción', () => {
    const valor = { toString: () => '2026-11-02' } as unknown as string;
    expect(esFechaTextoValida(valor)).toBe(false);
    expect(() => esFechaValidaBloqueos(valor)).toThrow(TypeError);
    expect(esFechaTextoValida(null as unknown as string)).toBe(false);
  });

  it('conserva los cuatro dígitos del año del día siguiente', () => {
    expect(diaSiguienteIso('0100-01-01')).toBe('0100-01-02');
    expect(diaSiguienteBloqueos('0100-01-01')).toBe('100-01-02');
  });

  it('devuelve segundos sin redondear los minutos', () => {
    const fecha = new Date('2026-11-02T12:34:56.789Z');
    const partes = partesFechaLocalConSegundos(fecha, 'UTC');
    expect(partes).toEqual({
      anio: 2026,
      mes: 11,
      dia: 2,
      hora: 12,
      minuto: 34,
      segundo: 56,
    });
    expect(partesFechaLocalHorario(fecha, 'UTC')).toEqual({
      anio: 2026,
      mes: 11,
      dia: 2,
      hora: 12,
      minuto: 34,
    });
  });

  it('normaliza zonas inválidas y conserva offsets históricos con segundos', () => {
    expect(
      fechaLocalAUtcConZonaNormalizada(
        '2026-11-02',
        '09:00',
        'Zona/Inexistente',
      ).toISOString(),
    ).toBe('2026-11-02T15:00:00.000Z');
    expect(() =>
      fechaLocalAUtcBloqueos('2026-11-02', '09:00', 'Zona/Inexistente'),
    ).toThrow(RangeError);
    expect(
      fechaLocalAUtcConZonaNormalizada(
        '1900-01-01',
        '12:00',
        'Europe/Paris',
      ).toISOString(),
    ).toBe('1900-01-01T11:50:39.000Z');
    expect(
      fechaLocalAUtcBloqueos(
        '1900-01-01',
        '12:00',
        'Europe/Paris',
      ).toISOString(),
    ).toBe('1900-01-01T11:51:00.000Z');
  });

  it('devuelve null en lugar de Date actual o inválido y respeta el instante cero', () => {
    expect(fechaAUtcDateONull(null)).toBeNull();
    expect(fechaAUtcDateBloqueos(null)).toBeInstanceOf(Date);
    expect(fechaAUtcDateONull('inválida')).toBeNull();
    expect(Number.isNaN(fechaAUtcDateBloqueos('inválida').getTime())).toBe(
      true,
    );
    expect(fechaAUtcDateONull(0)?.getTime()).toBe(0);
    expect(fechaAUtcDateBloqueos(0).getTime()).toBeGreaterThan(0);
  });
});
