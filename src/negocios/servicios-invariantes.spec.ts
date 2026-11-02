import { expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { NegociosService } from './negocios.service.js';

function preparar() {
  const oferta = {
    nombre: 'Corte',
    descripcion: 'Corte clásico',
    precio: 100,
    duracionMin: 30,
    activo: true,
    tuvoReservas: true,
  };
  const reserva = {
    negocioId: 'n1',
    servicio: { id: 's1', nombre: 'Corte', precio: 100, duracionMin: 30 },
  };
  const almacen = new Map<string, Record<string, unknown>>([
    ['negocios/n1', { nombre: 'Salón', activo: true, perfilCompleto: true }],
    ['negocios/n2', { nombre: 'Ajeno', activo: true, perfilCompleto: true }],
    ['negocios/n1/servicios/s1', oferta],
    ['negocios/n2/servicios/ajeno', { ...oferta }],
    ['reservas/r1', reserva],
  ]);
  interface Referencia {
    path: string;
    activo?: boolean;
    doc: (id: string) => Referencia;
    collection: (id: string) => Referencia;
    where: () => Referencia;
  }
  const referencia = (path: string): Referencia => ({
    path,
    doc: (id) => referencia(`${path}/${id}`),
    collection: (id) => referencia(`${path}/${id}`),
    where: () => ({ ...referencia(path), activo: true }),
  });
  const update = vi.fn((ref: Referencia, datos: Record<string, unknown>) => {
    const actual = almacen.get(ref.path);
    if (!actual) throw new Error(`Documento inexistente: ${ref.path}`);
    Object.assign(actual, datos);
  });
  const tx = {
    get: async (ref: Referencia) => {
      const datos = almacen.get(ref.path);
      return {
        exists: !!datos,
        data: () => datos,
        docs: [...almacen.entries()]
          .filter(
            ([path, dato]) =>
              path.startsWith(`${ref.path}/`) &&
              (!ref.activo || dato.activo === true),
          )
          .map(([path, dato]) => ({
            id: path.split('/').at(-1)!,
            data: () => dato,
          })),
      };
    },
    update,
  };
  const servicio = new NegociosService({
    firestore: () => ({
      collection: (id: string) => referencia(id),
      runTransaction: (
        operacion: (transaccion: typeof tx) => Promise<unknown>,
      ) => operacion(tx),
    }),
  } as unknown as FirebaseService);
  return { servicio, almacen, update, reserva };
}

it('editar precio y duración conserva la copia de una reserva existente', async () => {
  const { servicio, reserva, update, almacen } = preparar();
  const original = structuredClone(reserva);
  await servicio.actualizarServicioMio({ uid: 'n1', tipo: 'negocio' }, 's1', {
    nombre: 'Peinado',
    descripcion: 'Peinado clásico',
    precio: 200,
    duracionMin: 60,
  });
  expect(almacen.get('negocios/n1/servicios/s1')).toMatchObject({
    precio: 200,
    duracionMin: 60,
  });
  expect(reserva).toEqual(original);
  expect(
    update.mock.calls.every(([ref]) => !ref.path.startsWith('reservas/')),
  ).toBe(true);
  expect(almacen.get('negocios/n1')?.palabrasClave).toEqual([
    'salon',
    'peinado',
  ]);
});

it('desactivar conserva la reserva y elimina las palabras del servicio', async () => {
  const { servicio, reserva, update, almacen } = preparar();
  const original = structuredClone(reserva);
  await servicio.cambiarEstadoServicio({ uid: 'n1', tipo: 'negocio' }, 's1', {
    activo: false,
  });
  expect(almacen.get('negocios/n1/servicios/s1')?.activo).toBe(false);
  expect(almacen.get('negocios/n1')?.palabrasClave).toEqual(['salon']);
  expect(reserva).toEqual(original);
  expect(
    update.mock.calls.every(([ref]) => !ref.path.startsWith('reservas/')),
  ).toBe(true);
});

it('PATCH de un servicio existente en otro negocio responde 404 sin escribir', async () => {
  const { servicio, update, almacen } = preparar();
  await expect(
    servicio.cambiarEstadoServicio({ uid: 'n1', tipo: 'negocio' }, 'ajeno', {
      activo: false,
    }),
  ).rejects.toMatchObject({ status: 404 });
  expect(update).not.toHaveBeenCalled();
  expect(almacen.get('negocios/n2/servicios/ajeno')?.activo).toBe(true);
});
