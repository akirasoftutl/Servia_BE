import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { fechaLocalAUtcConZonaNormalizada } from './disponibilidad-tiempo.util.js';
import { DisponibilidadService } from './disponibilidad.service.js';
import type {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from './dto/respuesta-disponibilidad.dto.js';

const HORARIO_BASE: Record<string, unknown> = {
  lunes: { abre: '09:00', cierra: '18:00' },
  martes: { abre: '09:00', cierra: '18:00' },
  miercoles: { abre: '09:00', cierra: '18:00' },
  jueves: { abre: '09:00', cierra: '18:00' },
  viernes: { abre: '09:00', cierra: '18:00' },
  sabado: { abre: '10:00', cierra: '14:00' },
  domingo: null,
};

interface Opciones {
  negocio?: Record<string, any> | null;
  servicio?: Record<string, any> | null;
  horario?: Record<string, unknown> | null;
  reservas?: Array<Record<string, any>>;
  bloqueos?: Array<Record<string, any>>;
}

function valorComparable(valor: unknown): unknown {
  return valor instanceof Date ? valor.getTime() : valor;
}

function crearConsulta(datos: Array<Record<string, any>>) {
  const filtros: Array<[string, string, unknown]> = [];
  const consulta = {
    where: vi.fn((campo: string, operador: string, valor: unknown) => {
      filtros.push([campo, operador, valor]);
      return consulta;
    }),
    get: vi.fn(async () => ({
      docs: datos
        .filter((dato) =>
          filtros.every(([campo, operador, valor]) => {
            const actual = valorComparable(dato[campo]) as number | string;
            const esperado = valorComparable(valor) as number | string;
            if (operador === '>=') return actual >= esperado;
            if (operador === '<') return actual < esperado;
            return actual === esperado;
          }),
        )
        .map((dato, indice) => ({
          id: `doc-${indice}`,
          data: () => dato,
        })),
    })),
  };
  return consulta;
}

function preparar(opciones: Opciones = {}) {
  const negocio =
    opciones.negocio === undefined
      ? {
          visible: true,
          activo: true,
          zonaHoraria: 'America/Mexico_City',
        }
      : opciones.negocio;
  const servicio =
    opciones.servicio === undefined
      ? { activo: true, duracionMin: 60 }
      : opciones.servicio;
  const horario =
    opciones.horario === undefined ? HORARIO_BASE : opciones.horario;

  const reservasConsulta = crearConsulta(opciones.reservas ?? []);
  const bloqueosConsulta = crearConsulta(opciones.bloqueos ?? []);

  const documento = (datos: Record<string, any> | null) => ({
    exists: datos !== null,
    data: () => datos ?? {},
  });
  const negocioDoc = documento(negocio);
  const servicioDoc = documento(servicio);
  const horarioDoc = documento(horario);

  const db = {
    collection: vi.fn((nombre: string) => {
      if (nombre === 'reservas') {
        return reservasConsulta;
      }
      if (nombre !== 'negocios') {
        throw new Error(`Colección inesperada: ${nombre}`);
      }
      return {
        doc: vi.fn(() => ({
          get: vi.fn().mockResolvedValue(negocioDoc),
          collection: vi.fn((subcoleccion: string) => {
            if (subcoleccion === 'servicios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(servicioDoc),
                })),
              };
            }
            if (subcoleccion === 'horario') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(horarioDoc),
                })),
              };
            }
            if (subcoleccion === 'bloqueos') {
              return bloqueosConsulta;
            }
            throw new Error(`Subcolección inesperada: ${subcoleccion}`);
          }),
        })),
      };
    }),
  };

  const disponibilidad = new DisponibilidadService({
    firestore: () => db,
  } as unknown as FirebaseService);

  return {
    disponibilidad,
    db,
    reservasConsulta,
    bloqueosConsulta,
  };
}

function horas(
  resultado: DiaDisponibilidadDto[] | HoraDisponibilidadDto[],
): HoraDisponibilidadDto[] {
  return resultado as HoraDisponibilidadDto[];
}

function dias(
  resultado: DiaDisponibilidadDto[] | HoraDisponibilidadDto[],
): DiaDisponibilidadDto[] {
  return resultado as DiaDisponibilidadDto[];
}

