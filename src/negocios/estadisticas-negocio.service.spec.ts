import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { EstadisticasNegocioService } from './estadisticas-negocio.service.js';

type Dato = Record<string, unknown>;
type Filtro = { campo: string; operador: string; valor: unknown };
const AHORA = new Date('2026-11-20T05:30:00Z'); // 19/11 23:30 en México, fecha distinta de UTC.
const usuario = { uid: 'n1', tipo: 'negocio' as const };
const rango = { desde: '2026-11-19', hasta: '2026-11-20' };
function reserva(datos: Dato = {}): Dato {
  return {
    negocioId: 'n1',
    inicio: AHORA,
    estado: 'confirmada',
    clienteUid: 'c1',
    servicio: { id: 's1', nombre: 'Corte' },
    ...datos,
  };
}
function preparar(datos: Dato[] = [], zonaHoraria?: string) {
  const lecturas: { filtros: Filtro[]; campos: string[]; limite: number }[] =
    [];
  const comparable = (v: unknown): number | string =>
    v instanceof Date ? v.getTime() : typeof v === 'string' ? v : Number.NaN;
  function consulta(
    filtros: Filtro[] = [],
    campos: string[] = [],
    limite = Infinity,
  ) {
    return {
      where: (campo: string, operador: string, valor: unknown) =>
        consulta([...filtros, { campo, operador, valor }], campos, limite),
      select: (...seleccion: string[]) => consulta(filtros, seleccion, limite),
      limit: (maximo: number) => consulta(filtros, campos, maximo),
      get: async () => {
        lecturas.push({ filtros, campos, limite });
        const docs = datos
          .filter((d) =>
            filtros.every((f) => {
              if (f.operador === '==') return d[f.campo] === f.valor;
              if (f.operador === '>=')
                return comparable(d[f.campo]) >= comparable(f.valor);
              if (f.operador === '<')
                return comparable(d[f.campo]) < comparable(f.valor);
              throw new Error('Operador inesperado');
            }),
          )
          .slice(0, limite)
          .map((d) => ({
            data: () => Object.fromEntries(campos.map((c) => [c, d[c]])),
          }));
        return { docs };
      },
    };
  }
  const negocioLeido = vi.fn();
  const firebase = {
    firestore: () => ({
      collection: (nombre: string) => {
        if (nombre === 'reservas') return consulta();
        if (nombre === 'negocios')
          return {
            doc: (id: string) => ({
              get: async () => {
                negocioLeido(id);
                return { data: () => ({ zonaHoraria }) };
              },
            }),
          };
        throw new Error('Colección inesperada');
      },
    }),
  } as unknown as FirebaseService;
  return {
    servicio: new EstadisticasNegocioService(firebase),
    lecturas,
    negocioLeido,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());

describe('Estadísticas del negocio (BE#91)', () => {
  const sembradas = () => [
    reserva({ estado: 'pendiente', venceEn: new Date('2026-11-20T05:31:00Z') }),
    reserva({ estado: 'pendiente', venceEn: AHORA }),
    reserva({ estado: 'confirmada' }),
    reserva({ estado: 'rechazada' }),
    reserva({ estado: 'rechazada_vencimiento' }),
    reserva({ estado: 'cancelada', canceladaPor: 'cliente' }),
    reserva({ estado: 'cancelada', canceladaPor: 'negocio' }),
    reserva({ estado: 'cancelada' }),
    reserva({ estado: 'completada' }),
    reserva({ estado: 'completada' }),
    reserva({ estado: 'completada', clienteUid: 'c2' }),
    reserva({ negocioId: 'n2' }),
  ];
  it('C1: total incluye todos los estados y solo el negocio propio', async () => {
    const { servicio, negocioLeido } = preparar(sembradas());
    expect((await servicio.obtener(usuario, rango)).totalReservas).toBe(11);
    negocioLeido.mock.calls.forEach((args) => expect(args).toEqual(['n1']));
    expect(
      (await servicio.obtener({ uid: 'n2', tipo: 'negocio' }, rango))
        .totalReservas,
    ).toBe(1);
  });
  it('C1: cada estado tiene su contador', async () => {
    expect(
      (await preparar(sembradas()).servicio.obtener(usuario, rango)).porEstado,
    ).toEqual({
      pendiente: 1,
      confirmada: 1,
      rechazada: 1,
      rechazadaVencimiento: 2,
      cancelada: 3,
      completada: 3,
    });
  });
  it('C1: cancelaciones distinguen autor y omiten las antiguas sin autor', async () => {
    expect(
      (await preparar(sembradas()).servicio.obtener(usuario, rango))
        .cancelaciones,
    ).toEqual({ porCliente: 1, porNegocio: 1 });
  });
  it('C1: clientes atendidos son distintos y solo con Completadas', async () => {
    const datos = [
      ...sembradas(),
      reserva({ clienteUid: 'c3' }),
      reserva({ estado: 'completada', clienteUid: '' }),
    ];
    expect(
      (await preparar(datos).servicio.obtener(usuario, rango))
        .clientesAtendidos,
    ).toBe(2);
  });
  it('C1: top solo cuenta estados activos/completados; usa nombre más reciente, desempata y limita a cinco', async () => {
    const datos = [
      reserva({
        inicio: new Date('2026-11-19T07:00:00Z'),
        servicio: { id: 's1', nombre: 'Viejo' },
      }),
      reserva({
        estado: 'completada',
        servicio: { id: 's1', nombre: 'Nuevo' },
      }),
      reserva({
        estado: 'pendiente',
        venceEn: new Date('2026-11-20T05:31:00Z'),
        servicio: { id: 's1', nombre: 'Nuevo' },
      }),
      ...['Zeta', 'Beta', 'Alfa', 'Delta', 'Eco', 'Gamma'].map((nombre) =>
        reserva({ servicio: { id: nombre, nombre } }),
      ),
      ...['rechazada', 'cancelada', 'rechazada_vencimiento'].map((estado) =>
        reserva({
          estado,
          servicio: { id: 's1', nombre: 'Viejo' },
          inicio: new Date('2026-11-19T06:00:00Z'),
        }),
      ),
      reserva({
        estado: 'pendiente',
        venceEn: AHORA,
        servicio: { id: 'vencida', nombre: 'Vencida' },
      }),
      reserva({ servicio: { id: '', nombre: 'Sin id' } }),
    ];
    expect(
      (await preparar(datos).servicio.obtener(usuario, rango))
        .serviciosMasReservados,
    ).toEqual([
      { servicioId: 's1', nombre: 'Nuevo', reservas: 3 },
      ...['Alfa', 'Beta', 'Delta', 'Eco'].map((nombre) => ({
        servicioId: nombre,
        nombre,
        reservas: 1,
      })),
    ]);
  });
  it('C1: porDia cuenta todos los estados y suma el total', async () => {
    const resultado = await preparar(sembradas()).servicio.obtener(
      usuario,
      rango,
    );
    expect(resultado.porDia).toEqual([
      { fecha: '2026-11-19', reservas: 11 },
      { fecha: '2026-11-20', reservas: 0 },
    ]);
    expect(resultado.porDia.reduce((s, d) => s + d.reservas, 0)).toBe(
      resultado.totalReservas,
    );
  });
  it('C2: venceEn anterior o igual a ahora ya está vencida; un milisegundo posterior sigue pendiente', async () => {
    const datos = [-1, 0, 1].map((ms) =>
      reserva({ estado: 'pendiente', venceEn: new Date(AHORA.getTime() + ms) }),
    );
    expect(
      (await preparar(datos).servicio.obtener(usuario, rango)).porEstado,
    ).toMatchObject({ pendiente: 1, rechazadaVencimiento: 2 });
  });
  it.each([undefined, 'America/Mexico_City'])(
    'C3: últimos 30 días a las 23:30 de México, zona %s',
    async (zona) => {
      const resultado = await preparar([], zona).servicio.obtener(usuario);
      expect(resultado.periodo).toEqual({
        desde: '2026-10-21',
        hasta: '2026-11-19',
      });
      expect(resultado.porDia).toHaveLength(30);
    },
  );
  it('C3: ambos extremos locales incluidos, exterior excluido y porDia al día local a las 23:30', async () => {
    const datos = [
      '2026-11-19T05:59:59.999Z',
      '2026-11-19T06:00:00Z',
      '2026-11-20T05:59:59.999Z',
      '2026-11-20T06:00:00Z',
      '2026-11-21T05:59:59.999Z',
      '2026-11-21T06:00:00Z',
    ].map((inicio) => reserva({ inicio: new Date(inicio) }));
    const resultado = await preparar(datos).servicio.obtener(usuario, rango);
    expect(resultado.totalReservas).toBe(4);
    expect(resultado.porDia).toEqual([
      { fecha: '2026-11-19', reservas: 2 },
      { fecha: '2026-11-20', reservas: 2 },
    ]);
  });
  it('C3: usa la zona del negocio cuando difiere de México', async () => {
    const resultado = await preparar(
      [reserva()],
      'Asia/Tokyo',
    ).servicio.obtener(usuario);
    expect(resultado.periodo).toEqual({
      desde: '2026-10-22',
      hasta: '2026-11-20',
    });
    expect(resultado.porDia.at(-1)).toEqual({
      fecha: '2026-11-20',
      reservas: 1,
    });
  });
  it.each([
    [
      { desde: '2026-02-30' },
      'La fecha desde no es una fecha válida (AAAA-MM-DD).',
    ],
    [
      { hasta: '19/11/2026' },
      'La fecha hasta no es una fecha válida (AAAA-MM-DD).',
    ],
    [
      { desde: '', hasta: '2026-11-19' },
      'La fecha desde no es una fecha válida (AAAA-MM-DD).',
    ],
    [
      { desde: '2026-11-20', hasta: '2026-11-19' },
      'La fecha hasta no puede ser anterior a la fecha desde.',
    ],
    [
      { desde: '2024-01-01', hasta: '2025-01-01' },
      'El periodo no puede pasar de 366 días.',
    ],
  ])(
    'C4: rechaza %j con 400 en español antes de leer reservas',
    async (filtro, mensaje) => {
      const { servicio, lecturas } = preparar();
      await expect(servicio.obtener(usuario, filtro)).rejects.toThrow(mensaje);
      await expect(servicio.obtener(usuario, filtro)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(lecturas).toHaveLength(0);
    },
  );
  it('C4: acepta 366 días bisiestos, fechas futuras y parámetros individuales', async () => {
    const { servicio } = preparar();
    expect(
      (
        await servicio.obtener(usuario, {
          desde: '2024-01-01',
          hasta: '2024-12-31',
        })
      ).porDia,
    ).toHaveLength(366);
    expect(
      (
        await servicio.obtener(usuario, {
          desde: '2030-01-01',
          hasta: '2030-01-01',
        })
      ).porDia,
    ).toHaveLength(1);
    expect(
      (await servicio.obtener(usuario, { desde: '2026-11-01' })).periodo.hasta,
    ).toBe('2026-11-19');
    expect(
      (await servicio.obtener(usuario, { hasta: '2026-11-01' })).periodo.desde,
    ).toBe('2026-10-21');
  });
  it('C5: 10000 permitidas, 10001 rechazadas con mensaje de acortar', async () => {
    expect(
      (
        await preparar(
          Array.from({ length: 10000 }, () => reserva()),
        ).servicio.obtener(usuario, rango)
      ).totalReservas,
    ).toBe(10000);
    await expect(
      preparar(Array.from({ length: 10002 }, () => reserva())).servicio.obtener(
        usuario,
        rango,
      ),
    ).rejects.toThrow(
      'El periodo tiene demasiadas reservas. Acórtalo e inténtalo de nuevo.',
    );
  });
  it('C5: una única consulta proyectada con límite 10001 e índice existente', async () => {
    const { servicio, lecturas } = preparar();
    await servicio.obtener(usuario, rango);
    expect(lecturas).toEqual([
      {
        filtros: [
          { campo: 'negocioId', operador: '==', valor: 'n1' },
          {
            campo: 'inicio',
            operador: '>=',
            valor: new Date('2026-11-19T06:00:00Z'),
          },
          {
            campo: 'inicio',
            operador: '<',
            valor: new Date('2026-11-21T06:00:00Z'),
          },
        ],
        campos: [
          'inicio',
          'estado',
          'venceEn',
          'canceladaPor',
          'clienteUid',
          'servicio',
        ],
        limite: 10001,
      },
    ]);
  });
  it('C7: sin reservas recibe ceros, listas vacías y todos los días con cero', async () => {
    expect(await preparar().servicio.obtener(usuario, rango)).toEqual({
      periodo: rango,
      totalReservas: 0,
      porEstado: {
        pendiente: 0,
        confirmada: 0,
        rechazada: 0,
        rechazadaVencimiento: 0,
        cancelada: 0,
        completada: 0,
      },
      cancelaciones: { porCliente: 0, porNegocio: 0 },
      clientesAtendidos: 0,
      serviciosMasReservados: [],
      porDia: [
        { fecha: '2026-11-19', reservas: 0 },
        { fecha: '2026-11-20', reservas: 0 },
      ],
    });
  });
  it('401 sin usuario, sin leer Firestore', async () => {
    const { servicio, negocioLeido } = preparar();
    await expect(servicio.obtener(undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(negocioLeido).not.toHaveBeenCalled();
  });
});
