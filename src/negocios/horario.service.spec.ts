import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { ActualizarHorarioDto } from './dto/actualizar-horario.dto.js';
import {
  DIAS_HORARIO,
  type DiaHorario,
  type HorarioSemanal,
} from './horario-tiempo.util.js';
import { NegociosService } from './negocios.service.js';

interface ReservaFake {
  id: string;
  data: Record<string, any>;
}

interface OpcionesFake {
  negocio?: Record<string, any> | null;
  horario?: Record<string, any> | null;
  reservas?: ReservaFake[];
}

function crearFake(opciones: OpcionesFake = {}) {
  const negocioRef = {
    get: vi.fn().mockResolvedValue({
      exists: opciones.negocio !== null,
      id: 'negocio-1',
      data: () => opciones.negocio ?? {},
    }),
    collection: vi.fn(),
  };

  const horarioRef = {
    get: vi.fn().mockResolvedValue({
      exists: opciones.horario != null,
      data: () => opciones.horario ?? {},
    }),
  };

  negocioRef.collection.mockImplementation((nombre: string) => {
    if (nombre === 'horario') {
      return { doc: vi.fn(() => horarioRef) };
    }
    return { doc: vi.fn(() => ({})) };
  });

  const reservasGet = vi.fn().mockResolvedValue({
    docs: (opciones.reservas ?? []).map(({ id, data }) => ({
      id,
      data: () => data,
    })),
  });
  const reservasQuery = {
    where: vi.fn(),
    orderBy: vi.fn(),
    get: reservasGet,
  };
  reservasQuery.where.mockReturnValue(reservasQuery);
  reservasQuery.orderBy.mockReturnValue(reservasQuery);

  const batchSet = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);
  const db = {
    collection: vi.fn((nombre: string) => {
      if (nombre === 'negocios') {
        return { doc: vi.fn(() => negocioRef) };
      }
      if (nombre === 'reservas') {
        return reservasQuery;
      }
      return { doc: vi.fn(() => ({})) };
    }),
    batch: vi.fn(() => ({ set: batchSet, commit: batchCommit })),
  };

  const servicio = new NegociosService({
    firestore: () => db,
  } as unknown as FirebaseService);

  return {
    servicio,
    db,
    negocioRef,
    horarioRef,
    reservasQuery,
    batchSet,
    batchCommit,
  };
}

function horarioSemana(
  overrides: Partial<
    Record<DiaHorario, { abre: string; cierra: string } | null>
  > = {},
): HorarioSemanal {
  const dias = Object.fromEntries(
    DIAS_HORARIO.map((dia) => [dia, null]),
  ) as HorarioSemanal;
  return { ...dias, ...overrides };
}

function comoDto(horario: HorarioSemanal): ActualizarHorarioDto {
  return horario as unknown as ActualizarHorarioDto;
}

const negocio: UsuarioAutenticado = { uid: 'negocio-1', tipo: 'negocio' };
const cliente: UsuarioAutenticado = { uid: 'cliente-1', tipo: 'cliente' };

const fechaReferencia = new Date('2026-11-01T00:00:00.000Z');