function mapaHoras(
  resultado: HoraDisponibilidadDto[],
): Record<string, boolean> {
  return Object.fromEntries(
    resultado.map((horario) => [horario.hora, horario.disponible]),
  );
}

describe('DisponibilidadService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Lunes 2 de noviembre de 2026, 06:00 en America/Mexico_City.
    vi.setSystemTime(new Date('2026-11-02T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('no ofrece días ni horas mientras el negocio tiene pausadas las reservas', async () => {
    const { disponibilidad } = preparar({
      negocio: { visible: true, activo: true, aceptaReservas: false },
    });
    const calendario = dias(await disponibilidad.consultar('n1', 's1'));
    expect(calendario).toHaveLength(30);
    expect(calendario.every((dia) => !dia.disponible)).toBe(true);
    expect(await disponibilidad.consultar('n1', 's1', '2026-11-02')).toEqual(
      [],
    );
    await expect(disponibilidad.consultar('n1', 's1', 'ayer')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('devuelve los próximos 30 días con su disponibilidad', async () => {
    const { disponibilidad } = preparar();

    const resultado = dias(await disponibilidad.consultar('n1', 's1'));

    expect(resultado).toHaveLength(30);
    expect(resultado[0]).toEqual({
      fecha: '2026-11-02',
      disponible: true,
    });
    expect(resultado[29]).toEqual({
      fecha: '2026-12-01',
      disponible: true,
    });
    expect(resultado.find((dia) => dia.fecha === '2026-11-08')).toEqual({
      fecha: '2026-11-08',
      disponible: false,
    });
    expect(resultado.find((dia) => dia.fecha === '2026-11-07')).toEqual({
      fecha: '2026-11-07',
      disponible: true,
    });
  });

  it('devuelve los horarios de inicio cada 30 minutos y omite la última media hora si el servicio no cabe', async () => {
    const { disponibilidad } = preparar();

    const resultado = horas(
      await disponibilidad.consultar('n1', 's1', '2026-11-02'),
    );

    expect(resultado).toHaveLength(17);
    expect(resultado[0]).toEqual({ hora: '09:00', disponible: true });
    expect(resultado[resultado.length - 1]).toEqual({
      hora: '17:00',
      disponible: true,
    });
    expect(resultado.map((horario) => horario.hora)).not.toContain('17:30');
    expect(resultado.every((horario) => horario.disponible)).toBe(true);
  });

  it('no ofrece horarios en un día de descanso', async () => {
    const { disponibilidad } = preparar();

    expect(await disponibilidad.consultar('n1', 's1', '2026-11-08')).toEqual(
      [],
    );
  });

  it('marca ocupados los horarios que chocan con una reserva pendiente', async () => {
    const { disponibilidad } = preparar({
      reservas: [
        {
          negocioId: 'n1',
          estado: 'pendiente',
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '10:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '11:00'),
        },
      ],
    });

    const resultado = mapaHoras(
      horas(await disponibilidad.consultar('n1', 's1', '2026-11-02')),
    );

    expect(resultado['09:00']).toBe(true);
    expect(resultado['09:30']).toBe(false);
    expect(resultado['10:00']).toBe(false);
    expect(resultado['10:30']).toBe(false);
    expect(resultado['11:00']).toBe(true);
  });

  it.each([
    ['antes', '2026-11-02T11:59:59Z', true],
    ['justo ahora', '2026-11-02T12:00:00Z', true],
    ['después', '2026-11-02T12:00:01Z', false],
  ])(
    'evalúa venceEn %s de ahora para liberar días y horas',
    async (_caso, vencimiento, libre) => {
      const { disponibilidad } = preparar({
        reservas: [
          {
            negocioId: 'n1',
            estado: 'pendiente',
            inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '09:00'),
            fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '18:00'),
            venceEn: { toDate: () => new Date(vencimiento as string) },
          },
        ],
      });
      const resultado = horas(
        await disponibilidad.consultar('n1', 's1', '2026-11-02'),
      );
      expect(resultado).toHaveLength(17);
      expect(resultado.every((hora) => hora.disponible === libre)).toBe(true);
      const calendario = dias(await disponibilidad.consultar('n1', 's1'));
      expect(calendario[0].disponible).toBe(libre);
    },
  );

  it('también marca ocupados los horarios de una reserva confirmada', async () => {
    const { disponibilidad } = preparar({
      reservas: [
        {
          negocioId: 'n1',
          estado: 'confirmada',
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '10:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '11:00'),
        },
      ],
    });

    const resultado = mapaHoras(
      horas(await disponibilidad.consultar('n1', 's1', '2026-11-02')),
    );

    expect(resultado['10:00']).toBe(false);
  });

  it.each(['cancelada', 'rechazada', 'rechazada_vencimiento', 'completada'])(
    'ignora las reservas en estado %s',
    async (estado) => {
      const { disponibilidad } = preparar({
        reservas: [
          {
            negocioId: 'n1',
            estado,
            inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '10:00'),
            fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '11:00'),
          },
        ],
      });

      const resultado = horas(
        await disponibilidad.consultar('n1', 's1', '2026-11-02'),
      );

      expect(resultado.every((horario) => horario.disponible)).toBe(true);
    },
  );

  it('marca ocupados los horarios que caen en un bloqueo activo', async () => {
    const { disponibilidad } = preparar({
      bloqueos: [
        {
          activo: true,
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '13:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '15:00'),
        },
      ],
    });

    const resultado = mapaHoras(
      horas(await disponibilidad.consultar('n1', 's1', '2026-11-02')),
    );

    expect(resultado['12:30']).toBe(false);
    expect(resultado['13:00']).toBe(false);
    expect(resultado['14:00']).toBe(false);
    expect(resultado['14:30']).toBe(false);
    expect(resultado['15:00']).toBe(true);
  });

  it('ignora los bloqueos inactivos', async () => {
    const { disponibilidad } = preparar({
      bloqueos: [
        {
          activo: false,
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '13:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '15:00'),
        },
      ],
    });

    const resultado = horas(
      await disponibilidad.consultar('n1', 's1', '2026-11-02'),
    );

    expect(resultado.every((horario) => horario.disponible)).toBe(true);
  });

  it('un día completamente bloqueado queda disponible: false y con todos sus horarios ocupados', async () => {
    const { disponibilidad } = preparar({
      bloqueos: [
        {
          activo: true,
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '00:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '23:59'),
        },
      ],
    });

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));
    const listaHoras = horas(
      await disponibilidad.consultar('n1', 's1', '2026-11-02'),
    );

    expect(listaDias[0]).toEqual({
      fecha: '2026-11-02',
      disponible: false,
    });
    expect(listaHoras.length).toBeGreaterThan(0);
    expect(listaHoras.every((horario) => !horario.disponible)).toBe(true);
  });

  it('un día lleno de reservas queda disponible: false', async () => {
    const { disponibilidad } = preparar({
      reservas: [
        {
          negocioId: 'n1',
          estado: 'pendiente',
          inicio: fechaLocalAUtcConZonaNormalizada('2026-11-02', '08:00'),
          fin: fechaLocalAUtcConZonaNormalizada('2026-11-02', '19:00'),
        },
      ],
    });

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));

    expect(listaDias[0]).toEqual({
      fecha: '2026-11-02',
      disponible: false,
    });
  });

  it('omite los horarios que ya pasaron según la hora local del negocio', async () => {
    vi.setSystemTime(new Date('2026-11-02T16:00:00.000Z')); // 10:00 local
    const { disponibilidad } = preparar();

    const resultado = horas(
      await disponibilidad.consultar('n1', 's1', '2026-11-02'),
    );

    expect(resultado[0].hora).toBe('10:30');
    expect(resultado.map((horario) => horario.hora)).not.toContain('10:00');
    expect(resultado[resultado.length - 1].hora).toBe('17:00');
  });

  it('marca el día de hoy como no disponible si ya no le quedan horarios', async () => {
    vi.setSystemTime(new Date('2026-11-02T23:30:00.000Z')); // 17:30 local
    const { disponibilidad } = preparar();

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));

    expect(listaDias[0]).toEqual({
      fecha: '2026-11-02',
      disponible: false,
    });
    expect(await disponibilidad.consultar('n1', 's1', '2026-11-02')).toEqual(
      [],
    );
  });

  it('calcula la ventana de 30 días en la zona horaria del negocio', async () => {
    vi.setSystemTime(new Date('2026-11-02T20:00:00.000Z')); // 05:00 del 3 de noviembre en Tokio
    const { disponibilidad } = preparar({
      negocio: {
        visible: true,
        activo: true,
        zonaHoraria: 'Asia/Tokyo',
      },
    });

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));

    expect(listaDias[0].fecha).toBe('2026-11-03');
    expect(listaDias[29].fecha).toBe('2026-12-02');

    const listaHoras = horas(
      await disponibilidad.consultar('n1', 's1', '2026-11-03'),
    );
    expect(listaHoras[0]).toEqual({ hora: '09:00', disponible: true });
  });

  it('usa la zona horaria predeterminada si la del negocio no es válida', async () => {
    const { disponibilidad } = preparar({
      negocio: {
        visible: true,
        activo: true,
        zonaHoraria: 'Zona/Inexistente',
      },
    });

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));

    expect(listaDias[0].fecha).toBe('2026-11-02');
  });

  it('acepta el último día de la ventana de 30 días', async () => {
    const { disponibilidad } = preparar();

    const resultado = horas(
      await disponibilidad.consultar('n1', 's1', '2026-12-01'),
    );

    expect(resultado[0]).toEqual({ hora: '09:00', disponible: true });
  });

  it.each([
    ['en el pasado', '2026-11-01'],
    ['fuera de la ventana', '2026-12-02'],
    ['inexistente en el calendario', '2026-02-30'],
    ['con mes inválido', '2026-13-01'],
    ['con formato incorrecto', '02-11-2026'],
    ['vacía', ''],
    ['con espacios', '   '],
  ])('responde 400 si la fecha está %s', async (_caso, fecha) => {
    const { disponibilidad } = preparar();

    const promesa = disponibilidad.consultar('n1', 's1', fecha);

    await expect(promesa).rejects.toThrow(BadRequestException);
  });

  it('consulta las reservas del rango de 30 días y solo los bloqueos activos', async () => {
    const { disponibilidad, reservasConsulta, bloqueosConsulta } = preparar();

    await disponibilidad.consultar('n1', 's1');

    expect(reservasConsulta.where.mock.calls).toEqual([
      ['negocioId', '==', 'n1'],
      ['inicio', '>=', new Date('2026-11-02T06:00:00.000Z')],
      ['inicio', '<', new Date('2026-12-02T06:00:00.000Z')],
    ]);
    expect(bloqueosConsulta.where).toHaveBeenCalledExactlyOnceWith(
      'activo',
      '==',
      true,
    );
  });

  it('consulta únicamente el día solicitado cuando se envía fecha', async () => {
    const { disponibilidad, reservasConsulta } = preparar();

    await disponibilidad.consultar('n1', 's1', '2026-11-05');

    expect(reservasConsulta.where.mock.calls).toEqual([
      ['negocioId', '==', 'n1'],
      ['inicio', '>=', new Date('2026-11-05T06:00:00.000Z')],
      ['inicio', '<', new Date('2026-11-06T06:00:00.000Z')],
    ]);
  });

  it.each([
    {
      caso: 'el negocio no existe',
      opciones: { negocio: null },
    },
    {
      caso: 'el negocio no es visible',
      opciones: { negocio: { visible: false, activo: true } },
    },
    {
      caso: 'el negocio no tiene visible',
      opciones: { negocio: { activo: true } },
    },
    {
      caso: 'el negocio está desactivado',
      opciones: { negocio: { visible: true, activo: false } },
    },
    {
      caso: 'el servicio no existe',
      opciones: { servicio: null },
    },
    {
      caso: 'el servicio está inactivo',
      opciones: { servicio: { activo: false, duracionMin: 60 } },
    },
  ])('responde 404 si $caso', async ({ opciones }) => {
    const { disponibilidad } = preparar(opciones);

    const promesa = disponibilidad.consultar('n1', 's1');

    await expect(promesa).rejects.toThrow(NotFoundException);
    await expect(promesa).rejects.toMatchObject({ status: 404 });
  });

  it('responde 200 con una lista vacía si no hay horario configurado', async () => {
    const { disponibilidad } = preparar({ horario: null });

    const listaDias = dias(await disponibilidad.consultar('n1', 's1'));

    expect(listaDias).toHaveLength(30);
    expect(listaDias.every((dia) => dia.disponible === false)).toBe(true);
    expect(await disponibilidad.consultar('n1', 's1', '2026-11-02')).toEqual(
      [],
    );
  });
});

