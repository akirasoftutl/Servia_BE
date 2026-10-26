import { BadRequestException } from '@nestjs/common';
import { FieldPath } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { ListarNegociosDto } from './dto/listar-negocios.dto.js';
import { NegociosPublicosService } from './negocios-publicos.service.js';

function documento(id: string, datos: Record<string, unknown> = {}) {
  return {
    id,
    exists: true,
    data: () => ({ nombre: 'Salón', visible: true, ...datos }),
  };
}
function preparar(docs = [documento('a')], cursor = documento('anterior')) {
  const consulta = {
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    startAfter: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    get: vi.fn().mockResolvedValue({ docs }),
    doc: vi.fn().mockReturnValue({ get: vi.fn().mockResolvedValue(cursor) }),
  };
  const db = { collection: vi.fn().mockReturnValue(consulta) };
  const servicio = new NegociosPublicosService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { servicio, consulta, db };
}

describe('NegociosPublicosService', () => {
  it('C1 consulta únicamente visible true y mapea lo devuelto por Firestore', async () => {
    const { servicio, consulta, db } = preparar([documento('visible')]);
    const resultado = await servicio.listar(new ListarNegociosDto());
    expect(db.collection).toHaveBeenCalledWith('negocios');
    expect(consulta.where).toHaveBeenCalledExactlyOnceWith(
      'visible',
      '==',
      true,
    );
    expect(resultado.items.map((item) => item.id)).toEqual(['visible']);
  });
  it('C2 devuelve exactamente los cuatro campos públicos y categoría null si falta', async () => {
    const { servicio } = preparar([
      documento('a', {
        categoriaId: 'cabello',
        telefono: 'privado',
        uidDueno: 'secreto',
        tieneHorario: true,
        aceptaReservas: true,
      }),
      documento('b'),
    ]);
    expect(await servicio.listar(new ListarNegociosDto())).toEqual({
      items: [
        {
          id: 'a',
          nombre: 'Salón',
          categoriaId: 'cabello',
          aceptaReservas: true,
        },
        { id: 'b', nombre: 'Salón', categoriaId: null, aceptaReservas: false },
      ],
      siguiente: null,
    });
  });
  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
    [undefined, true, false],
    [true, undefined, false],
    [undefined, undefined, false],
  ])(
    'C3 horario %s y reservas %s producen %s',
    async (tieneHorario, aceptaReservas, esperado) => {
      const { servicio } = preparar([
        documento('a', { tieneHorario, aceptaReservas }),
      ]);
      expect(
        (await servicio.listar(new ListarNegociosDto())).items[0]
          .aceptaReservas,
      ).toBe(esperado);
    },
  );
  it('C5 pide límite+1, recorta la página y usa el último id de la página', async () => {
    const { servicio, consulta } = preparar([
      documento('a'),
      documento('b'),
      documento('c'),
    ]);
    const resultado = await servicio.listar({ limite: 2 });
    expect(consulta.limit).toHaveBeenCalledExactlyOnceWith(3);
    expect(resultado.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(resultado.siguiente).toBe('b');
    expect(consulta.startAfter).not.toHaveBeenCalled();
  });
  it.each([0, 1, 2])(
    'C5 última página con %s documentos devuelve null',
    async (cantidad) => {
      const { servicio } = preparar(
        Array.from({ length: cantidad }, (_, i) => documento(String(i))),
      );
      expect((await servicio.listar({ limite: 2 })).siguiente).toBeNull();
    },
  );
  it('C5 continúa después del snapshot del cursor visible', async () => {
    const cursor = documento('anterior');
    const { servicio, consulta } = preparar([], cursor);
    await servicio.listar({ limite: 20, cursor: 'anterior' });
    expect(consulta.doc).toHaveBeenCalledExactlyOnceWith('anterior');
    expect(consulta.startAfter).toHaveBeenCalledExactlyOnceWith(cursor);
  });
  it.each([
    { ...documento('inexistente'), exists: false },
    documento('oculto', { visible: false }),
    documento('sin-visible', { visible: undefined }),
    documento('sin-nombre', { nombre: undefined }),
    documento('nombre-no-string', { nombre: 123 }),
  ])('C5 rechaza cursor $id con 400 en español', async (cursor) => {
    const { servicio, consulta } = preparar([], cursor);
    const promesa = servicio.listar({ limite: 20, cursor: cursor.id });
    await expect(promesa).rejects.toThrow(BadRequestException);
    await expect(promesa).rejects.toMatchObject({
      message: 'El cursor no corresponde a un negocio visible existente.',
      status: 400,
    });
    expect(consulta.get).not.toHaveBeenCalled();
  });
  it('C6 ordena primero por nombre y desempata por id', async () => {
    const { servicio, consulta } = preparar();
    await servicio.listar(new ListarNegociosDto());
    expect(consulta.orderBy.mock.calls).toEqual([
      ['nombre'],
      [FieldPath.documentId()],
    ]);
  });
});
