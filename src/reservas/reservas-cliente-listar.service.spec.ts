import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import { ListarReservasClienteDto } from './dto/listar-reservas-cliente.dto.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

// 2026-11-09 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
const cliente = (uid = 'c1') => ({ uid, tipo: 'cliente' as const });

const SERVICIO = {
  id: 's1',
  nombre: 'Corte',
  precio: 150,
  duracionMin: 60,
};

function preparar() {
  const db = new FirestoreEnMemoria();
  db.sembrar('negocios/n1', { nombre: 'Salón Bella' });
  db.sembrar('negocios/n2', { nombre: 'Barbería Sur' });

  const reserva = (id: string, datos: Record<string, unknown>) => {
    db.sembrar(`reservas/${id}`, {
      folio: `SRV-${id.toUpperCase()}`,
      clienteUid: 'c1',
      negocioId: 'n1',
      servicio: SERVICIO,
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      fin: new Date('2026-11-10T17:00:00.000Z'),
      estado: 'confirmada',
      venceEn: null,
      ...datos,
    });
  };

  // Próximas: pendiente no vencida y confirmada futura.
  reserva('r1', {
    estado: 'pendiente',
    inicio: new Date('2026-11-10T16:00:00.000Z'),
    venceEn: new Date('2026-11-09T17:00:00.000Z'),
  });
  reserva('r2', {
    negocioId: 'n2',
    inicio: new Date('2026-11-12T10:00:00.000Z'),
    fin: new Date('2026-11-12T11:00:00.000Z'),
  });
  // Historial: pendiente vencida sin procesar, pasada, rechazada futura,
  // cancelada y completada.
  reserva('r3', {
    estado: 'pendiente',
    inicio: new Date('2026-11-11T10:00:00.000Z'),
    venceEn: new Date('2026-11-09T14:00:00.000Z'),
  });
  reserva('r4', {
    inicio: new Date('2026-11-08T10:00:00.000Z'),
    fin: new Date('2026-11-08T11:00:00.000Z'),
  });
  reserva('r5', {
    estado: 'rechazada',
    inicio: new Date('2026-11-15T10:00:00.000Z'),
    fin: new Date('2026-11-15T11:00:00.000Z'),
  });
  reserva('r6', {
    estado: 'cancelada',
    inicio: new Date('2026-11-07T10:00:00.000Z'),
    fin: new Date('2026-11-07T11:00:00.000Z'),
  });
  reserva('r7', {
    estado: 'completada',
    inicio: new Date('2026-11-06T10:00:00.000Z'),
    fin: new Date('2026-11-06T11:00:00.000Z'),
  });
  // Reserva de otro cliente y una de un negocio que ya no existe.
  reserva('r8', {
    clienteUid: 'c2',
    inicio: new Date('2026-11-09T16:00:00.000Z'),
  });
  reserva('r9', {
    negocioId: 'desaparecido',
    inicio: new Date('2026-11-05T10:00:00.000Z'),
    fin: new Date('2026-11-05T11:00:00.000Z'),
  });

  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const servicio = new ReservasClienteService(
    firebase,
    {} as DisponibilidadService,
  );
  const filtro = (cambios: Partial<ListarReservasClienteDto> = {}) =>
    Object.assign(new ListarReservasClienteDto(), cambios);
  return { db, servicio, filtro };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ReservasClienteService.listar (Mis reservas, RN-45)', () => {
  it('rechaza una petición sin usuario', async () => {
    const { servicio, filtro } = preparar();
    await expect(servicio.listar(undefined, filtro())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('por defecto devuelve próximas: pendientes no vencidas y confirmadas, ascendentes', async () => {
    const { servicio, filtro } = preparar();
    const respuesta = await servicio.listar(cliente(), filtro());

    expect(respuesta.items.map((item) => item.id)).toEqual(['r1', 'r2']);
    expect(respuesta.items[0]).toEqual({
      id: 'r1',
      folio: 'SRV-R1',
      estado: 'pendiente',
      inicio: '2026-11-10T16:00:00.000Z',
      fin: '2026-11-10T17:00:00.000Z',
      servicio: SERVICIO,
      negocio: { id: 'n1', nombre: 'Salón Bella' },
    });
    expect(respuesta.items[1].negocio).toEqual({
      id: 'n2',
      nombre: 'Barbería Sur',
    });
    expect(respuesta.siguiente).toBeNull();
  });

  it('lee el nombre de cada negocio una sola vez por página', async () => {
    const { db, servicio, filtro } = preparar();
    await servicio.listar(cliente(), filtro());
    expect(db.lecturas.filter((ruta) => ruta.startsWith('negocios/'))).toEqual([
      'negocios/n1',
      'negocios/n2',
    ]);
  });

  it('deja el nombre vacío si el negocio ya no existe (D5)', async () => {
    const { servicio, filtro } = preparar();
    const respuesta = await servicio.listar(
      cliente(),
      filtro({ vista: 'historial' }),
    );
    const item = respuesta.items.find((reserva) => reserva.id === 'r9');
    expect(item?.negocio).toEqual({ id: 'desaparecido', nombre: '' });
  });

  it('vista=historial devuelve las demás descendentes y marca la pendiente vencida', async () => {
    const { servicio, filtro } = preparar();
    const respuesta = await servicio.listar(
      cliente(),
      filtro({ vista: 'historial' }),
    );

    expect(respuesta.items.map((item) => item.id)).toEqual([
      'r5',
      'r3',
      'r4',
      'r6',
      'r7',
      'r9',
    ]);
    expect(respuesta.items.find((item) => item.id === 'r3')?.estado).toBe(
      'rechazada_vencimiento',
    );
    for (const estado of ['rechazada', 'cancelada', 'completada']) {
      expect(respuesta.items.some((item) => item.estado === estado)).toBe(true);
    }
    expect(respuesta.siguiente).toBeNull();
  });

  it('nunca devuelve reservas de otro cliente (control negativo RN-45)', async () => {
    const { servicio, filtro } = preparar();
    for (const vista of ['proximas', 'historial'] as const) {
      const respuesta = await servicio.listar(cliente(), filtro({ vista }));
      expect(respuesta.items.map((item) => item.id)).not.toContain('r8');
      expect(respuesta.items.every((item) => typeof item.id === 'string')).toBe(
        true,
      );
    }
  });

  it('pagina por cursor y devuelve siguiente con el último id', async () => {
    const { servicio, filtro } = preparar();
    const primera = await servicio.listar(cliente(), filtro({ limite: 1 }));
    expect(primera.items.map((item) => item.id)).toEqual(['r1']);
    expect(primera.siguiente).toBe('r1');

    const segunda = await servicio.listar(
      cliente(),
      filtro({ limite: 1, cursor: primera.siguiente! }),
    );
    expect(segunda.items.map((item) => item.id)).toEqual(['r2']);
    expect(segunda.siguiente).toBeNull();
  });

  it('el cursor funciona también en historial y omite las reservas filtradas', async () => {
    const { servicio, filtro } = preparar();
    const primera = await servicio.listar(
      cliente(),
      filtro({ vista: 'historial', limite: 2 }),
    );
    expect(primera.items.map((item) => item.id)).toEqual(['r5', 'r3']);
    expect(primera.siguiente).toBe('r3');

    const segunda = await servicio.listar(
      cliente(),
      filtro({ vista: 'historial', limite: 2, cursor: primera.siguiente! }),
    );
    expect(segunda.items.map((item) => item.id)).toEqual(['r4', 'r6']);
  });

  it('rechaza un cursor que no es del cliente o no existe', async () => {
    const { servicio, filtro } = preparar();
    for (const cursor of ['r8', 'no-existe']) {
      await expect(
        servicio.listar(cliente(), filtro({ cursor })),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('respeta el máximo de límite de la paginación', async () => {
    const { servicio, filtro } = preparar();
    const respuesta = await servicio.listar(
      cliente(),
      filtro({ vista: 'historial', limite: 50 }),
    );
    expect(respuesta.items).toHaveLength(6);
  });
});
