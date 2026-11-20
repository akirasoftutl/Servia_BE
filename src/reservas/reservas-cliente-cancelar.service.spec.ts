import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import type { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

const AHORA = new Date('2026-11-20T02:30:00.000Z');
const CLIENTE = { uid: 'c1', tipo: 'cliente' as const };
function preparar(cambios: Record<string, unknown> = {}) {
  const db = new FirestoreEnMemoria();
  db.sembrar('reservas/r1', {
    clienteUid: 'c1',
    folio: 'SRV-7KQ2MX',
    estado: 'pendiente',
    negocioId: 'n1',
    servicio: { id: 's1', nombre: 'Corte' },
    inicio: new Date(AHORA.getTime() + 86400000),
    venceEn: new Date(AHORA.getTime() + 3600000),
    ...cambios,
  });
  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const avisarReservaCanceladaPorCliente = vi.fn().mockResolvedValue(undefined);
  const notificaciones = {
    avisarReservaCanceladaPorCliente,
  } as unknown as NotificacionesService;
  return {
    db,
    avisarReservaCanceladaPorCliente,
    servicio: new ReservasClienteService(
      firebase,
      new DisponibilidadService(firebase),
      notificaciones,
    ),
  };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());
describe('ReservasClienteService.cancelar', () => {
  it('C1/C3: transacción escribe solo cancelación y devuelve contrato exacto UTC', async () => {
    const { db, servicio } = preparar();
    const original = { ...db.almacen.get('reservas/r1') };
    expect(await servicio.cancelar(CLIENTE, 'r1')).toEqual({
      id: 'r1',
      folio: 'SRV-7KQ2MX',
      estado: 'cancelada',
      canceladaPor: 'cliente',
      canceladaEn: AHORA.toISOString(),
    });
    expect(db.intentos).toBe(1);
    expect(db.almacen.get('reservas/r1')).toEqual({
      ...original,
      estado: 'cancelada',
      canceladaPor: 'cliente',
      canceladaEn: AHORA,
      actualizadaEn: AHORA,
    });
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
  });
  it.each([-1, 0, 1])(
    'C2: Confirmada con 24 h con desfase de %d ms',
    async (desfase) => {
      const { db, servicio } = preparar({
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() + 86400000 + desfase),
      });
      const original = { ...db.almacen.get('reservas/r1') };
      if (desfase < 0) {
        await expect(servicio.cancelar(CLIENTE, 'r1')).rejects.toMatchObject({
          status: 409,
          message:
            'Solo puedes cancelar una reserva confirmada hasta 24 horas antes de la cita.',
        });
        expect(db.almacen.get('reservas/r1')).toEqual(original);
      } else
        expect(await servicio.cancelar(CLIENTE, 'r1')).toHaveProperty(
          'estado',
          'cancelada',
        );
    },
  );
  it.each([
    'cancelada',
    'rechazada',
    'rechazada_vencimiento',
    'completada',
    'pendiente',
  ])('C4: no escribe estado terminal o efectivo %s', async (estado) => {
    const { db, servicio } = preparar({ estado, venceEn: AHORA });
    const original = { ...db.almacen.get('reservas/r1') };
    await expect(servicio.cancelar(CLIENTE, 'r1')).rejects.toMatchObject({
      status: 409,
      message: `Esta reserva ya no se puede cancelar porque está ${estado === 'pendiente' ? 'rechazada_vencimiento' : estado}.`,
    });
    expect(db.almacen.get('reservas/r1')).toEqual(original);
  });
  it.each(['r1', 'no-existe'])(
    'C5: ajena o inexistente %s mismo 404 sin cambios',
    async (id) => {
      const { db, servicio } = preparar({
        clienteUid: 'c2',
        estado: 'completada',
      });
      const original = [...db.almacen.entries()];
      await expect(servicio.cancelar(CLIENTE, id)).rejects.toMatchObject({
        status: 404,
        message: 'La reserva no existe.',
      });
      expect([...db.almacen.entries()]).toEqual(original);
    },
  );
  it.each(['', ' ', 'a/b'])('C5: id inválido %j sin lecturas', async (id) => {
    const { db, servicio } = preparar();
    await expect(servicio.cancelar(CLIENTE, id)).rejects.toMatchObject({
      status: 400,
      message: 'La reserva no es válida.',
    });
    expect(db.lecturas).toEqual([]);
  });
  it('C5: sin usuario no lee', async () => {
    const { db, servicio } = preparar();
    await expect(servicio.cancelar(undefined, 'r1')).rejects.toMatchObject({
      status: 401,
    });
    expect(db.lecturas).toEqual([]);
  });
  it('C1/C4: dos cancelaciones simultáneas solo permiten una transición', async () => {
    const { servicio } = preparar();
    const resultados = await Promise.allSettled([
      servicio.cancelar(CLIENTE, 'r1'),
      servicio.cancelar(CLIENTE, 'r1'),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
  });
});

describe('ReservasClienteService.cancelar: aviso al negocio (MVP-29)', () => {
  it('avisa al negocio tras cancelar', async () => {
    const { servicio, avisarReservaCanceladaPorCliente } = preparar();
    await servicio.cancelar(CLIENTE, 'r1');
    expect(avisarReservaCanceladaPorCliente).toHaveBeenCalledWith({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date(AHORA.getTime() + 86400000),
    });
  });
  it('no avisa si la reserva no se puede cancelar', async () => {
    const { servicio, avisarReservaCanceladaPorCliente } = preparar({
      estado: 'rechazada',
    });
    await expect(servicio.cancelar(CLIENTE, 'r1')).rejects.toMatchObject({
      status: 409,
    });
    expect(avisarReservaCanceladaPorCliente).not.toHaveBeenCalled();
  });
  it('un fallo del aviso no rompe la cancelación', async () => {
    const { db, servicio, avisarReservaCanceladaPorCliente } = preparar();
    avisarReservaCanceladaPorCliente.mockRejectedValueOnce(new Error('fcm'));
    expect(await servicio.cancelar(CLIENTE, 'r1')).toHaveProperty(
      'estado',
      'cancelada',
    );
    expect(db.almacen.get('reservas/r1')).toHaveProperty('estado', 'cancelada');
  });
});
