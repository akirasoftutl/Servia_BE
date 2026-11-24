import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  MAX_DESTACADOS,
  VENTANA_DESTACADOS_DIAS,
} from './destacados.constantes.js';
import { NegociosPublicosService } from './negocios-publicos.service.js';

const AHORA = new Date('2026-11-24T12:00:00.000Z');

type Negocio = Record<string, unknown> | null;

// reservas: negocioId de cada Completada que devuelve la consulta.
// negocios: documento por id (null = no existe).
function preparar(reservas: unknown[], negocios: Record<string, Negocio>) {
  const consulta = {
    where: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    get: vi.fn().mockResolvedValue({
      docs: reservas.map((negocioId) => ({ data: () => ({ negocioId }) })),
    }),
  };
  const getAll = vi.fn((...refs: { id: string }[]) =>
    Promise.resolve(
      refs.map((ref) => {
        const datos = negocios[ref.id];
        return {
          id: ref.id,
          exists: datos != null,
          data: () => datos ?? undefined,
        };
      }),
    ),
  );
  const db = {
    collection: vi.fn((nombre: string) =>
      nombre === 'reservas' ? consulta : { doc: (id: string) => ({ id }) },
    ),
    getAll,
  };
  const servicio = new NegociosPublicosService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { servicio, consulta, db, getAll };
}

const visible = (nombre: string, extra: Record<string, unknown> = {}) => ({
  nombre,
  visible: true,
  ...extra,
});
const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id);

describe('NegociosPublicosService.destacados (HU-C26, BE#118)', () => {
  it('constantes de la propuesta vigente: 30 días y 10 negocios', () => {
    expect(VENTANA_DESTACADOS_DIAS).toBe(30);
    expect(MAX_DESTACADOS).toBe(10);
  });

  it('C1 pide solo Completadas con completadaEn de los últimos 30 días, solo negocioId', async () => {
    const { servicio, consulta, db } = preparar([], {});
    await servicio.destacados(AHORA);
    expect(db.collection).toHaveBeenCalledWith('reservas');
    expect(consulta.where).toHaveBeenCalledWith('estado', '==', 'completada');
    const desde = Timestamp.fromDate(
      new Date(AHORA.getTime() - 30 * 24 * 60 * 60 * 1000),
    );
    expect(consulta.where).toHaveBeenCalledWith('completadaEn', '>=', desde);
    expect(consulta.select).toHaveBeenCalledExactlyOnceWith('negocioId');
  });

  it('C1 ordena de más a menos reservas Completadas', async () => {
    const { servicio } = preparar(['a', 'b', 'b', 'c', 'c', 'c'], {
      a: visible('Ana'),
      b: visible('Beto'),
      c: visible('Carla'),
    });
    expect(ids(await servicio.destacados(AHORA))).toEqual(['c', 'b', 'a']);
  });

  it('C1 devuelve la forma de NegocioPublicoDto y nada privado', async () => {
    const { servicio } = preparar(['a'], {
      a: visible('Ana', {
        categoriaId: 'cabello',
        tieneHorario: true,
        aceptaReservas: true,
        telefono: 'privado',
        uidDueno: 'secreto',
        fotos: {
          portada: { id: 'f1', url: 'https://ejemplo.test/f1.jpg' },
          galeria: [],
        },
      }),
    });
    expect(await servicio.destacados(AHORA)).toEqual({
      items: [
        {
          id: 'a',
          nombre: 'Ana',
          categoriaId: 'cabello',
          fotos: {
            portada: { id: 'f1', url: 'https://ejemplo.test/f1.jpg' },
            galeria: [],
          },
          aceptaReservas: true,
        },
      ],
    });
  });

  it('C1 tope de 10 negocios', async () => {
    const reservas: string[] = [];
    const negocios: Record<string, Negocio> = {};
    for (let i = 1; i <= 12; i++) {
      const id = `n${String(i).padStart(2, '0')}`;
      negocios[id] = visible(`Negocio ${id}`);
      for (let j = 0; j < i; j++) reservas.push(id);
    }
    const { servicio } = preparar(reservas, negocios);
    const r = await servicio.destacados(AHORA);
    expect(r.items).toHaveLength(MAX_DESTACADOS);
    expect(ids(r)[0]).toBe('n12');
    expect(ids(r)[9]).toBe('n03');
  });

  it('C1 empate: nombre alfabético y luego id', async () => {
    const { servicio } = preparar(['z', 'y', 'x', 'w', 'v'], {
      z: visible('Beto'),
      y: visible('ana'),
      x: visible('Beto'),
      w: visible('Ana'),
      v: visible('Carla'),
    });
    // 'ana' y 'Ana' empatan en nombre sin distinguir mayúsculas: gana el id.
    expect(ids(await servicio.destacados(AHORA))).toEqual([
      'w',
      'y',
      'x',
      'z',
      'v',
    ]);
  });

  it('C3 omite negocios que no existen o no son visibles', async () => {
    const { servicio } = preparar(['a', 'b', 'c', 'd', 'e'], {
      a: visible('Ana'),
      b: { nombre: 'Oculto', visible: false },
      c: null,
      d: { nombre: 'Sin campo' },
      e: visible('Eva'),
    });
    expect(ids(await servicio.destacados(AHORA))).toEqual(['a', 'e']);
  });

  it('C4 sin Completadas en la ventana: items [] y no lee negocios', async () => {
    const { servicio, getAll } = preparar([], {});
    expect(await servicio.destacados(AHORA)).toEqual({ items: [] });
    expect(getAll).not.toHaveBeenCalled();
  });

  it('ignora reservas sin negocioId válido y lee cada negocio una sola vez', async () => {
    const { servicio, getAll } = preparar(
      ['a', 'a', undefined, '', 5, null, 'a/b'],
      { a: visible('Ana') },
    );
    expect(ids(await servicio.destacados(AHORA))).toEqual(['a']);
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(getAll.mock.calls[0]).toHaveLength(1);
  });

  it('no depende de la cuenta del cliente: no lee usuarios', async () => {
    const { servicio, db } = preparar(['a'], { a: visible('Ana') });
    await servicio.destacados(AHORA);
    expect(db.collection).not.toHaveBeenCalledWith('usuarios');
  });
});
