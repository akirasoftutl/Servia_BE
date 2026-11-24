import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FirestoreEnMemoria,
  Transaccion,
} from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { ReservasNegocioService } from './reservas-negocio.service.js';

// 20:30 del 9 de noviembre en México; UTC ya está en el día siguiente.
const AHORA = new Date('2026-11-10T02:30:00.000Z');
const usuario = { uid: 'n1', tipo: 'negocio' as const };

describe('Completar una reserva (MVP-27)', () => {
  let db: FirestoreEnMemoria;
  let servicio: ReservasNegocioService;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    db = new FirestoreEnMemoria();
    db.sembrar('reservas/r1', {
      negocioId: 'n1',
      clienteUid: 'c1',
      folio: 'SRV-7KQ2MX',
      estado: 'confirmada',
      inicio: AHORA,
      fin: new Date(AHORA.getTime() + 3600000),
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      venceEn: new Date(AHORA.getTime() - 3600000),
      observaciones: 'Con tijera',
    });
    db.sembrar('usuarios/c1', {
      nombre: 'Ana',
      telefono: '4771234567',
      correo: 'ana@example.com',
    });
    servicio = new ReservasNegocioService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const cambiar = (datos: Record<string, unknown>) =>
    db.sembrar('reservas/r1', { ...db.almacen.get('reservas/r1'), ...datos });
  async function sinEscribir(mensaje: string, id = 'r1') {
    const antes = new Map(db.almacen);
    const versiones = new Map(db.versiones);
    const update = vi.spyOn(Transaccion.prototype, 'update');
    await expect(servicio.completar(usuario, id)).rejects.toMatchObject({
      status: id === 'ausente' ? 404 : 409,
      message: mensaje,
    });
    expect(update).not.toHaveBeenCalled();
    expect(db.almacen).toEqual(antes);
    expect(db.versiones).toEqual(versiones);
  }

  it.each([0, -1, -3600000])(
    'C1: completa con inicio a %i ms de ahora, dentro de la transacción',
    async (delta) => {
      cambiar({ inicio: new Date(AHORA.getTime() + delta) });
      const get = vi.spyOn(Transaccion.prototype, 'get');
      const update = vi.spyOn(Transaccion.prototype, 'update');
      const resultado = await servicio.completar(usuario, 'r1');
      expect(db.intentos).toBe(1);
      expect(get).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ path: 'reservas/r1' }),
        {
          estado: 'completada',
          completadaEn: AHORA,
          actualizadaEn: AHORA,
        },
      );
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'completada',
        completadaEn: AHORA,
        actualizadaEn: AHORA,
      });
      expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
      expect(resultado).toEqual({
        id: 'r1',
        folio: 'SRV-7KQ2MX',
        estado: 'completada',
        inicio: new Date(AHORA.getTime() + delta).toISOString(),
        fin: new Date(AHORA.getTime() + 3600000).toISOString(),
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
        cliente: {
          nombre: 'Ana',
          telefono: '4771234567',
          correo: 'ana@example.com',
        },
        venceEn: new Date(AHORA.getTime() - 3600000).toISOString(),
        segundosRestantes: null,
        observaciones: 'Con tijera',
        motivo: null,
      });
    },
  );
  it('C2: rechaza inicio a +1 ms sin escribir', async () => {
    cambiar({ inicio: new Date(AHORA.getTime() + 1) });
    await sinEscribir(
      'La cita todavía no empieza; solo puedes marcar como completada una reserva cuando ya comenzó.',
    );
  });
  it.each([
    'pendiente',
    'rechazada',
    'rechazada_vencimiento',
    'cancelada',
    'completada',
  ])('C3: rechaza %s sin escribir', async (estado) => {
    cambiar({ estado, venceEn: new Date(AHORA.getTime() + 3600000) });
    await sinEscribir(
      `Esta reserva no se puede marcar como completada porque está ${estado}.`,
    );
  });
  it('C3: usa estado efectivo de Pendiente vencida sin escribir', async () => {
    cambiar({ estado: 'pendiente' });
    await sinEscribir(
      'Esta reserva no se puede marcar como completada porque está rechazada_vencimiento.',
    );
  });
  it('HU-C14: completar la reserva de un cliente eliminado no falla y lo muestra como «Cliente eliminado»', async () => {
    db.almacen.delete('usuarios/c1');
    const resultado = await servicio.completar(usuario, 'r1');
    expect(resultado.estado).toBe('completada');
    expect(resultado.cliente).toEqual({
      nombre: 'Cliente eliminado',
      telefono: null,
      correo: null,
    });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'completada',
      clienteUid: 'c1',
    });
  });

  it('C5: oculta una reserva inexistente', async () => {
    await sinEscribir('La reserva no existe.', 'ausente');
  });
  it.each(['confirmada', 'completada'])(
    'C5: oculta una reserva ajena %s antes de evaluar el estado',
    async (estado) => {
      cambiar({ negocioId: 'n2', estado });
      const antes = new Map(db.almacen);
      const version = db.version('reservas/r1');
      await expect(servicio.completar(usuario, 'r1')).rejects.toMatchObject({
        status: 404,
        message: 'La reserva no existe.',
      });
      expect(db.almacen).toEqual(antes);
      expect(db.version('reservas/r1')).toBe(version);
    },
  );
  it('rechaza sin sesión antes de abrir transacción', async () => {
    await expect(servicio.completar(undefined, 'r1')).rejects.toMatchObject({
      status: 401,
    });
    expect(db.intentos).toBe(0);
  });
  it.each(['', ' ', 'r/1'])('rechaza id inválido %j', async (id) => {
    await expect(servicio.completar(usuario, id)).rejects.toMatchObject({
      status: 400,
    });
    expect(db.intentos).toBe(0);
  });
});
