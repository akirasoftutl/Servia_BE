import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { ClientesNegocioService } from './clientes-negocio.service.js';

const usuario = { uid: 'n1', tipo: 'negocio' as const };
const AHORA = new Date('2026-11-20T05:30:00Z'); // 19/11 a las 23:30 en México.
type Dato = Record<string, unknown>;
const reserva = (d: Dato = {}): Dato => ({
  id: 'r1',
  negocioId: 'n1',
  clienteUid: 'c1',
  estado: 'confirmada',
  inicio: AHORA,
  fin: new Date('2026-11-20T06:00:00Z'),
  servicio: { nombre: 'Corte' },
  folio: 'SRV-ABCDEF',
  ...d,
});
const token = (d: Dato) =>
  `v1.${Buffer.from(JSON.stringify(d)).toString('base64url')}`;
function preparar(datos: Dato[] = [], usuarios: Record<string, Dato> = {}) {
  const lecturas: {
    filtros: [string, string, unknown][];
    campos: string[];
    limite: number;
  }[] = [];
  const valor = (v: unknown): string | number => {
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'object' && v && 'toDate' in v)
      return (v as { toDate(): Date }).toDate().getTime();
    return String(v);
  };
  const doc = (d: Dato, campos: string[]) => ({
    id: d.id as string,
    data: () =>
      campos.length ? Object.fromEntries(campos.map((c) => [c, d[c]])) : d,
  });
  function consulta(
    filtros: [string, string, unknown][] = [],
    campos: string[] = [],
    limite = Infinity,
    ordenes: [string, string][] = [],
    despues?: unknown[],
  ) {
    const filtrados = () =>
      datos.filter((d) =>
        filtros.every(([campo, op, v]) =>
          op === '==' ? d[campo] === v : (v as unknown[]).includes(d[campo]),
        ),
      );
    return {
      where: (c: string, op: string, v: unknown) =>
        consulta([...filtros, [c, op, v]], campos, limite, ordenes, despues),
      select: (...c: string[]) =>
        consulta(filtros, c, limite, ordenes, despues),
      limit: (n: number) => consulta(filtros, campos, n, ordenes, despues),
      orderBy: (c: unknown, dir: string) =>
        consulta(
          filtros,
          campos,
          limite,
          [...ordenes, [typeof c === 'string' ? c : 'id', dir]],
          despues,
        ),
      startAfter: (...v: unknown[]) => {
        const p =
          v.length === 1 ? (v[0] as { data(): Dato; id: string }) : null;
        return consulta(
          filtros,
          campos,
          limite,
          ordenes,
          p ? ordenes.map(([c]) => (c === 'id' ? p.id : p.data()[c])) : v,
        );
      },
      count: () => ({
        get: async () => ({ data: () => ({ count: filtrados().length }) }),
      }),
      get: async () => {
        lecturas.push({ filtros, campos, limite });
        const comparar = (a: unknown[], b: unknown[]) => {
          for (let i = 0; i < ordenes.length; i++) {
            const va = valor(a[i]),
              vb = valor(b[i]);
            if (va !== vb)
              return (va < vb ? -1 : 1) * (ordenes[i][1] === 'desc' ? -1 : 1);
          }
          return 0;
        };
        const claves = (d: Dato) => ordenes.map(([c]) => d[c]);
        const docs = filtrados()
          .sort((a, b) => comparar(claves(a), claves(b)))
          .filter((d) => !despues || comparar(claves(d), despues) > 0)
          .slice(0, limite)
          .map((d) => doc(d, campos));
        return { docs, size: docs.length, empty: docs.length === 0 };
      },
    };
  }
  const getAll = vi.fn(async (...args: unknown[]) =>
    (args.slice(0, -1) as string[]).map((uid) => ({
      data: () => usuarios[uid],
    })),
  );
  const firebase = {
    firestore: () => ({
      collection: (c: string) =>
        c === 'reservas' ? consulta() : { doc: (id: string) => id },
      getAll,
    }),
  } as unknown as FirebaseService;
  return { servicio: new ClientesNegocioService(firebase), lecturas, getAll };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());

