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
  it('C2 devuelve los campos públicos, incluida la portada, y categoría null si falta', async () => {
    const { servicio } = preparar([
      documento('a', {
        categoriaId: 'cabello',
        telefono: 'privado',
        uidDueno: 'secreto',
        tieneHorario: true,
        aceptaReservas: true,
        fotos: {
          portada: { id: 'foto-1', url: 'https://ejemplo.test/foto-1.jpg' },
          galeria: [],
        },
      }),
      documento('b'),
    ]);
    expect(await servicio.listar(new ListarNegociosDto())).toEqual({
      items: [
        {
          id: 'a',
          nombre: 'Salón',
          categoriaId: 'cabello',
          fotos: {
            portada: { id: 'foto-1', url: 'https://ejemplo.test/foto-1.jpg' },
            galeria: [],
          },
          aceptaReservas: true,
        },
        {
          id: 'b',
          nombre: 'Salón',
          categoriaId: null,
          fotos: { portada: null, galeria: [] },
          aceptaReservas: false,
        },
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
  it('HU-C21 orden=nombre explícito consulta igual que sin orden', async () => {
    const { servicio, consulta } = preparar();
    await servicio.listar({ limite: 20, orden: 'nombre' });
    expect(consulta.orderBy.mock.calls).toEqual([
      ['nombre'],
      [FieldPath.documentId()],
    ]);
  });
  it('HU-C21 orden=recientes ordena por creadoEn y por id, ambos descendentes', async () => {
    const { servicio, consulta } = preparar();
    await servicio.listar({ limite: 20, orden: 'recientes' });
    expect(consulta.orderBy.mock.calls).toEqual([
      ['creadoEn', 'desc'],
      [FieldPath.documentId(), 'desc'],
    ]);
    expect(consulta.where).toHaveBeenCalledWith('visible', '==', true);
  });
  it('HU-C21 orden=recientes conserva categoría y búsqueda', async () => {
    const { servicio, consulta } = preparar([documento('a')]);
    consulta.doc.mockReturnValue({
      get: vi
        .fn()
        .mockResolvedValue({ exists: true, data: () => ({ activo: true }) }),
    });
    await servicio.listar({
      limite: 20,
      orden: 'recientes',
      categoriaId: 'cabello',
      q: 'corte',
    });
    expect(consulta.where).toHaveBeenCalledWith('categoriaId', '==', 'cabello');
    expect(consulta.where).toHaveBeenCalledWith(
      'palabrasClave',
      'array-contains',
      'corte',
    );
    expect(consulta.orderBy.mock.calls[0]).toEqual(['creadoEn', 'desc']);
  });
  it('HU-C21 orden=recientes continúa después del cursor que tiene creadoEn', async () => {
    const cursor = documento('anterior', { creadoEn: new Date() });
    const { servicio, consulta } = preparar([], cursor);
    await servicio.listar({
      limite: 20,
      orden: 'recientes',
      cursor: 'anterior',
    });
    expect(consulta.startAfter).toHaveBeenCalledExactlyOnceWith(cursor);
  });
  it('HU-C21 orden=recientes rechaza un cursor sin creadoEn con el mismo 400', async () => {
    const { servicio, consulta } = preparar([], documento('sin-fecha'));
    const promesa = servicio.listar({
      limite: 20,
      orden: 'recientes',
      cursor: 'sin-fecha',
    });
    await expect(promesa).rejects.toThrow(BadRequestException);
    await expect(promesa).rejects.toMatchObject({
      message: 'El cursor no corresponde a un negocio visible existente.',
    });
    expect(consulta.get).not.toHaveBeenCalled();
  });
  it('HU-C21 orden=nombre acepta un cursor sin creadoEn', async () => {
    const cursor = documento('sin-fecha');
    const { servicio, consulta } = preparar([], cursor);
    await servicio.listar({ limite: 20, orden: 'nombre', cursor: 'sin-fecha' });
    expect(consulta.startAfter).toHaveBeenCalledExactlyOnceWith(cursor);
  });
});

// Doble con consultas inmutables: aplica filtros, orden, cursor y límite.
function prepararBusqueda(
  docs: ReturnType<typeof documento>[],
  categoria: { exists: boolean; activo?: unknown } = {
    exists: true,
    activo: true,
  },
) {
  const where = vi.fn();
  const startAfter = vi.fn();
  const limit = vi.fn();
  const count = vi.fn();
  const get = vi.fn();
  const ordenados = [...docs].sort(
    (a, b) =>
      a.data().nombre.localeCompare(b.data().nombre) ||
      a.id.localeCompare(b.id),
  );
  type Filtro = [string, string, unknown];
  function consulta(filtros: Filtro[] = [], despues?: string, max = Infinity) {
    function seleccion() {
      const inicio =
        despues === undefined
          ? 0
          : ordenados.findIndex((d) => d.id === despues) + 1;
      return ordenados
        .slice(inicio)
        .filter((d) =>
          filtros.every(([campo, operador, valor]) => {
            const dato = (d.data() as Record<string, unknown>)[campo];
            return operador === 'array-contains'
              ? Array.isArray(dato) && dato.includes(valor)
              : dato === valor;
          }),
        )
        .slice(0, max);
    }
    return {
      where: (campo: string, operador: string, valor: unknown) => {
        where(campo, operador, valor);
        return consulta([...filtros, [campo, operador, valor]], despues, max);
      },
      orderBy: () => consulta(filtros, despues, max),
      startAfter: (doc: ReturnType<typeof documento>) => {
        startAfter(doc);
        return consulta(filtros, doc.id, max);
      },
      limit: (cantidad: number) => {
        limit(cantidad);
        return consulta(filtros, despues, cantidad);
      },
      get: () => {
        get();
        return Promise.resolve({ docs: seleccion() });
      },
      count: () => {
        count();
        return {
          get: () =>
            Promise.resolve({ data: () => ({ count: seleccion().length }) }),
        };
      },
      doc: (id: string) => ({
        get: () =>
          Promise.resolve(docs.find((d) => d.id === id) ?? { exists: false }),
      }),
    };
  }
  const db = {
    collection: vi.fn((nombre: string) =>
      nombre === 'categorias'
        ? {
            doc: () => ({
              get: () =>
                Promise.resolve({
                  exists: categoria.exists,
                  data: () => ({ activo: categoria.activo }),
                }),
            }),
          }
        : consulta(),
    ),
  };
  const servicio = new NegociosPublicosService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { servicio, where, startAfter, limit, count, get, db };
}
function candidato(
  id: string,
  palabrasClave = ['corte', 'cabello'],
  datos: Record<string, unknown> = {},
) {
  return documento(id, {
    nombre: id,
    palabrasClave,
    categoriaId: 'cabello',
    ...datos,
  });
}

describe('MVP-14 búsqueda y filtros', () => {
  it('C1 encuentra palabras del nombre del negocio y de sus servicios', async () => {
    const { servicio } = prepararBusqueda([
      candidato('salon', ['salon', 'luna', 'corte']),
      candidato('otro', ['masaje']),
      candidato('oculto', ['corte'], { visible: false }),
    ]);
    for (const q of ['luna', 'corte']) {
      expect(
        (await servicio.listar({ limite: 20, q })).items.map((d) => d.id),
      ).toEqual(['salon']);
    }
    expect(await servicio.listar({ limite: 20, q: 'inexistente' })).toEqual({
      items: [],
      siguiente: null,
    });
  });
  it('C2 normaliza mayúsculas y acentos con la misma consulta', async () => {
    const { servicio, where } = prepararBusqueda([candidato('a')]);
    const esperado = await servicio.listar({ limite: 20, q: 'corte' });
    expect(await servicio.listar({ limite: 20, q: 'CÓRTE' })).toEqual(esperado);
    expect(
      where.mock.calls.filter(([campo]) => campo === 'palabrasClave'),
    ).toEqual([
      ['palabrasClave', 'array-contains', 'corte'],
      ['palabrasClave', 'array-contains', 'corte'],
    ]);
  });
  it('C1 rechaza texto sin palabras normalizadas', async () => {
    const { servicio, get } = prepararBusqueda([]);
    await expect(servicio.listar({ limite: 20, q: '!!!' })).rejects.toThrow(
      BadRequestException,
    );
    expect(get).not.toHaveBeenCalled();
  });
  it.each([undefined, '', '   '])(
    'C5 q ausente o vacío conserva el listado',
    async (q) => {
      const { servicio, where } = prepararBusqueda([candidato('a')]);
      expect((await servicio.listar({ limite: 20, q })).items).toHaveLength(1);
      expect(where).toHaveBeenCalledExactlyOnceWith('visible', '==', true);
    },
  );
  it('C3 filtra por categoría activa sin texto', async () => {
    const { servicio, where } = prepararBusqueda([
      candidato('a'),
      candidato('b', [], { categoriaId: 'otra' }),
    ]);
    expect(
      (await servicio.listar({ limite: 20, categoriaId: 'cabello' })).items.map(
        (d) => d.id,
      ),
    ).toEqual(['a']);
    expect(where).toHaveBeenCalledWith('categoriaId', '==', 'cabello');
  });
  it.each([
    { exists: false, activo: true },
    { exists: true, activo: false },
    { exists: true, activo: 'true' },
    { exists: true },
  ])(
    'C3 rechaza categoría inexistente o no estrictamente activa: %j',
    async (categoria) => {
      const { servicio, db } = prepararBusqueda([], categoria);
      const promesa = servicio.listar({ limite: 20, categoriaId: 'cabello' });
      await expect(promesa).rejects.toMatchObject({
        status: 400,
        message:
          "La categoría 'cabello' no existe en el catálogo o no está activa.",
      });
      expect(db.collection).not.toHaveBeenCalledWith('negocios');
    },
  );
  it('C4 combina categoría y Y lógico usando la palabra más larga', async () => {
    const { servicio, where } = prepararBusqueda([
      candidato('a'),
      candidato('b', ['cabello']),
      candidato('c', ['corte']),
      candidato('d', ['corte', 'cabello'], { categoriaId: 'otra' }),
      candidato('e', ['corte', 'cabello'], { visible: false }),
    ]);
    expect(
      (
        await servicio.listar({
          limite: 20,
          q: 'corte cabello',
          categoriaId: 'cabello',
        })
      ).items.map((d) => d.id),
    ).toEqual(['a']);
    expect(where).toHaveBeenCalledWith(
      'palabrasClave',
      'array-contains',
      'cabello',
    );
    expect(where).toHaveBeenCalledWith('categoriaId', '==', 'cabello');
  });
  it('C4 recorre varios lotes y páginas sin huecos ni repetidos', async () => {
    const docs = Array.from({ length: 125 }, (_, i) =>
      candidato(
        String(i).padStart(3, '0'),
        i % 30 === 0 ? ['corte', 'cabello'] : ['cabello'],
      ),
    );
    const { servicio, limit } = prepararBusqueda(docs);
    const ids: string[] = [];
    let cursor: string | undefined;
    let paginas = 0;
    do {
      const pagina = await servicio.listar({
        limite: 2,
        q: 'corte cabello',
        cursor,
      });
      ids.push(...pagina.items.map((d) => d.id));
      cursor = pagina.siguiente ?? undefined;
      paginas++;
    } while (cursor && paginas < 10);
    expect(
      cursor,
      'La paginación no terminó en un máximo de 10 páginas',
    ).toBeUndefined();
    expect(ids).toEqual(['000', '030', '060', '090', '120']);
    expect(limit).toHaveBeenCalledWith(50);
  });
  it.each([500, 501])(
    'C4 tope de 500 candidatos con %s documentos',
    async (cantidad) => {
      const docs = Array.from({ length: cantidad }, (_, i) =>
        candidato(
          String(i).padStart(3, '0'),
          i === 10 || i === 500 ? ['corte', 'cabello'] : ['cabello'],
        ),
      );
      const { servicio, limit, count, get } = prepararBusqueda(docs);
      const pagina = await servicio.listar({ limite: 2, q: 'corte cabello' });
      expect(pagina.items.map((d) => d.id)).toEqual(['010']);
      expect(pagina.siguiente).toBe(cantidad === 501 ? '499' : null);
      expect(get).toHaveBeenCalledTimes(10);
      expect(count).toHaveBeenCalledTimes(1);
      expect(limit).toHaveBeenLastCalledWith(1);
      if (pagina.siguiente) {
        const final = await servicio.listar({
          limite: 2,
          q: 'corte cabello',
          cursor: pagina.siguiente,
        });
        expect(final.items.map((d) => d.id)).toEqual(['500']);
        expect(final.siguiente).toBeNull();
      }
    },
  );
  it('F6 combina una palabra, categoría y cursor en dos páginas', async () => {
    const d = candidato('d');
    const { servicio, startAfter, where, limit } = prepararBusqueda([
      candidato('a', ['corte'], { categoriaId: 'otra' }),
      candidato('b'),
      candidato('c', ['masaje']),
      d,
      candidato('e', ['corte'], { visible: false }),
      candidato('f'),
      candidato('g'),
    ]);
    const primera = await servicio.listar({
      limite: 2,
      q: 'corte',
      categoriaId: 'cabello',
    });
    expect(primera.siguiente).toBe('d');
    const segunda = await servicio.listar({
      limite: 2,
      q: 'corte',
      categoriaId: 'cabello',
      cursor: primera.siguiente!,
    });
    expect(startAfter).toHaveBeenCalledExactlyOnceWith(d);
    expect(limit.mock.calls).toEqual([[3], [3]]);
    expect(where.mock.calls).toEqual(
      Array.from({ length: 2 }, () => [
        ['visible', '==', true],
        ['categoriaId', '==', 'cabello'],
        ['palabrasClave', 'array-contains', 'corte'],
      ]).flat(),
    );
    expect([...primera.items, ...segunda.items].map((item) => item.id)).toEqual(
      ['b', 'd', 'f', 'g'],
    );
    expect(segunda.siguiente).toBeNull();
  });
  it('C5 devuelve lista vacía sin coincidencias', async () => {
    const { servicio } = prepararBusqueda([]);
    expect(await servicio.listar({ limite: 20, q: 'corte cabello' })).toEqual({
      items: [],
      siguiente: null,
    });
  });
});