describe('NegociosService horario semanal (MVP-10)', () => {
  describe('obtenerHorarioMio', () => {
    it('devuelve configurado false y dias null si no hay horario guardado', async () => {
      const { servicio } = crearFake({ horario: null });

      await expect(servicio.obtenerHorarioMio(negocio)).resolves.toEqual({
        configurado: false,
        dias: null,
      });
    });

    it('devuelve los 7 días normalizados cuando ya existe un horario', async () => {
      const { servicio } = crearFake({
        horario: {
          lunes: { abre: '09:00', cierra: '18:00', extra: 'ignorar' },
          sabado: null,
        },
      });

      const resultado = await servicio.obtenerHorarioMio(negocio);

      expect(resultado.configurado).toBe(true);
      expect(resultado.dias).toEqual({
        lunes: { abre: '09:00', cierra: '18:00' },
        martes: null,
        miercoles: null,
        jueves: null,
        viernes: null,
        sabado: null,
        domingo: null,
      });
    });

    it('devuelve configurado true si existe un horario guardado con todos los días de descanso', async () => {
      const { servicio } = crearFake({
        horario: {
          lunes: null,
          martes: null,
          miercoles: null,
          jueves: null,
          viernes: null,
          sabado: null,
          domingo: null,
        },
      });

      const resultado = await servicio.obtenerHorarioMio(negocio);

      expect(resultado.configurado).toBe(true);
      expect(resultado.dias).toEqual(horarioSemana());
    });

    it('responde 403 si la cuenta es de cliente', async () => {
      const { servicio } = crearFake();

      await expect(servicio.obtenerHorarioMio(cliente)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('obtenerNegocioPublico con horario todo en descanso', () => {
    it('no marca aceptaReservas aunque exista el documento de horario', async () => {
      const { servicio } = crearFake({
        negocio: {
          nombre: 'Gimnasio Fit',
          categoriaId: 'fitness',
          telefono: '4771112233',
          visible: true,
          tieneHorario: false,
          aceptaReservas: true,
        },
        horario: {
          lunes: null,
          martes: null,
          miercoles: null,
          jueves: null,
          viernes: null,
          sabado: null,
          domingo: null,
        },
      });

      const resultado = await servicio.obtenerNegocioPublico('negocio-1');

      expect(resultado.aceptaReservas).toBe(false);
      expect(resultado.horario.lunes).toBeNull();
    });
  });

  describe('actualizarHorarioMio', () => {
    it('guarda los 7 días, actualiza tieneHorario true y consulta reservas futuras', async () => {
      const {
        servicio,
        batchSet,
        batchCommit,
        reservasQuery,
        negocioRef,
        horarioRef,
      } = crearFake({
        negocio: { zonaHoraria: 'America/Mexico_City', activo: true },
        reservas: [],
      });
      const horario = horarioSemana({
        lunes: { abre: '09:00', cierra: '18:00' },
        martes: { abre: '09:00', cierra: '18:00' },
        miercoles: { abre: '09:00', cierra: '18:00' },
        jueves: { abre: '09:00', cierra: '18:00' },
        viernes: { abre: '09:00', cierra: '18:00' },
      });

      const resultado = await servicio.actualizarHorarioMio(
        negocio,
        comoDto(horario),
        false,
        fechaReferencia,
      );

      expect(resultado).toEqual({ configurado: true, dias: horario });
      expect(reservasQuery.where).toHaveBeenCalledWith(
        'negocioId',
        '==',
        'negocio-1',
      );
      expect(reservasQuery.where).toHaveBeenCalledWith('estado', 'in', [
        'pendiente',
        'confirmada',
      ]);
      expect(reservasQuery.where).toHaveBeenCalledWith(
        'inicio',
        '>=',
        fechaReferencia,
      );
      expect(reservasQuery.orderBy).toHaveBeenCalledWith('inicio', 'asc');

      expect(batchSet).toHaveBeenCalledTimes(2);
      expect(batchSet.mock.calls[0][0]).toBe(horarioRef);
      expect(batchSet.mock.calls[0][1]).toMatchObject(horario);
      expect(batchSet.mock.calls[0][1].actualizadoEn).toBeDefined();

      expect(batchSet.mock.calls[1][0]).toBe(negocioRef);
      expect(batchSet.mock.calls[1][1]).toMatchObject({ tieneHorario: true });
      expect(batchSet.mock.calls[1][1].actualizadoEn).toBeDefined();
      expect(batchSet.mock.calls[1][2]).toEqual({ merge: true });
      expect(batchCommit).toHaveBeenCalledTimes(1);
    });

    it('deja tieneHorario false si los 7 días son de descanso', async () => {
      const { servicio, batchSet } = crearFake({
        negocio: { activo: true },
        reservas: [],
      });

      const resultado = await servicio.actualizarHorarioMio(
        negocio,
        comoDto(horarioSemana()),
        false,
        fechaReferencia,
      );

      expect(resultado.dias).toEqual(horarioSemana());
      expect(batchSet.mock.calls[1][1]).toMatchObject({ tieneHorario: false });
    });

    it('responde 400 con el día si el cierre no es posterior a la apertura', async () => {
      const { servicio, reservasQuery } = crearFake({
        negocio: { activo: true },
      });
      const horario = horarioSemana({
        lunes: { abre: '18:00', cierra: '09:00' },
      });

      await expect(
        servicio.actualizarHorarioMio(
          negocio,
          comoDto(horario),
          false,
          fechaReferencia,
        ),
      ).rejects.toMatchObject({
        response: {
          dia: 'lunes',
          camposConError: ['lunes'],
        },
      });

      expect(reservasQuery.get).not.toHaveBeenCalled();
    });

    it('responde 400 con el día si falta uno de los 7 días', async () => {
      const { servicio } = crearFake({ negocio: { activo: true } });
      const horario = horarioSemana();
      const incompleto = { ...horario } as Record<string, unknown>;
      delete incompleto.domingo;

      await expect(
        servicio.actualizarHorarioMio(
          negocio,
          incompleto as unknown as ActualizarHorarioDto,
          false,
          fechaReferencia,
        ),
      ).rejects.toMatchObject({
        response: {
          dia: 'domingo',
          camposConError: ['domingo'],
        },
      });
    });

    it('responde 409 y no guarda si una reserva futura queda fuera del horario', async () => {
      const { servicio, batchSet, batchCommit } = crearFake({
        negocio: { zonaHoraria: 'America/Mexico_City', activo: true },
        reservas: [
          {
            id: 'res-1',
            data: {
              folio: 'SRV-ABC123',
              inicio: new Date('2026-11-02T23:00:00.000Z'), // lunes 17:00 local
              fin: new Date('2026-11-03T00:00:00.000Z'), // lunes 18:00 local
              estado: 'confirmada',
              servicio: { nombre: 'Corte clásico' },
            },
          },
        ],
      });
      const horario = horarioSemana({
        lunes: { abre: '09:00', cierra: '15:00' },
      });

      try {
        await servicio.actualizarHorarioMio(
          negocio,
          comoDto(horario),
          false,
          fechaReferencia,
        );
        throw new Error('Se esperaba un ConflictException');
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        const respuesta = (error as ConflictException).getResponse() as {
          reservas: Array<Record<string, any>>;
        };
        expect(respuesta.reservas).toEqual([
          {
            id: 'res-1',
            folio: 'SRV-ABC123',
            inicio: '2026-11-02T23:00:00.000Z',
            fin: '2026-11-03T00:00:00.000Z',
            servicio: { nombre: 'Corte clásico' },
            estado: 'confirmada',
          },
        ]);
      }

      expect(batchSet).not.toHaveBeenCalled();
      expect(batchCommit).not.toHaveBeenCalled();
    });

    it('con confirmar=true guarda el horario y no escribe sobre las reservas', async () => {
      const { servicio, batchSet, batchCommit } = crearFake({
        negocio: { zonaHoraria: 'America/Mexico_City', activo: true },
        reservas: [
          {
            id: 'res-1',
            data: {
              folio: 'SRV-ABC123',
              inicio: new Date('2026-11-02T23:00:00.000Z'),
              fin: new Date('2026-11-03T00:00:00.000Z'),
              estado: 'confirmada',
              servicio: { nombre: 'Corte clásico' },
            },
          },
        ],
      });
      const horario = horarioSemana({
        lunes: { abre: '09:00', cierra: '15:00' },
      });

      await expect(
        servicio.actualizarHorarioMio(
          negocio,
          comoDto(horario),
          true,
          fechaReferencia,
        ),
      ).resolves.toEqual({ configurado: true, dias: horario });

      expect(batchSet).toHaveBeenCalledTimes(2);
      expect(batchCommit).toHaveBeenCalledTimes(1);
    });

    it('no responde 409 si la reserva queda dentro del nuevo horario', async () => {
      const { servicio, batchSet } = crearFake({
        negocio: { zonaHoraria: 'America/Mexico_City', activo: true },
        reservas: [
          {
            id: 'res-1',
            data: {
              folio: 'SRV-ABC123',
              inicio: new Date('2026-11-02T16:00:00.000Z'), // lunes 10:00 local
              fin: new Date('2026-11-02T17:00:00.000Z'), // lunes 11:00 local
              estado: 'pendiente',
              servicio: { nombre: 'Corte clásico' },
            },
          },
        ],
      });
      const horario = horarioSemana({
        lunes: { abre: '09:00', cierra: '18:00' },
      });

      await expect(
        servicio.actualizarHorarioMio(
          negocio,
          comoDto(horario),
          false,
          fechaReferencia,
        ),
      ).resolves.toEqual({ configurado: true, dias: horario });

      expect(batchSet).toHaveBeenCalledTimes(2);
    });

    it('responde 403 si la cuenta es de cliente', async () => {
      const { servicio } = crearFake();

      await expect(
        servicio.actualizarHorarioMio(
          cliente,
          comoDto(horarioSemana()),
          false,
          fechaReferencia,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('responde 403 si el negocio está desactivado', async () => {
      const { servicio } = crearFake({ negocio: { activo: false } });

      await expect(
        servicio.actualizarHorarioMio(
          negocio,
          comoDto(horarioSemana()),
          false,
          fechaReferencia,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
