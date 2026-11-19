import { UnauthorizedException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { ResumenNegocioService } from './resumen-negocio.service.js';

type Dato = Record<string, unknown>;

interface DocumentoFalso {
  id: string;
  exists: boolean;
  data: () => Dato | undefined;
}

interface Filtro {
  campo: string;
  operador: string;
  valor: unknown;
}

/** Lectura hecha sobre una colección: lo que se pidió y cómo. */
interface Lectura {
  coleccion: string;
  tipo: 'get' | 'count';
  filtros: Filtro[];
  limite?: number;
  campos?: string[];
}

// Ahora: 19/11/2026 12:00 en México (UTC-6, sin horario de verano).
const AHORA = new Date('2026-11-19T18:00:00.000Z');
const n1: UsuarioAutenticado = { uid: 'n1', tipo: 'negocio' };
const n2: UsuarioAutenticado = { uid: 'n2', tipo: 'negocio' };

function documento(id: string, datos: Dato): DocumentoFalso {
  return { id, exists: true, data: () => datos };
}

function enMinutos(minutos: number): Date {
  return new Date(AHORA.getTime() + minutos * 60 * 1000);
}

/** Reserva de prueba: por defecto una Confirmada de n1, dentro de 2 horas. */
function reserva(id: string, datos: Dato = {}): DocumentoFalso {
  const inicio = (datos.inicio as Date | undefined) ?? enMinutos(120);
  return documento(id, {
    negocioId: 'n1',
    folio: `SRV-${id.toUpperCase()}`,
    estado: 'confirmada',
    inicio,
    fin: new Date(inicio.getTime() + 60 * 60 * 1000),
    servicio: { id: 'srv-1', nombre: 'Corte de cabello', precio: 150 },
    clienteUid: 'c1',
    ...datos,
  });
}

function comparable(valor: unknown): number | string {
  if (valor instanceof Date) return valor.getTime();
  if (typeof valor === 'number' || typeof valor === 'string') return valor;
  return Number.NaN;
}

function cumple(datos: Dato, { campo, operador, valor }: Filtro): boolean {
  const actual = datos[campo];
  const a = comparable(actual);
  const b = comparable(valor);
  switch (operador) {
    case '==':
      return actual === valor;
    case 'in':
      return Array.isArray(valor) && valor.includes(actual);
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case '<':
      return a < b;
    default:
      throw new Error(`Operador no soportado en la prueba: ${operador}`);
  }
}

function crearConsulta(
  coleccion: string,
  documentos: DocumentoFalso[],
  lecturas: Lectura[],
  estado: {
    filtros: Filtro[];
    orden?: string;
    limite?: number;
    campos?: string[];
  } = { filtros: [] },
) {
  const construir = (parcial: Partial<typeof estado>) =>
    crearConsulta(coleccion, documentos, lecturas, { ...estado, ...parcial });
  const resultado = () => {
    let docs = documentos.filter((doc) =>
      estado.filtros.every((filtro) => cumple(doc.data() ?? {}, filtro)),
    );
    if (estado.orden) {
      const campo = estado.orden;
      docs = [...docs].sort(
        (x, y) =>
          (comparable(x.data()?.[campo]) as number) -
          (comparable(y.data()?.[campo]) as number),
      );
    }
    return estado.limite === undefined ? docs : docs.slice(0, estado.limite);
  };

  return {
    where(campo: string, operador: string, valor: unknown) {
      return construir({
        filtros: [...estado.filtros, { campo, operador, valor }],
      });
    },
    orderBy(campo: string) {
      return construir({ orden: campo });
    },
    limit(limite: number) {
      return construir({ limite });
    },
    select(...campos: string[]) {
      return construir({ campos });
    },
    count() {
      return {
        async get() {
          lecturas.push({
            coleccion,
            tipo: 'count',
            filtros: estado.filtros,
            limite: estado.limite,
          });
          const total = resultado().length;
          return { data: () => ({ count: total }) };
        },
      };
    },
    async get() {
      lecturas.push({
        coleccion,
        tipo: 'get',
        filtros: estado.filtros,
        limite: estado.limite,
        campos: estado.campos,
      });
      return { docs: resultado() };
    },
  };
}

interface Datos {
  reservas?: DocumentoFalso[];
  usuarios?: Record<string, Dato>;
  negocios?: Record<string, Dato>;
  servicios?: Record<string, DocumentoFalso[]>;
}

function preparar(datos: Datos = {}) {
  const lecturas: Lectura[] = [];
  const usuarios = Object.entries(
    datos.usuarios ?? { c1: { nombre: 'Juan Pérez' } },
  ).map(([id, d]) => documento(id, d));
  const negocios = datos.negocios ?? {
    n1: { zonaHoraria: 'America/Mexico_City' },
  };
  const doc = (lista: DocumentoFalso[], id: string) => ({
    async get() {
      return (
        lista.find((d) => d.id === id) ?? {
          id,
          exists: false,
          data: () => undefined,
        }
      );
    },
  });

  const db = {
    collection: vi.fn((nombre: string) => {
      if (nombre === 'reservas') {
        return crearConsulta('reservas', datos.reservas ?? [], lecturas);
      }
      if (nombre === 'usuarios') {
        return { doc: (id: string) => doc(usuarios, id) };
      }
      if (nombre === 'negocios') {
        return {
          doc: (id: string) => ({
            ...doc(
              Object.entries(negocios).map(([i, d]) => documento(i, d)),
              id,
            ),
            collection: (sub: string) =>
              crearConsulta(
                `negocios/${id}/${sub}`,
                datos.servicios?.[id] ?? [],
                lecturas,
              ),
          }),
        };
      }
      throw new Error(`Colección inesperada: ${nombre}`);
    }),
  };
  const servicio = new ResumenNegocioService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { servicio, lecturas };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ResumenNegocioService (T14, BE#89)', () => {
  it('401 si falta el usuario autenticado', async () => {
    const { servicio } = preparar();
    await expect(servicio.obtener(undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  describe('C1: cada número del resumen', () => {
    it('pendientes cuenta las Pendientes vigentes del negocio', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('p1', { estado: 'pendiente', venceEn: enMinutos(30) }),
          reserva('p2', { estado: 'pendiente', venceEn: enMinutos(90) }),
          reserva('c1', { estado: 'confirmada' }),
          reserva('r1', { estado: 'rechazada', venceEn: enMinutos(30) }),
        ],
      });

      expect((await servicio.obtener(n1)).pendientes).toBe(2);
    });

    it('hoy cuenta Confirmadas y Completadas del día, también las ya pasadas', async () => {
      const { servicio } = preparar({
        reservas: [
          // 08:00 de hoy en México: ya pasó, pero es de hoy.
          reserva('pasada', {
            estado: 'completada',
            inicio: new Date('2026-11-19T14:00:00.000Z'),
          }),
          reserva('tarde', { inicio: new Date('2026-11-19T22:00:00.000Z') }),
          reserva('pend', {
            estado: 'pendiente',
            venceEn: enMinutos(30),
            inicio: new Date('2026-11-19T22:00:00.000Z'),
          }),
          reserva('cancelada', {
            estado: 'cancelada',
            inicio: new Date('2026-11-19T22:00:00.000Z'),
          }),
          reserva('manana', { inicio: new Date('2026-11-20T18:00:00.000Z') }),
        ],
      });

      expect((await servicio.obtener(n1)).hoy).toBe(2);
    });

    it('proximos7Dias cuenta Confirmadas desde ahora hasta 7 días después', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('antes', { inicio: enMinutos(-60) }),
          reserva('hoy', { inicio: enMinutos(60) }),
          reserva('dia6', { inicio: enMinutos(6 * 24 * 60) }),
          reserva('completada', {
            estado: 'completada',
            inicio: enMinutos(60),
          }),
          reserva('dia8', { inicio: enMinutos(8 * 24 * 60) }),
        ],
      });

      expect((await servicio.obtener(n1)).proximos7Dias).toBe(2);
    });

    it('serviciosPublicados cuenta solo los servicios activos del negocio', async () => {
      const { servicio } = preparar({
        servicios: {
          n1: [
            documento('s1', { activo: true }),
            documento('s2', { activo: true }),
            documento('s3', { activo: false }),
          ],
          n2: [documento('s4', { activo: true })],
        },
      });

      expect((await servicio.obtener(n1)).serviciosPublicados).toBe(2);
    });

    it('clientesAtendidos cuenta clientes distintos con reservas Completadas (RN-51)', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('a', { estado: 'completada', clienteUid: 'c1' }),
          reserva('b', { estado: 'completada', clienteUid: 'c1' }),
          reserva('c', { estado: 'completada', clienteUid: 'c2' }),
          reserva('d', { estado: 'confirmada', clienteUid: 'c3' }),
        ],
      });

      expect((await servicio.obtener(n1)).clientesAtendidos).toBe(2);
    });

    it('proximas devuelve 5 Confirmadas futuras por inicio con cliente y servicio', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('r6', { inicio: enMinutos(600) }),
          reserva('r1', { inicio: enMinutos(60), clienteUid: 'c2' }),
          reserva('r3', { inicio: enMinutos(300) }),
          reserva('pasada', { inicio: enMinutos(-30) }),
          reserva('r2', { inicio: enMinutos(120) }),
          reserva('pend', {
            estado: 'pendiente',
            venceEn: enMinutos(30),
            inicio: enMinutos(90),
          }),
          reserva('r5', { inicio: enMinutos(500) }),
          reserva('r4', { inicio: enMinutos(400) }),
        ],
        usuarios: {
          c1: { nombre: 'Juan Pérez' },
          c2: { nombre: 'Ana López' },
        },
      });

      const { proximas } = await servicio.obtener(n1);

      expect(proximas.map((p) => p.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
      expect(proximas[0]).toEqual({
        id: 'r1',
        folio: 'SRV-R1',
        clienteNombre: 'Ana López',
        servicioNombre: 'Corte de cabello',
        inicio: '2026-11-19T19:00:00.000Z',
        fin: '2026-11-19T20:00:00.000Z',
      });
    });

    it('proximas conserva la cita con clienteNombre vacío si el cliente no existe en usuarios', async () => {
      const { servicio } = preparar({
        reservas: [reserva('sin-cliente', { clienteUid: 'ausente' })],
        usuarios: {},
      });

      await expect(servicio.obtener(n1)).resolves.toMatchObject({
        proximas: [
          {
            id: 'sin-cliente',
            folio: 'SRV-SIN-CLIENTE',
            clienteNombre: '',
            servicioNombre: 'Corte de cabello',
            inicio: '2026-11-19T20:00:00.000Z',
            fin: '2026-11-19T21:00:00.000Z',
          },
        ],
      });
    });

    it('generadoEn es el momento del cálculo en ISO 8601 UTC', async () => {
      const { servicio } = preparar();
      expect((await servicio.obtener(n1)).generadoEn).toBe(
        '2026-11-19T18:00:00.000Z',
      );
    });
  });

  it('C2: una Pendiente con venceEn pasado no cuenta aunque siga guardada como pendiente (RN-48)', async () => {
    const { servicio } = preparar({
      reservas: [
        reserva('vencida', { estado: 'pendiente', venceEn: enMinutos(-1) }),
        reserva('justo', { estado: 'pendiente', venceEn: AHORA }),
        reserva('vigente', { estado: 'pendiente', venceEn: enMinutos(1) }),
      ],
    });

    expect((await servicio.obtener(n1)).pendientes).toBe(1);
  });

  describe('C3: hora de México', () => {
    describe.each([
      {
        caso: 'zona explícita',
        negocio: { zonaHoraria: 'America/Mexico_City' },
      },
      { caso: 'zona por omisión', negocio: {} },
    ])('a las 23:30 de México con $caso', ({ negocio }) => {
      it.each([
        {
          caso: 'incluye el 19/11 a las 14:00',
          inicio: '2026-11-19T20:00:00.000Z',
          hoy: 1,
        },
        {
          caso: 'excluye el 20/11 a las 00:30',
          inicio: '2026-11-20T06:30:00.000Z',
          hoy: 0,
        },
      ])('$caso', async ({ inicio, hoy }) => {
        // En UTC ya es 20/11, pero en México sigue siendo 19/11.
        vi.setSystemTime(new Date('2026-11-20T05:30:00.000Z'));
        const { servicio } = preparar({
          negocios: { n1: negocio },
          reservas: [
            reserva('completada', {
              estado: 'completada',
              inicio: new Date(inicio),
            }),
          ],
        });

        expect((await servicio.obtener(n1)).hoy).toBe(hoy);
      });
    });

    it('una reserva a las 23:30 de hoy (05:30Z de mañana) cuenta hoy', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('noche', { inicio: new Date('2026-11-20T05:30:00.000Z') }),
          // 00:00 de mañana en México: ya no es hoy.
          reserva('medianoche', {
            inicio: new Date('2026-11-20T06:00:00.000Z'),
          }),
          // 00:00 de hoy en México: sí es hoy.
          reserva('inicio-dia', {
            estado: 'completada',
            inicio: new Date('2026-11-19T06:00:00.000Z'),
          }),
        ],
      });

      expect((await servicio.obtener(n1)).hoy).toBe(2);
    });

    it('una reserva a las 23:59 de ayer (05:59Z de hoy) no cuenta hoy', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('ayer', {
            estado: 'completada',
            inicio: new Date('2026-11-19T05:59:00.000Z'),
          }),
        ],
      });

      expect((await servicio.obtener(n1)).hoy).toBe(0);
    });

    it('una reserva justo en ahora + 7 días queda fuera de proximos7Dias', async () => {
      const { servicio } = preparar({
        reservas: [
          reserva('limite', { inicio: enMinutos(7 * 24 * 60) }),
          reserva('antes-limite', { inicio: enMinutos(7 * 24 * 60 - 1) }),
        ],
      });

      expect((await servicio.obtener(n1)).proximos7Dias).toBe(1);
    });

    it('sin zona horaria guardada usa America/Mexico_City', async () => {
      const { servicio } = preparar({
        negocios: { n1: {} },
        reservas: [
          reserva('noche', { inicio: new Date('2026-11-20T05:30:00.000Z') }),
        ],
      });

      expect((await servicio.obtener(n1)).hoy).toBe(1);
    });
  });

  it('C4: un negocio sin reservas ni servicios recibe ceros y listas vacías', async () => {
    const { servicio } = preparar({ negocios: {}, usuarios: {} });

    expect(await servicio.obtener(n1)).toEqual({
      pendientes: 0,
      hoy: 0,
      proximos7Dias: 0,
      serviciosPublicados: 0,
      clientesAtendidos: 0,
      proximas: [],
      generadoEn: '2026-11-19T18:00:00.000Z',
    });
  });

  it('C5: un negocio no ve números de otro negocio (RN-46)', async () => {
    const reservasN2 = [
      reserva('x1', {
        negocioId: 'n2',
        estado: 'pendiente',
        venceEn: enMinutos(30),
      }),
      reserva('x2', { negocioId: 'n2' }),
      reserva('x3', { negocioId: 'n2', estado: 'completada' }),
    ];
    const { servicio } = preparar({
      reservas: reservasN2,
      servicios: { n2: [documento('s1', { activo: true })] },
    });

    const propio = await servicio.obtener(n1);
    const ajeno = await servicio.obtener(n2);

    expect(propio).toMatchObject({
      pendientes: 0,
      hoy: 0,
      proximos7Dias: 0,
      serviciosPublicados: 0,
      clientesAtendidos: 0,
      proximas: [],
    });
    expect(ajeno).toMatchObject({
      pendientes: 1,
      hoy: 2,
      proximos7Dias: 1,
      serviciosPublicados: 1,
      clientesAtendidos: 1,
    });
    expect(ajeno.proximas.map((p) => p.id)).toEqual(['x2']);
  });

  it('C6: no lee todas las reservas del negocio', async () => {
    const { servicio, lecturas } = preparar({
      reservas: [reserva('r1'), reserva('r2', { estado: 'completada' })],
    });

    await servicio.obtener(n1);

    const deReservas = lecturas.filter((l) => l.coleccion === 'reservas');
    expect(deReservas).not.toHaveLength(0);
    for (const lectura of deReservas) {
      const campos = lectura.filtros.map((f) => f.campo);
      // Toda lectura va acotada al negocio del token y a un estado.
      expect(campos).toContain('negocioId');
      expect(campos).toContain('estado');
    }
    const documentos = deReservas.filter((l) => l.tipo === 'get');
    // Lecturas de documentos: las próximas con limit 5 y, para contar
    // clientes distintos, solo las Completadas con solo clienteUid (D3).
    expect(documentos).toHaveLength(2);
    expect(documentos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ limite: 5 }),
        expect.objectContaining({
          campos: ['clienteUid'],
          filtros: expect.arrayContaining([
            { campo: 'estado', operador: '==', valor: 'completada' },
          ]),
        }),
      ]),
    );
  });
});