describe('Clientes del negocio BE#90', () => {
  it('C1: agrupa todos los estados, ignora sin cliente y excluye otro negocio incluso con el mismo cliente', async () => {
    const { servicio, lecturas, getAll } = preparar(
      [
        reserva(),
        reserva({ id: 'r2', estado: 'cancelada' }),
        reserva({ id: 'r3', estado: 'rechazada' }),
        reserva({ id: 'r4', inicio: new Date('2027-01-01Z') }),
        reserva({ negocioId: 'n2', clienteUid: 'ajeno' }),
        reserva({ negocioId: 'n2' }),
        reserva({ clienteUid: undefined }),
      ],
      { c1: { nombre: 'Ana', telefono: '123', correo: 'ana@example.test' } },
    );
    expect(await servicio.listar(usuario)).toEqual({
      items: [
        {
          clienteUid: 'c1',
          nombre: 'Ana',
          telefono: '123',
          correo: 'ana@example.test',
          totalReservas: 4,
          completadas: 0,
          canceladas: 1,
          ultimaReserva: '2027-01-01T00:00:00.000Z',
        },
      ],
      siguiente: null,
    });
    expect(lecturas[0].campos).toEqual(['clienteUid', 'estado', 'inicio']);
    expect(getAll).toHaveBeenCalledWith('c1', {
      fieldMask: ['nombre', 'telefono', 'correo', 'eliminandoEn'],
    });
  });
  it('C1: Completadas se cuentan solo con ese estado (RN-51)', async () => {
    const { servicio } = preparar([
      reserva({ estado: 'completada' }),
      reserva(),
    ]);
    expect((await servicio.listar(usuario)).items[0].completadas).toBe(1);
  });
  it('C2: historial incluye cliente, solo sus reservas, y venceEn <= ahora se devuelve vencida a las 23:30 de México', async () => {
    const datos = [-1, 0, 1].map((ms, i) =>
      reserva({
        id: `r${i}`,
        estado: 'pendiente',
        venceEn: new Date(AHORA.getTime() + ms),
      }),
    );
    const { servicio, lecturas } = preparar([
      ...datos,
      reserva({ negocioId: 'n2' }),
      reserva({ clienteUid: 'c2' }),
    ]);
    const r = await servicio.historial(usuario, 'c1');
    expect(r.cliente.totalReservas).toBe(3);
    expect(r.items.map((i) => [i.id, i.estado])).toEqual([
      ['r2', 'pendiente'],
      ['r1', 'rechazada_vencimiento'],
      ['r0', 'rechazada_vencimiento'],
    ]);
    expect(r.items[0]).toMatchObject({
      folio: 'SRV-ABCDEF',
      servicioNombre: 'Corte',
      inicio: AHORA.toISOString(),
      fin: '2026-11-20T06:00:00.000Z',
      motivo: null,
    });
    expect(lecturas[0]).toMatchObject({
      limite: 1,
      filtros: [
        ['negocioId', '==', 'n1'],
        ['clienteUid', '==', 'c1'],
      ],
    });
  });
  it.each(['pendiente', 'rechazada_vencimiento'] as const)(
    'C2: filtra por estado efectivo %s y continúa tras descartes',
    async (estado) => {
      const { servicio } = preparar([
        reserva({ id: 'r3', estado: 'pendiente', venceEn: AHORA }),
        reserva({ id: 'r2', estado: 'pendiente', venceEn: AHORA }),
        reserva({
          id: 'r1',
          estado: 'pendiente',
          venceEn: new Date(AHORA.getTime() + 1),
        }),
        reserva({ id: 'r0', estado: 'rechazada_vencimiento' }),
      ]);
      const r = await servicio.historial(usuario, 'c1', { limite: 1, estado });
      expect(r.items).toHaveLength(1);
      expect(r.items[0].estado).toBe(estado);
      expect(r.siguiente === null).toBe(estado === 'pendiente');
    },
  );
  it('C2: cliente válido sin reservas del estado pedido conserva bloque cliente y lista vacía', async () => {
    const r = await preparar([reserva()]).servicio.historial(usuario, 'c1', {
      limite: 20,
      estado: 'cancelada',
    });
    expect(r.cliente.totalReservas).toBe(1);
    expect(r.items).toEqual([]);
  });
  it('C3: ajeno, inexistente e inválido dan exactamente el mismo 404 sin consultar usuarios', async () => {
    const { servicio, getAll } = preparar([reserva({ negocioId: 'n2' })]);
    const respuestas = [];
    for (const id of [
      'c1',
      'inexistente',
      'a/b',
      '..',
      '__x__',
      'x'.repeat(1501),
    ]) {
      try {
        await servicio.historial(usuario, id);
        throw new Error('Debió fallar');
      } catch (e) {
        expect(e).toBeInstanceOf(NotFoundException);
        respuestas.push((e as NotFoundException).getResponse());
      }
    }
    respuestas.forEach((r) =>
      expect(r).toEqual({
        statusCode: 404,
        message: 'El cliente no existe en tu negocio.',
        error: 'Not Found',
      }),
    );
    expect(getAll).not.toHaveBeenCalled();
  });
  it('C4: búsqueda contiene sin acentos ni mayúsculas; orden estable y cursor sin duplicados', async () => {
    const { servicio } = preparar(
      ['c3', 'c1', 'c2'].map((clienteUid) => reserva({ clienteUid })),
      {
        c1: { nombre: 'María ANA' },
        c2: { nombre: 'Anaí' },
        c3: { nombre: 'Pedro' },
      },
    );
    const p1 = await servicio.listar(usuario, { limite: 1, q: 'ÁNa' });
    expect(p1.items.map((c) => c.clienteUid)).toEqual(['c1']);
    const p2 = await servicio.listar(usuario, {
      limite: 1,
      q: 'ÁNa',
      cursor: p1.siguiente!,
    });
    expect(p2.items.map((c) => c.clienteUid)).toEqual(['c2']);
    expect(p2.siguiente).toBeNull();
    expect(
      (await servicio.listar(usuario, { limite: 20, q: 'zz' })).items,
    ).toEqual([]);
  });
  it('C4: lista ordena por última reserva descendente antes del uid', async () => {
    const { servicio } = preparar([
      reserva({ clienteUid: 'a', inicio: new Date('2025-01-01Z') }),
      reserva({ clienteUid: 'z' }),
    ]);
    expect(
      (await servicio.listar(usuario)).items.map((c) => c.clienteUid),
    ).toEqual(['z', 'a']);
  });
  it('C4: historial pagina por inicio descendente y desempata por id sin perder reservas', async () => {
    const { servicio } = preparar(
      ['r1', 'r3', 'r2'].map((id) => reserva({ id })),
    );
    const p1 = await servicio.historial(usuario, 'c1', { limite: 1 });
    const p2 = await servicio.historial(usuario, 'c1', {
      limite: 1,
      cursor: p1.siguiente!,
    });
    const p3 = await servicio.historial(usuario, 'c1', {
      limite: 1,
      cursor: p2.siguiente!,
    });
    expect([...p1.items, ...p2.items, ...p3.items].map((i) => i.id)).toEqual([
      'r3',
      'r2',
      'r1',
    ]);
    expect(p3.siguiente).toBeNull();
  });
  it.each([
    'basura',
    'v1.e30',
    token({
      negocioId: 'n2',
      clienteUid: 'c1',
      ultimaReserva: AHORA.toISOString(),
    }),
    token({ negocioId: 'n1', clienteUid: 'c1', ultimaReserva: 'mal' }),
  ])('C4: rechaza cursor de lista inválido o ajeno %s', async (cursor) => {
    await expect(
      preparar().servicio.listar(usuario, { limite: 20, cursor }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([
    ['n2', 'c1'],
    ['n1', 'c2'],
  ])(
    'C4: cursor historial de otro negocio/cliente %s %s',
    async (negocioId, clienteUid) => {
      await expect(
        preparar([reserva()]).servicio.historial(usuario, 'c1', {
          limite: 20,
          cursor: token({
            negocioId,
            clienteUid,
            inicio: AHORA.toISOString(),
            id: 'r1',
          }),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
  it('C5: documento borrado y cuenta desactivada no rompen ni ocultan contacto', async () => {
    const { servicio } = preparar([reserva(), reserva({ clienteUid: 'c2' })], {
      c1: {
        activo: false,
        nombre: 'Ana',
        telefono: '123',
        correo: 'a@example.test',
      },
    });
    const r = await servicio.listar(usuario);
    expect(r.items[0]).toMatchObject({
      nombre: 'Ana',
      telefono: '123',
      correo: 'a@example.test',
    });
    // HU-C14: el documento borrado es una cuenta eliminada (RN-46).
    expect(r.items[1]).toMatchObject({
      nombre: 'Cliente eliminado',
      telefono: null,
      correo: null,
    });
    expect((await servicio.historial(usuario, 'c2')).cliente.nombre).toBe(
      'Cliente eliminado',
    );
  });
  it('C6: acepta 5000, rechaza 5001 en español sin leer más de 5000 reservas ni usuarios en el rechazo', async () => {
    expect(
      (
        await preparar(
          Array.from({ length: 5000 }, () => reserva()),
        ).servicio.listar(usuario)
      ).items[0].totalReservas,
    ).toBe(5000);
    const { servicio, lecturas, getAll } = preparar(
      Array.from({ length: 5001 }, () => reserva()),
    );
    await expect(servicio.listar(usuario)).rejects.toThrow(
      'Tu negocio tiene demasiadas reservas para listar clientes. Acorta la búsqueda.',
    );
    expect(lecturas[0].limite).toBe(5000);
    expect(getAll).not.toHaveBeenCalled();
  });
  it('sin reservas no consulta usuarios; sin sesión no consulta reservas', async () => {
    const { servicio, getAll, lecturas } = preparar();
    await expect(servicio.listar(undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(servicio.historial(undefined, 'c1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(lecturas).toHaveLength(0);
    expect(await servicio.listar(usuario)).toEqual({
      items: [],
      siguiente: null,
    });
    expect(getAll).not.toHaveBeenCalled();
  });
});
