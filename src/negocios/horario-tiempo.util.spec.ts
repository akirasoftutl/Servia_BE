import { describe, expect, it } from 'vitest';
import {
  DIAS_HORARIO,
  ZONA_HORARIA_PREDETERMINADA,
  diaHorarioLocal,
  horaAMinutos,
  normalizarZonaHoraria,
  partesFechaLocal,
  reservaFueraDeHorario,
  type HorarioSemanal,
} from './horario-tiempo.util.js';

function horarioCon(
  dia: (typeof DIAS_HORARIO)[number],
  intervalo: { abre: string; cierra: string } | null,
): HorarioSemanal {
  const horario = Object.fromEntries(
    DIAS_HORARIO.map((nombre) => [nombre, null]),
  ) as HorarioSemanal;
  horario[dia] = intervalo;
  return horario;
}

describe('horario-tiempo.util', () => {
  describe('normalizarZonaHoraria', () => {
    it('conserva una zona IANA válida', () => {
      expect(normalizarZonaHoraria('America/Mexico_City')).toBe(
        'America/Mexico_City',
      );
    });

    it('usa la zona predeterminada si falta o es inválida', () => {
      expect(normalizarZonaHoraria()).toBe(ZONA_HORARIA_PREDETERMINADA);
      expect(normalizarZonaHoraria(null)).toBe(ZONA_HORARIA_PREDETERMINADA);
      expect(normalizarZonaHoraria('Zona/Inventada')).toBe(
        ZONA_HORARIA_PREDETERMINADA,
      );
    });
  });

  describe('horaAMinutos', () => {
    it('convierte horas HH:mm válidas a minutos desde medianoche', () => {
      expect(horaAMinutos('00:00')).toBe(0);
      expect(horaAMinutos('09:00')).toBe(540);
      expect(horaAMinutos('18:30')).toBe(1110);
      expect(horaAMinutos('23:59')).toBe(1439);
    });

    it('rechaza formatos inválidos o valores fuera de rango', () => {
      expect(horaAMinutos('9:00')).toBeNull();
      expect(horaAMinutos('24:00')).toBeNull();
      expect(horaAMinutos('12:60')).toBeNull();
      expect(horaAMinutos(900)).toBeNull();
      expect(horaAMinutos(undefined)).toBeNull();
    });
  });

  describe('partesFechaLocal y diaHorarioLocal', () => {
    it('convierte un instante UTC a la hora local de America/Mexico_City', () => {
      const partes = partesFechaLocal(
        new Date('2026-11-02T23:00:00.000Z'),
        'America/Mexico_City',
      );

      expect(partes).toEqual({
        anio: 2026,
        mes: 11,
        dia: 2,
        hora: 17,
        minuto: 0,
      });
      expect(diaHorarioLocal(partes)).toBe('lunes');
    });

    it('mantiene el día local correcto cerca de la medianoche UTC', () => {
      const antes = partesFechaLocal(
        new Date('2026-11-03T05:59:00.000Z'),
        'America/Mexico_City',
      );
      const despues = partesFechaLocal(
        new Date('2026-11-03T06:00:00.000Z'),
        'America/Mexico_City',
      );

      expect(diaHorarioLocal(antes)).toBe('lunes');
      expect(diaHorarioLocal(despues)).toBe('martes');
    });
  });

  describe('reservaFueraDeHorario', () => {
    it('considera dentro una reserva que empieza y termina dentro del horario', () => {
      const horario = horarioCon('lunes', { abre: '09:00', cierra: '18:00' });

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T16:00:00.000Z'), // 10:00 local
          new Date('2026-11-02T17:00:00.000Z'), // 11:00 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(false);
    });

    it('considera fuera una reserva en un día de descanso', () => {
      const horario = horarioCon('lunes', null);

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T16:00:00.000Z'),
          new Date('2026-11-02T17:00:00.000Z'),
          horario,
          'America/Mexico_City',
        ),
      ).toBe(true);
    });

    it('considera fuera una reserva que empieza antes de la apertura', () => {
      const horario = horarioCon('lunes', { abre: '09:00', cierra: '18:00' });

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T14:00:00.000Z'), // 08:00 local
          new Date('2026-11-02T15:00:00.000Z'), // 09:00 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(true);
    });

    it('considera fuera una reserva que termina después del cierre', () => {
      const horario = horarioCon('lunes', { abre: '09:00', cierra: '15:00' });

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T23:00:00.000Z'), // 17:00 local
          new Date('2026-11-03T00:00:00.000Z'), // 18:00 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(true);
    });

    it('permite reservas que empiezan justo a la apertura o terminan justo al cierre', () => {
      const horario = horarioCon('lunes', { abre: '09:00', cierra: '18:00' });

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T15:00:00.000Z'), // 09:00 local
          new Date('2026-11-02T16:00:00.000Z'), // 10:00 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(false);

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-02T23:00:00.000Z'), // 17:00 local
          new Date('2026-11-03T00:00:00.000Z'), // 18:00 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(false);
    });

    it('considera fuera una reserva que cruza la medianoche local', () => {
      const horario = horarioCon('lunes', { abre: '00:00', cierra: '23:59' });

      expect(
        reservaFueraDeHorario(
          new Date('2026-11-03T05:00:00.000Z'), // lunes 23:00 local
          new Date('2026-11-03T06:30:00.000Z'), // martes 00:30 local
          horario,
          'America/Mexico_City',
        ),
      ).toBe(true);
    });
  });
});