describe('comprobarHorarioDisponibleParaAceptar (MVP-24)', () => {
  it('no lanza error si el horario está completamente libre', async () => {
    const { disponibilidad, db } = preparar({
      reservas: [],
      bloqueos: [],
    });
    const tx = { get: vi.fn(async (q) => q.get()) } as any;

    await expect(
      disponibilidad.comprobarHorarioDisponibleParaAceptar(
        tx,
        db as any,
        'n1',
        'res-1',
        new Date('2026-11-02T16:00:00.000Z'),
        new Date('2026-11-02T17:00:00.000Z'),
        'America/Mexico_City',
        new Date('2026-11-02T12:00:00.000Z'),
      ),
    ).resolves.toBeUndefined();
  });

  it('no colisiona consigo misma (la reserva que se está aceptando)', async () => {
    const { disponibilidad, db } = preparar({
      reservas: [
        {
          id: 'res-actual',
          negocioId: 'n1',
          estado: 'pendiente',
          inicio: new Date('2026-11-02T16:00:00.000Z'),
          fin: new Date('2026-11-02T17:00:00.000Z'),
        },
      ],
      bloqueos: [],
    });
    // Simular que el doc retornado en la consulta tenga id 'res-actual'
    const tx = {
      get: vi.fn(async (q) => {
        const res = await q.get();
        return {
          docs: res.docs.map((d: any) => ({ ...d, id: 'res-actual' })),
        };
      }),
    } as any;

    await expect(
      disponibilidad.comprobarHorarioDisponibleParaAceptar(
        tx,
        db as any,
        'n1',
        'res-actual',
        new Date('2026-11-02T16:00:00.000Z'),
        new Date('2026-11-02T17:00:00.000Z'),
        'America/Mexico_City',
        new Date('2026-11-02T12:00:00.000Z'),
      ),
    ).resolves.toBeUndefined();
  });

  it('lanza 409 si colisiona con otra reserva confirmada', async () => {
    const { disponibilidad, db } = preparar({
      reservas: [
        {
          id: 'otra-reserva',
          negocioId: 'n1',
          estado: 'confirmada',
          inicio: new Date('2026-11-02T16:00:00.000Z'),
          fin: new Date('2026-11-02T17:00:00.000Z'),
        },
      ],
      bloqueos: [],
    });
    const tx = {
      get: vi.fn(async (q) => {
        const res = await q.get();
        return {
          docs: res.docs.map((d: any) => ({ ...d, id: 'otra-reserva' })),
        };
      }),
    } as any;

    await expect(
      disponibilidad.comprobarHorarioDisponibleParaAceptar(
        tx,
        db as any,
        'n1',
        'res-1',
        new Date('2026-11-02T16:30:00.000Z'),
        new Date('2026-11-02T17:30:00.000Z'),
        'America/Mexico_City',
        new Date('2026-11-02T12:00:00.000Z'),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'El horario de esta reserva ya no está disponible. No se puede confirmar.',
      ),
    );
  });

  it('lanza 409 si colisiona con un bloqueo activo', async () => {
    const { disponibilidad, db } = preparar({
      reservas: [],
      bloqueos: [
        {
          activo: true,
          inicio: new Date('2026-11-02T15:00:00.000Z'),
          fin: new Date('2026-11-02T17:00:00.000Z'),
        },
      ],
    });
    const tx = { get: vi.fn(async (q) => q.get()) } as any;

    await expect(
      disponibilidad.comprobarHorarioDisponibleParaAceptar(
        tx,
        db as any,
        'n1',
        'res-1',
        new Date('2026-11-02T16:00:00.000Z'),
        new Date('2026-11-02T17:00:00.000Z'),
        'America/Mexico_City',
        new Date('2026-11-02T12:00:00.000Z'),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'El horario de esta reserva ya no está disponible. No se puede confirmar.',
      ),
    );
  });
});
