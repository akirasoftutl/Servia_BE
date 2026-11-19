import { Timestamp } from 'firebase-admin/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

const AHORA = new Date('2026-11-09T15:00:00.000Z');
const INICIO = new Date('2026-11-10T16:00:00.000Z');
const FIN = new Date('2026-11-10T17:00:00.000Z');
const VENCE = new Date('2026-11-09T17:00:00.000Z');
const CLIENTE = { uid: 'c1', tipo: 'cliente' as const };
const COPIA = {
  id: 's1',
  nombre: 'Corte original',
  precio: 150,
  duracionMin: 60,
};
const DIRECCION = {
  calle: 'Juárez',
  numeroExterior: '10',
  numeroInterior: '2',
  colonia: 'Centro',
  codigoPostal: '37000',
  municipio: 'León',
  estado: 'Guanajuato',
};

function preparar(cambios: Record<string, unknown> = {}) {
  const db = new FirestoreEnMemoria();
  db.sembrar('reservas/r1', {
    clienteUid: 'c1',
    negocioId: 'n1',
    folio: 'SRV-7KQ2MX',
    estado: 'pendiente',
    inicio: INICIO,
    fin: FIN,
    venceEn: VENCE,
    servicio: COPIA,
    observaciones: 'Con tijera',
    motivo: 'Motivo guardado',
    ...cambios,
  });
  db.sembrar('negocios/n1', {
    nombre: 'Salón',
    telefono: '4771234567',
    direccion: DIRECCION,
  });
  db.sembrar('negocios/n1/servicios/s1', {
    nombre: 'Nuevo',
    precio: 999,
    duracionMin: 90,
  });
  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const servicio = new ReservasClienteService(
    firebase,
    new DisponibilidadService(firebase),
  );
  return { db, servicio };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());

describe('ReservasClienteService.obtenerDetalle (MVP-20)', () => {
  it.each(['Date', 'Timestamp'])(
    'C1: devuelve el detalle exacto con fechas %s y la copia guardada',
    async (tipo) => {
      const fecha = (valor: Date) =>
        tipo === 'Timestamp' ? Timestamp.fromDate(valor) : valor;
      const { db, servicio } = preparar({
        inicio: fecha(INICIO),
        fin: fecha(FIN),
        venceEn: fecha(VENCE),
      });
      expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toEqual({
        id: 'r1',
        folio: 'SRV-7KQ2MX',
        estado: 'pendiente',
        inicio: INICIO.toISOString(),
        fin: FIN.toISOString(),
        venceEn: VENCE.toISOString(),
        servicio: COPIA,
        negocio: {
          id: 'n1',
          nombre: 'Salón',
          telefono: '4771234567',
          direccionTexto:
            'Juárez 10 Int. 2, Col. Centro, 37000, León, Guanajuato',
        },
        observaciones: 'Con tijera',
        motivo: null,
      });
      expect(db.lecturas).toEqual(['reservas/r1', 'negocios/n1']);
    },
  );

  it.each([
    [{ direccion: 'Dirección anterior' }, 'Dirección anterior'],
    [{ direccionTexto: 'Texto anterior' }, 'Texto anterior'],
    [{ direccion: {}, telefono: 123 }, ''],
  ])(
    'C1: admite dirección anterior y teléfono solo de texto (%j)',
    async (datos, direccionTexto) => {
      const { db, servicio } = preparar();
      db.sembrar('negocios/n1', datos);
      expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).negocio).toEqual({
        id: 'n1',
        nombre: '',
        direccionTexto,
        telefono: '',
      });
    },
  );

  it('C1: conserva el detalle si el negocio ya no existe', async () => {
    const { db, servicio } = preparar();
    db.almacen.delete('negocios/n1');
    expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).negocio).toEqual({
      id: 'n1',
      nombre: '',
      direccionTexto: '',
      telefono: '',
    });
  });

  it.each([
    ['rechazada', undefined, 'Motivo guardado'],
    ['cancelada', 'negocio', 'Motivo guardado'],
    ['cancelada', 'cliente', null],
    ['cancelada', undefined, null],
    ['pendiente', 'negocio', null],
    ['confirmada', 'negocio', null],
    ['completada', 'negocio', null],
    ['rechazada_vencimiento', 'negocio', null],
  ])(
    'C2: filtra motivo para %s canceladaPor=%s',
    async (estado, canceladaPor, motivo) => {
      const { servicio } = preparar({ estado, canceladaPor });
      expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).motivo).toBe(
        motivo,
      );
    },
  );

  it('C2: motivo y observaciones ausentes o sin texto devuelven null', async () => {
    const { servicio } = preparar({
      estado: 'rechazada',
      motivo: 5,
      observaciones: undefined,
      venceEn: undefined,
    });
    expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toMatchObject({
      motivo: null,
      observaciones: null,
      venceEn: null,
    });
  });

  it.each(['no-existe', 'r1'])(
    'C3: inexistente o de otro cliente responde el mismo 404 (%s)',
    async (id) => {
      const { db, servicio } = preparar();
      await expect(
        servicio.obtenerDetalle({ uid: 'c2', tipo: 'cliente' }, id),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Reserva no encontrada.',
      });
      expect(db.lecturas).toEqual([`reservas/${id}`]);
    },
  );

  it.each([-1, 0])(
    'C4: aplica vencimiento efectivo con reloj fijo (venceEn ahora %s ms)',
    async (desfase) => {
      const { db, servicio } = preparar({
        venceEn: Timestamp.fromMillis(AHORA.getTime() + desfase),
      });
      expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toMatchObject({
        estado: 'rechazada_vencimiento',
        motivo: null,
      });
      expect(db.almacen.get('reservas/r1')?.estado).toBe('pendiente');
    },
  );

  it.each(['a/b', '', '   '])(
    'C5: id inválido responde 400 literal sin leer (%j)',
    async (id) => {
      const { db, servicio } = preparar();
      await expect(servicio.obtenerDetalle(CLIENTE, id)).rejects.toMatchObject({
        status: 400,
        message: 'La reserva no es válida.',
      });
      expect(db.lecturas).toEqual([]);
    },
  );

  it('C5: sin usuario responde 401 sin leer', async () => {
    const { db, servicio } = preparar();
    await expect(
      servicio.obtenerDetalle(undefined, 'r1'),
    ).rejects.toMatchObject({ status: 401 });
    expect(db.lecturas).toEqual([]);
  });
});
