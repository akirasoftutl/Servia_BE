import { direccion } from '../negocios/direccion.fixture.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import type { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import {
  DIAS_HORARIO,
  type HorarioSemanal,
} from '../negocios/horario-tiempo.util.js';
import type { ListarReservasNegocioDto } from './dto/listar-reservas-negocio.dto.js';
import type { RechazarReservaDto } from './dto/rechazar-reserva.dto.js';
import { ReservasNegocioService } from './reservas-negocio.service.js';

type Dato = Record<string, unknown>;

interface DocumentoFalso {
  id: string;
  exists: boolean;
  data: () => Dato | undefined;
}

const usuario: UsuarioAutenticado = { uid: 'n1', tipo: 'negocio' };

function documento(id: string, datos: Dato): DocumentoFalso {
  return { id, exists: true, data: () => datos };
}

/**
 * Reserva de prueba. Por defecto es una Confirmada del negocio n1 con cliente
 * c1 y un servicio snapshot.
 */
function reserva(id: string, datos: Dato = {}): DocumentoFalso {
  return documento(id, {
    negocioId: 'n1',
    folio: `SRV-${id.toUpperCase()}`,
    estado: 'confirmada',
    inicio: new Date('2026-11-02T15:00:00.000Z'),
    fin: new Date('2026-11-02T16:00:00.000Z'),
    servicio: {
      id: 'srv-1',
      nombre: 'Corte de cabello',
      precio: 150,
      duracionMin: 60,
    },
    clienteUid: 'c1',
    ...datos,
  });
}

function dto(overrides: Partial<ListarReservasNegocioDto> = {}) {
  return { limite: 20, ...overrides } as ListarReservasNegocioDto;
}

function comparable(valor: unknown): number | string {
  if (valor instanceof Date) {
    return valor.getTime();
  }
  if (
    typeof valor === 'object' &&
    valor !== null &&
    'toDate' in valor &&
    typeof (valor as { toDate?: unknown }).toDate === 'function'
  ) {
    return (valor as { toDate: () => Date }).toDate().getTime();
  }
  if (typeof valor === 'number' || typeof valor === 'string') {
    return valor;
  }
  return 0;
}

function comparar(a: unknown, b: unknown): number {
  const va = comparable(a);
  const vb = comparable(b);
  return va < vb ? -1 : va > vb ? 1 : 0;
}

interface Filtro {
  campo: string;
  operador: string;
  valor: unknown;
}

interface EstadoConsulta {
  filtros: Filtro[];
  orden: { campo: string; direccion: 'asc' | 'desc' }[];
  despues?: unknown[];
  limite?: number;
}

function seleccionar(
  documentos: DocumentoFalso[],
  filtros: Filtro[],
): DocumentoFalso[] {
  return documentos.filter((documento) => {
    const datos = documento.data() ?? {};
    return filtros.every(({ campo, operador, valor }) => {
      const actual = datos[campo];
      if (operador === '==') {
        return actual === valor;
      }
      if (operador === 'in') {
        return Array.isArray(valor) && valor.includes(actual);
      }
      if (operador === '>=') {
        return comparar(actual, valor) >= 0;
      }
      if (operador === '<') {
        return comparar(actual, valor) < 0;
      }
      return false;
    });
  });
}

function crearConsulta(
  documentos: DocumentoFalso[],
  estado: EstadoConsulta = { filtros: [], orden: [] },
) {
  const construir = (parcial: Partial<EstadoConsulta>) =>
    crearConsulta(documentos, { ...estado, ...parcial });

  return {
    where(campo: string, operador: string, valor: unknown) {
      return construir({
        filtros: [...estado.filtros, { campo, operador, valor }],
      });
    },
    orderBy(
      campo: string | { toString(): string },
      direccion: 'asc' | 'desc' = 'asc',
    ) {
      return construir({
        orden: [...estado.orden, { campo: String(campo), direccion }],
      });
    },
    startAfter(...valores: unknown[]) {
      return construir({ despues: valores });
    },
    limit(cantidad: number) {
      return construir({ limite: cantidad });
    },
    async get() {
      let resultado = seleccionar(documentos, estado.filtros);
      const clave = (doc: DocumentoFalso, campo: string) =>
        campo === '__name__' ? doc.id : doc.data()?.[campo];
      const compararClaves = (doc: DocumentoFalso, valores: unknown[]) => {
        for (const [indice, { campo, direccion }] of estado.orden.entries()) {
          const orden = comparar(clave(doc, campo), valores[indice]);
          if (orden) return orden * (direccion === 'desc' ? -1 : 1);
        }
        return 0;
      };
      resultado = [...resultado].sort((a, b) =>
        compararClaves(
          a,
          estado.orden.map(({ campo }) => clave(b, campo)),
        ),
      );
      if (estado.despues) {
        const primero = estado.despues[0];
        const valores =
          primero && typeof primero === 'object' && 'data' in primero
            ? estado.orden.map(({ campo }) =>
                clave(primero as DocumentoFalso, campo),
              )
            : estado.despues;
        resultado = resultado.filter((doc) => compararClaves(doc, valores) > 0);
      }
      if (estado.limite !== undefined) {
        resultado = resultado.slice(0, estado.limite);
      }
      return { docs: resultado };
    },
    doc(id: string) {
      return {
        async get() {
          return (
            documentos.find((documento) => documento.id === id) ?? {
              id,
              exists: false,
              data: () => undefined,
            }
          );
        },
      };
    },
  };
}

function preparar(
  reservas: DocumentoFalso[],
  usuarios: Record<string, Dato> = {
    c1: { nombre: 'Juan Pérez', telefono: '4771234567' },
  },
  zonaHoraria = 'America/Mexico_City',
) {
  const colecciones: Record<string, DocumentoFalso[]> = {
    reservas,
    usuarios: Object.entries(usuarios).map(([id, datos]) =>
      documento(id, datos),
    ),
    negocios: [documento('n1', { zonaHoraria, direccion: { ...direccion } })],
  };
  const db = {
    collection: vi.fn((nombre: string) =>
      crearConsulta(colecciones[nombre] ?? []),
    ),
  };
  const servicio = new ReservasNegocioService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { servicio, db };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-02T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ReservasNegocioService (MVP-22)', () => {
  it('RN-46 solo devuelve reservas del negocio del token', async () => {
    const { servicio } = preparar([
      reserva('propia'),
      reserva('ajena', { negocioId: 'n2' }),
    ]);

    const resultado = await servicio.listar(usuario, dto());

    expect(resultado.items.map((item) => item.id)).toEqual(['propia']);
  });

  it('401 si falta el usuario autenticado', async () => {
    const { servicio } = preparar([]);
    await expect(servicio.listar(undefined, dto())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('incluye cliente, servicio, fecha, hora, estado y folio', async () => {
    const { servicio } = preparar([
      reserva('r1', {
        inicio: new Date('2026-11-02T15:00:00.000Z'),
        fin: new Date('2026-11-02T16:00:00.000Z'),
      }),
    ]);

    expect(await servicio.listar(usuario, dto())).toEqual({
      items: [
        {
          id: 'r1',
          folio: 'SRV-R1',
          estado: 'confirmada',
          inicio: '2026-11-02T15:00:00.000Z',
          fin: '2026-11-02T16:00:00.000Z',
          servicio: {
            id: 'srv-1',
            nombre: 'Corte de cabello',
            precio: 150,
            duracionMin: 60,
          },
          cliente: { nombre: 'Juan Pérez', telefono: '4771234567' },
          venceEn: null,
          segundosRestantes: null,
        },
      ],
      siguiente: null,
    });
  });

  it('tolera un cliente o servicio incompleto sin romper la respuesta', async () => {
    const { servicio } = preparar(
      [
        reserva('r1', {
          clienteUid: 'sin-perfil',
          servicio: { nombre: 123 },
        }),
      ],
      {},
    );

    const item = (await servicio.listar(usuario, dto())).items[0];
    // HU-C14: sin documento en usuarios, el cliente eliminó su cuenta.
    expect(item.cliente).toEqual({
      nombre: 'Cliente eliminado',
      telefono: null,
    });
    expect(item.servicio).toEqual({
      id: '',
      nombre: '',
      precio: null,
      duracionMin: null,
    });
  });

  it('pone las Pendientes primero y calcula venceEn y segundos restantes', async () => {
    const { servicio } = preparar([
      reserva('confirmada', {
        inicio: new Date('2026-11-02T14:00:00.000Z'),
      }),
      reserva('pendiente', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T18:00:00.000Z'),
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
    ]);

    const { items } = await servicio.listar(usuario, dto());

    expect(items.map((item) => item.id)).toEqual(['pendiente', 'confirmada']);
    expect(items[0]).toMatchObject({
      estado: 'pendiente',
      venceEn: '2026-11-02T12:30:00.000Z',
      segundosRestantes: 1800,
    });
  });

  it('devuelve una Pendiente vencida como rechazada_vencimiento', async () => {
    const { servicio } = preparar([
      reserva('vencida', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T18:00:00.000Z'),
        venceEn: new Date('2026-11-02T11:59:59.000Z'),
      }),
    ]);

    const item = (await servicio.listar(usuario, dto())).items[0];

    expect(item).toMatchObject({
      estado: 'rechazada_vencimiento',
      venceEn: '2026-11-02T11:59:59.000Z',
      segundosRestantes: 0,
    });
  });

  it('MVP-25: GET /reservas/negocio respalda a la tarea con una Pendiente vencida sin procesar', async () => {
    const { servicio } = preparar([
      reserva('sin-procesar', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T18:00:00.000Z'),
        venceEn: new Date('2026-11-02T11:59:59.000Z'),
      }),
    ]);

    const { items } = await servicio.listar(
      usuario,
      dto({ estado: 'pendiente' }),
    );

    // La tarea todavía no la tocó (el almacenamiento sigue en pendiente)…
    expect(items).toHaveLength(0);
    const todas = await servicio.listar(usuario, dto());
    expect(todas.items[0]).toMatchObject({
      id: 'sin-procesar',
      estado: 'rechazada_vencimiento',
    });
  });

  it('filtra por estado confirmada', async () => {
    const { servicio } = preparar([
      reserva('confirmada'),
      reserva('pendiente', { estado: 'pendiente' }),
      reserva('cancelada', { estado: 'cancelada' }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ estado: 'confirmada' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual(['confirmada']);
  });

  it('estado=pendiente excluye las Pendientes vencidas', async () => {
    const { servicio } = preparar([
      reserva('vigente', {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
      reserva('vencida', {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T11:00:00.000Z'),
      }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ estado: 'pendiente' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual(['vigente']);
    expect(resultado.items[0].estado).toBe('pendiente');
  });

  it('estado=rechazada_vencimiento incluye vencidas almacenadas y Pendientes vencidas', async () => {
    const { servicio } = preparar([
      reserva('almacenada', {
        estado: 'rechazada_vencimiento',
        venceEn: new Date('2026-11-01T11:00:00.000Z'),
      }),
      reserva('vencida', {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T11:00:00.000Z'),
      }),
      reserva('vigente', {
        estado: 'pendiente',
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ estado: 'rechazada_vencimiento' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual([
      'almacenada',
      'vencida',
    ]);
    expect(resultado.items.map((item) => item.estado)).toEqual([
      'rechazada_vencimiento',
      'rechazada_vencimiento',
    ]);
  });

  it('filtra desde y hasta como días locales inclusivos del negocio', async () => {
    const { servicio } = preparar([
      reserva('antes', { inicio: new Date('2026-11-02T05:59:59.000Z') }),
      reserva('primer-instante', {
        inicio: new Date('2026-11-02T06:00:00.000Z'),
      }),
      reserva('ultimo-instante', {
        inicio: new Date('2026-11-03T05:59:59.000Z'),
      }),
      reserva('despues', { inicio: new Date('2026-11-03T06:00:00.000Z') }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ desde: '2026-11-02', hasta: '2026-11-02' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual([
      'primer-instante',
      'ultimo-instante',
    ]);
  });

  it('rechaza fechas imposibles y rangos invertidos', async () => {
    const { servicio } = preparar([]);

    await expect(
      servicio.listar(usuario, dto({ desde: '2026-02-30' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.listar(
        usuario,
        dto({ desde: '2026-11-08', hasta: '2026-11-02' }),
      ),
    ).rejects.toMatchObject({
      message: 'La fecha hasta no puede ser anterior a la fecha desde.',
      status: 400,
    });
  });

  it('vista=proximas trae solo Confirmadas futuras ordenadas por inicio', async () => {
    const { servicio } = preparar([
      reserva('pasada', { inicio: new Date('2026-11-02T11:59:59.000Z') }),
      reserva('lejana', { inicio: new Date('2026-11-02T14:00:00.000Z') }),
      reserva('cercana', { inicio: new Date('2026-11-02T13:00:00.000Z') }),
      reserva('pendiente', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T12:30:00.000Z'),
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
      reserva('rechazada', {
        estado: 'rechazada',
        inicio: new Date('2026-11-02T12:45:00.000Z'),
      }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ vista: 'proximas' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual([
      'cercana',
      'lejana',
    ]);
    expect(resultado.items.every((item) => item.estado === 'confirmada')).toBe(
      true,
    );
  });

  it('vista=proximas respeta desde si es posterior a ahora', async () => {
    const { servicio } = preparar([
      reserva('antes-del-desde', {
        inicio: new Date('2026-11-03T13:00:00.000Z'),
      }),
      reserva('despues-del-desde', {
        inicio: new Date('2026-11-04T13:00:00.000Z'),
      }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ vista: 'proximas', desde: '2026-11-04' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual([
      'despues-del-desde',
    ]);
  });

  it('rechaza vista=proximas con un estado distinto de confirmada', async () => {
    const { servicio } = preparar([]);

    await expect(
      servicio.listar(usuario, dto({ vista: 'proximas', estado: 'pendiente' })),
    ).rejects.toMatchObject({
      message: 'La vista de próximas solo admite el estado confirmada.',
      status: 400,
    });
  });

  it('acepta vista=proximas junto con estado=confirmada', async () => {
    const { servicio } = preparar([
      reserva('futura', { inicio: new Date('2026-11-02T13:00:00.000Z') }),
    ]);

    const resultado = await servicio.listar(
      usuario,
      dto({ vista: 'proximas', estado: 'confirmada' }),
    );

    expect(resultado.items.map((item) => item.id)).toEqual(['futura']);
  });

  it('prioriza las Pendientes vigentes antes de paginar y conserva las vencidas en el resto', async () => {
    const { servicio } = preparar([
      reserva('vencida', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T13:00:00Z'),
        venceEn: new Date('2026-11-02T11:00:00Z'),
      }),
      reserva('vigente', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T14:00:00Z'),
        venceEn: new Date('2026-11-02T13:00:00Z'),
      }),
      reserva('confirmada', { inicio: new Date('2026-11-02T15:00:00Z') }),
    ]);
    const primera = await servicio.listar(usuario, dto({ limite: 1 }));
    expect(primera.items.map((item) => item.id)).toEqual(['vigente']);
    const segunda = await servicio.listar(
      usuario,
      dto({ limite: 1, cursor: primera.siguiente! }),
    );
    expect(segunda.items.map((item) => [item.id, item.estado])).toEqual([
      ['vencida', 'rechazada_vencimiento'],
    ]);
    const tercera = await servicio.listar(
      usuario,
      dto({ limite: 1, cursor: segunda.siguiente! }),
    );
    expect(tercera.items.map((item) => item.id)).toEqual(['confirmada']);
    expect(tercera.siguiente).toBeNull();
  });

  it.each(['confirmada', 'rechazada', 'eliminada', 'movida'])(
    'conserva la fase y las claves si la reserva cursor queda %s entre páginas',
    async (cambio) => {
      const datosP1 = {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T13:00:00Z'),
        venceEn: new Date('2026-11-02T12:30:00Z'),
      };
      const reservas = [
        reserva('p1', datosP1),
        reserva('p2', {
          estado: 'pendiente',
          inicio: new Date('2026-11-02T14:00:00Z'),
          venceEn: new Date('2026-11-02T12:30:00Z'),
        }),
        reserva('p3', {
          estado: 'pendiente',
          inicio: new Date('2026-11-02T14:00:00Z'),
          venceEn: new Date('2026-11-02T12:30:00Z'),
        }),
      ];
      const { servicio } = preparar(reservas);
      const primera = await servicio.listar(usuario, dto({ limite: 1 }));
      expect(primera.items.map((item) => item.id)).toEqual(['p1']);
      if (cambio === 'eliminada') reservas.splice(0, 1);
      else if (cambio === 'movida')
        reservas[0].data()!.inicio = new Date('2026-11-02T17:00:00Z');
      else reservas[0].data()!.estado = cambio;
      const segunda = await servicio.listar(
        usuario,
        dto({ limite: 1, cursor: primera.siguiente! }),
      );
      expect(segunda.items.map((item) => item.id)).toEqual(['p2']);
      expect(segunda.siguiente).not.toBeNull();
      const tercera = await servicio.listar(
        usuario,
        dto({ limite: 1, cursor: segunda.siguiente! }),
      );
      expect(tercera.items.map((item) => item.id)).toEqual(['p3']);
    },
  );

  it.each([
    'v1.no-es-json',
    `v1.${Buffer.from(JSON.stringify({ negocioId: 'n2', fase: 'pendiente', inicio: '2026-11-02T13:00:00Z', id: 'ajena' })).toString('base64url')}`,
    `v1.${Buffer.from(JSON.stringify({ negocioId: 'n1', fase: 'otra', inicio: 'invalido', id: 'p1' })).toString('base64url')}`,
  ])('rechaza un cursor opaco inválido o ajeno: %s', async (cursor) => {
    const { servicio } = preparar([]);
    await expect(servicio.listar(usuario, dto({ cursor }))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('pagina Pendientes y luego el resto sin duplicados ni huecos', async () => {
    const { servicio } = preparar([
      reserva('p1', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T13:00:00.000Z'),
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
      reserva('p2', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T14:00:00.000Z'),
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
      reserva('p3', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T15:00:00.000Z'),
        venceEn: new Date('2026-11-02T12:30:00.000Z'),
      }),
      reserva('c1', { inicio: new Date('2026-11-02T16:00:00.000Z') }),
      reserva('c2', { inicio: new Date('2026-11-02T17:00:00.000Z') }),
      reserva('c3', { inicio: new Date('2026-11-02T18:00:00.000Z') }),
    ]);

    const primera = await servicio.listar(usuario, dto({ limite: 2 }));
    expect(primera.items.map((item) => item.id)).toEqual(['p1', 'p2']);
    expect(primera.siguiente).toMatch(/^v1\./);

    const segunda = await servicio.listar(
      usuario,
      dto({ limite: 2, cursor: primera.siguiente! }),
    );
    expect(segunda.items.map((item) => item.id)).toEqual(['p3', 'c1']);
    expect(segunda.siguiente).toMatch(/^v1\./);

    const tercera = await servicio.listar(
      usuario,
      dto({ limite: 2, cursor: segunda.siguiente! }),
    );
    expect(tercera.items.map((item) => item.id)).toEqual(['c2', 'c3']);
    expect(tercera.siguiente).toBeNull();
  });

  it('pagina un filtro por estado que descarta Pendientes vencidas', async () => {
    const { servicio } = preparar([
      reserva('vencida1', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T13:00:00.000Z'),
        venceEn: new Date('2026-11-02T10:00:00.000Z'),
      }),
      reserva('vigente1', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T14:00:00.000Z'),
        venceEn: new Date('2026-11-02T13:00:00.000Z'),
      }),
      reserva('vigente2', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T15:00:00.000Z'),
        venceEn: new Date('2026-11-02T13:00:00.000Z'),
      }),
    ]);

    const primera = await servicio.listar(
      usuario,
      dto({ limite: 1, estado: 'pendiente' }),
    );
    expect(primera.items.map((item) => item.id)).toEqual(['vigente1']);
    expect(primera.siguiente).toBe('vigente1');

    const segunda = await servicio.listar(
      usuario,
      dto({
        limite: 1,
        estado: 'pendiente',
        cursor: primera.siguiente!,
      }),
    );
    expect(segunda.items.map((item) => item.id)).toEqual(['vigente2']);
    expect(segunda.siguiente).toBeNull();
  });

  it('pagina la vista de próximas con cursor', async () => {
    const { servicio } = preparar([
      reserva('c1', { inicio: new Date('2026-11-02T13:00:00.000Z') }),
      reserva('c2', { inicio: new Date('2026-11-02T14:00:00.000Z') }),
      reserva('c3', { inicio: new Date('2026-11-02T15:00:00.000Z') }),
    ]);

    const primera = await servicio.listar(
      usuario,
      dto({ limite: 2, vista: 'proximas' }),
    );
    expect(primera.items.map((item) => item.id)).toEqual(['c1', 'c2']);
    expect(primera.siguiente).toBe('c2');

    const segunda = await servicio.listar(
      usuario,
      dto({ limite: 2, vista: 'proximas', cursor: primera.siguiente! }),
    );
    expect(segunda.items.map((item) => item.id)).toEqual(['c3']);
    expect(segunda.siguiente).toBeNull();
  });

  it.each([
    ['inexistente', 'no-existe'],
    ['de otro negocio', 'ajena'],
  ])('rechaza un cursor %s', async (_caso, cursor) => {
    const { servicio } = preparar([reserva('ajena', { negocioId: 'n2' })]);

    await expect(servicio.listar(usuario, dto({ cursor }))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('no consulta la zona horaria si no hay fechas', async () => {
    const { servicio, db } = preparar([]);
    await servicio.listar(usuario, dto());
    expect(db.collection).not.toHaveBeenCalledWith('negocios');
  });
});
describe('obtenerDetalle (MVP-23)', () => {
  it('401 si falta el usuario autenticado', async () => {
    const { servicio } = preparar([]);
    await expect(
      servicio.obtenerDetalle(undefined, 'res-1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['con diagonal', 'res/123'],
    ['con diagonal intermedia', 'abc/def'],
  ])('400 «La reserva no es válida.» si el id es %s', async (_caso, id) => {
    const { servicio } = preparar([]);
    await expect(servicio.obtenerDetalle(usuario, id)).rejects.toThrow(
      new BadRequestException('La reserva no es válida.'),
    );
  });

  it('404 «Reserva no encontrada.» si la reserva no existe', async () => {
    const { servicio } = preparar([]);
    await expect(
      servicio.obtenerDetalle(usuario, 'inexistente'),
    ).rejects.toThrow(new NotFoundException('Reserva no encontrada.'));
  });

  it('404 «Reserva no encontrada.» si la reserva pertenece a otro negocio (RN-46)', async () => {
    // Control negativo: la reserva 'ajena' existe en Firestore y contiene datos válidos,
    // pero su negocioId es 'n2'. La prueba falla si se omite la validación de negocioId !== usuario.uid.
    const { servicio } = preparar([
      reserva('ajena', {
        negocioId: 'n2',
        folio: 'SRV-AJENA1',
        estado: 'confirmada',
        clienteUid: 'c1',
      }),
    ]);

    await expect(servicio.obtenerDetalle(usuario, 'ajena')).rejects.toThrow(
      new NotFoundException('Reserva no encontrada.'),
    );
  });

  it('devuelve el detalle completo de la reserva y del cliente (200 OK)', async () => {
    const { servicio } = preparar(
      [
        reserva('res-1', {
          folio: 'SRV-ABC123',
          estado: 'confirmada',
          inicio: new Date('2026-11-02T16:00:00.000Z'),
          fin: new Date('2026-11-02T17:00:00.000Z'),
          servicio: {
            id: 'srv-1',
            nombre: 'Corte de cabello',
            precio: 150,
            duracionMin: 60,
          },
          observaciones: 'Por favor con tijera.',
          motivo: null,
          clienteUid: 'c1',
        }),
      ],
      {
        c1: {
          nombre: 'Juan Pérez',
          telefono: '4771234567',
          correo: 'juan@example.com',
        },
      },
    );

    const detalle = await servicio.obtenerDetalle(usuario, 'res-1');

    expect(detalle).toEqual({
      id: 'res-1',
      folio: 'SRV-ABC123',
      estado: 'confirmada',
      inicio: '2026-11-02T16:00:00.000Z',
      fin: '2026-11-02T17:00:00.000Z',
      venceEn: null,
      segundosRestantes: null,
      servicio: {
        id: 'srv-1',
        nombre: 'Corte de cabello',
        precio: 150,
        duracionMin: 60,
      },
      cliente: {
        nombre: 'Juan Pérez',
        telefono: '4771234567',
        correo: 'juan@example.com',
      },
      observaciones: 'Por favor con tijera.',
      motivo: null,
    });
  });

  it('entrega una Pendiente vencida como rechazada_vencimiento y segundosRestantes: 0', async () => {
    const { servicio } = preparar([
      reserva('res-vencida', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T15:00:00.000Z'),
        venceEn: new Date('2026-11-02T10:00:00.000Z'),
        clienteUid: 'c1',
      }),
    ]);

    const detalle = await servicio.obtenerDetalle(usuario, 'res-vencida');

    expect(detalle.estado).toBe('rechazada_vencimiento');
    expect(detalle.segundosRestantes).toBe(0);
    expect(detalle.venceEn).toBe('2026-11-02T10:00:00.000Z');
  });

  it('calcula segundosRestantes para una Pendiente vigente', async () => {
    const { servicio } = preparar([
      reserva('res-pendiente', {
        estado: 'pendiente',
        inicio: new Date('2026-11-02T15:00:00.000Z'),
        venceEn: new Date('2026-11-02T14:00:00.000Z'),
        clienteUid: 'c1',
      }),
    ]);

    const detalle = await servicio.obtenerDetalle(usuario, 'res-pendiente');

    expect(detalle.estado).toBe('pendiente');
    expect(detalle.segundosRestantes).toBe(7200);
    expect(detalle.venceEn).toBe('2026-11-02T14:00:00.000Z');
  });

  it('devuelve «Cliente eliminado» y responde 200 si el cliente ya no existe en usuarios (HU-C14, RN-46)', async () => {
    const { servicio } = preparar(
      [
        reserva('res-sin-cliente', {
          clienteUid: 'cliente-inexistente',
        }),
      ],
      {},
    );

    const detalle = await servicio.obtenerDetalle(usuario, 'res-sin-cliente');

    expect(detalle.cliente).toEqual({
      nombre: 'Cliente eliminado',
      telefono: null,
      correo: null,
    });
    expect(detalle.id).toBe('res-sin-cliente');
  });

  it('devuelve motivo cuando la reserva fue rechazada o cancelada', async () => {
    const { servicio } = preparar([
      reserva('res-rechazada', {
        estado: 'rechazada',
        motivo: 'No hay insumos suficientes.',
        clienteUid: 'c1',
      }),
    ]);

    const detalle = await servicio.obtenerDetalle(usuario, 'res-rechazada');

    expect(detalle.estado).toBe('rechazada');
    expect(detalle.motivo).toBe('No hay insumos suficientes.');
  });

  it('prueba de regresión: listar (GET /reservas/negocio) sigue funcionando como antes', async () => {
    const { servicio } = preparar([reserva('r1'), reserva('r2')]);

    const respuesta = await servicio.listar(usuario, dto());

    expect(respuesta.items).toHaveLength(2);
    expect(respuesta.items.map((r) => r.id)).toEqual(['r1', 'r2']);
  });
});

interface OpcionesTransaccion {
  reservas: Record<string, Dato>;
  negocio?: Dato;
  horario?: Dato;
  usuarios?: Record<string, Dato>;
  errorTransaccion?: unknown;
}

/** Datos completos de una reserva para las pruebas transaccionales de MVP-24. */
function datosReserva(overrides: Dato = {}): Dato {
  return {
    negocioId: 'n1',
    folio: 'SRV-RES',
    estado: 'confirmada',
    inicio: new Date('2026-11-02T15:00:00.000Z'),
    fin: new Date('2026-11-02T16:00:00.000Z'),
    servicio: {
      id: 'srv-1',
      nombre: 'Corte de cabello',
      precio: 150,
      duracionMin: 60,
    },
    clienteUid: 'c1',
    ...overrides,
  };
}

function horarioCompleto(abre = '09:00', cierra = '18:00'): HorarioSemanal {
  return Object.fromEntries(
    DIAS_HORARIO.map((dia) => [dia, { abre, cierra }]),
  ) as HorarioSemanal;
}

/**
 * Firestore falso con transacciones para MVP-24. La comprobación de
 * disponibilidad se inyecta como mock porque su lógica tiene sus propias
 * pruebas en disponibilidad.service.spec.ts.
 */
function prepararTransaccion(opciones: OpcionesTransaccion) {
  const reservas = new Map(
    Object.entries(opciones.reservas).map(([id, datos]) => [id, { ...datos }]),
  );
  const usuarios = new Map(
    Object.entries(opciones.usuarios ?? {}).map(([id, datos]) => [
      id,
      { ...datos },
    ]),
  );
  const negocio = opciones.negocio ? { ...opciones.negocio } : undefined;
  const actualizaciones: Array<{ ruta: string; datos: Dato }> = [];

  const resolver = (ruta: string): Dato | undefined => {
    const partes = ruta.split('/');
    if (partes.length === 2 && partes[0] === 'reservas') {
      return reservas.get(partes[1]);
    }
    if (partes.length === 2 && partes[0] === 'usuarios') {
      return usuarios.get(partes[1]);
    }
    if (partes.length === 2 && partes[0] === 'negocios') {
      return negocio;
    }
    if (
      partes.length === 4 &&
      partes[0] === 'negocios' &&
      partes[2] === 'horario' &&
      partes[3] === 'semana'
    ) {
      return opciones.horario;
    }
    return undefined;
  };

  const aplicar = (ruta: string, datos: Dato) => {
    actualizaciones.push({ ruta, datos });
    const destino = resolver(ruta);
    if (destino) {
      Object.assign(destino, datos);
    }
  };

  const crearRef = (ruta: string) => ({
    ruta,
    async get() {
      const datos = resolver(ruta);
      return {
        id: ruta.split('/').pop() ?? '',
        exists: datos !== undefined,
        data: () => datos,
      };
    },
    async update(datos: Dato) {
      aplicar(ruta, datos);
    },
    collection(nombre: string) {
      return crearColeccion(`${ruta}/${nombre}`);
    },
  });

  const crearColeccion = (prefijo: string) => ({
    doc(id: string) {
      return crearRef(`${prefijo}/${id}`);
    },
  });

  const tx = {
    get: vi.fn(async (ref: ReturnType<typeof crearRef>) => ref.get()),
    update: vi.fn((ref: ReturnType<typeof crearRef>, datos: Dato) => {
      aplicar(ref.ruta, datos);
    }),
  };

  const db = {
    collection: vi.fn((nombre: string) => crearColeccion(nombre)),
    runTransaction: vi.fn(
      async <T>(
        callback: (transaccion: typeof tx) => Promise<T>,
      ): Promise<T> => {
        if (opciones.errorTransaccion !== undefined) {
          throw opciones.errorTransaccion;
        }
        return callback(tx);
      },
    ),
  };

  const comprobarDisponibilidad = vi.fn().mockResolvedValue(undefined);
  const disponibilidad = {
    comprobarHorarioDisponibleParaAceptar: comprobarDisponibilidad,
  } as unknown as DisponibilidadService;

  const avisarReservaConfirmada = vi.fn().mockResolvedValue(undefined);
  const avisarReservaRechazada = vi.fn().mockResolvedValue(undefined);
  const avisarReservaCanceladaPorNegocio = vi.fn().mockResolvedValue(undefined);
  const notificaciones = {
    avisarReservaConfirmada,
    avisarReservaRechazada,
    avisarReservaCanceladaPorNegocio,
  } as unknown as NotificacionesService;

  const servicio = new ReservasNegocioService(
    { firestore: () => db } as unknown as FirebaseService,
    disponibilidad,
    notificaciones,
  );

  return {
    servicio,
    comprobarDisponibilidad,
    actualizaciones,
    tx,
    db,
    avisarReservaConfirmada,
    avisarReservaRechazada,
    avisarReservaCanceladaPorNegocio,
  };
}

describe('ReservasNegocioService (MVP-24)', () => {
  const HORARIO = horarioCompleto();
  const PENDIENTE: Dato = {
    estado: 'pendiente',
    inicio: new Date('2026-11-02T16:00:00.000Z'), // lunes 10:00 local
    fin: new Date('2026-11-02T17:00:00.000Z'), // lunes 11:00 local
    venceEn: new Date('2026-11-02T13:00:00.000Z'),
  };

  function prepararAceptar(
    datos: Dato = {},
    opciones: Partial<OpcionesTransaccion> = {},
  ) {
    return prepararTransaccion({
      reservas: { 'res-1': datosReserva(datos) },
      negocio: { zonaHoraria: 'America/Mexico_City' },
      horario: HORARIO,
      usuarios: {
        c1: {
          nombre: 'Juan Pérez',
          telefono: '4771234567',
          correo: 'juan@example.com',
        },
      },
      ...opciones,
    });
  }

  it('401 sin usuario autenticado al aceptar o rechazar', async () => {
    const { servicio, actualizaciones } = prepararAceptar(PENDIENTE);

    await expect(servicio.aceptar(undefined, 'res-1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      servicio.rechazar(undefined, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(actualizaciones).toHaveLength(0);
  });

  it('400 con id inválido y no cambia nada', async () => {
    const { servicio, actualizaciones } = prepararAceptar(PENDIENTE);

    await expect(servicio.aceptar(usuario, 'res/1')).rejects.toMatchObject({
      message: 'La reserva no es válida.',
      status: 400,
    });
    await expect(
      servicio.rechazar(usuario, '   ', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'La reserva no es válida.',
      status: 400,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('404 si la reserva no existe al aceptar o rechazar', async () => {
    const { servicio, actualizaciones } = prepararTransaccion({
      reservas: {},
      negocio: { zonaHoraria: 'America/Mexico_City' },
      horario: HORARIO,
    });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'Reserva no encontrada.',
      status: 404,
    });
    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'Reserva no encontrada.',
      status: 404,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('control negativo: 404 y no cambia nada si la reserva es de otro negocio', async () => {
    const { servicio, actualizaciones, comprobarDisponibilidad } =
      prepararAceptar({
        ...PENDIENTE,
        negocioId: 'n2',
      });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'Reserva no encontrada.',
      status: 404,
    });

    expect(actualizaciones).toHaveLength(0);
    expect(comprobarDisponibilidad).not.toHaveBeenCalled();
  });

  it('404 al rechazar una reserva de otro negocio sin cambios', async () => {
    const { servicio, actualizaciones } = prepararAceptar({
      ...PENDIENTE,
      negocioId: 'n2',
    });

    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'Reserva no encontrada.',
      status: 404,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('control negativo: 409 si la solicitud ya venció y no la acepta', async () => {
    const { servicio, actualizaciones, comprobarDisponibilidad } =
      prepararAceptar({
        ...PENDIENTE,
        venceEn: new Date('2026-11-02T11:59:59.000Z'),
      });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'La solicitud ya venció y no se puede aceptar ni rechazar.',
      status: 409,
    });

    expect(actualizaciones).toHaveLength(0);
    expect(comprobarDisponibilidad).not.toHaveBeenCalled();
  });

  it('409 al rechazar una solicitud vencida sin cambios', async () => {
    const { servicio, actualizaciones } = prepararAceptar({
      ...PENDIENTE,
      venceEn: new Date('2026-11-02T11:59:59.000Z'),
    });

    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'La solicitud ya venció y no se puede aceptar ni rechazar.',
      status: 409,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('control negativo: 409 si ya está rechazada por vencimiento', async () => {
    const { servicio, actualizaciones } = prepararAceptar({
      ...PENDIENTE,
      estado: 'rechazada_vencimiento',
    });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'La solicitud ya venció y no se puede aceptar ni rechazar.',
      status: 409,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('409 sin cambios si la reserva no está pendiente', async () => {
    const { servicio, actualizaciones } = prepararAceptar({
      ...PENDIENTE,
      estado: 'confirmada',
    });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'Solo se pueden aceptar o rechazar solicitudes pendientes.',
      status: 409,
    });
    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'Solo se pueden aceptar o rechazar solicitudes pendientes.',
      status: 409,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('control negativo: 409 si la reserva quedó fuera del horario y no la confirma', async () => {
    const { servicio, actualizaciones, comprobarDisponibilidad } =
      prepararAceptar({
        ...PENDIENTE,
        inicio: new Date('2026-11-02T14:00:00.000Z'), // 08:00 local
        fin: new Date('2026-11-02T15:00:00.000Z'), // 09:00 local
      });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message:
        'La reserva ya no está dentro de tu horario de atención. No se puede confirmar.',
      status: 409,
    });

    expect(actualizaciones).toHaveLength(0);
    expect(comprobarDisponibilidad).not.toHaveBeenCalled();
  });

  it('409 y no confirma si el horario ya no está disponible', async () => {
    const { servicio, comprobarDisponibilidad, actualizaciones } =
      prepararAceptar(PENDIENTE);
    comprobarDisponibilidad.mockRejectedValueOnce(
      new ConflictException(
        'El horario de esta reserva ya no está disponible. No se puede confirmar.',
      ),
    );

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message:
        'El horario de esta reserva ya no está disponible. No se puede confirmar.',
      status: 409,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('acepta una Pendiente: guarda confirmada, toca el negocio y devuelve el detalle', async () => {
    const { servicio, comprobarDisponibilidad, actualizaciones } =
      prepararAceptar(PENDIENTE);

    const detalle = await servicio.aceptar(usuario, 'res-1');

    expect(detalle).toMatchObject({
      id: 'res-1',
      estado: 'confirmada',
      motivo: null,
    });
    expect(
      actualizaciones.find((cambio) => cambio.ruta === 'reservas/res-1')?.datos,
    ).toMatchObject({
      estado: 'confirmada',
      actualizadaEn: new Date('2026-11-02T12:00:00.000Z'),
    });
    expect(
      actualizaciones.find((cambio) => cambio.ruta === 'negocios/n1')?.datos,
    ).toHaveProperty('actualizadoEn');
    expect(comprobarDisponibilidad).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'n1',
      'res-1',
      new Date('2026-11-02T16:00:00.000Z'),
      new Date('2026-11-02T17:00:00.000Z'),
      'America/Mexico_City',
      new Date('2026-11-02T12:00:00.000Z'),
    );
  });

  it('no aplica pausa de reservas, rejilla de 30 min ni ventana de 30 días', async () => {
    const { servicio } = prepararAceptar(
      {
        ...PENDIENTE,
        inicio: new Date('2026-12-15T16:10:00.000Z'), // fuera de la rejilla
        fin: new Date('2026-12-15T17:10:00.000Z'),
        venceEn: new Date('2026-12-15T13:00:00.000Z'), // fuera de la ventana de 30 días
      },
      {
        negocio: {
          zonaHoraria: 'America/Mexico_City',
          aceptaReservas: false,
        },
      },
    );

    await expect(servicio.aceptar(usuario, 'res-1')).resolves.toMatchObject({
      estado: 'confirmada',
    });
  });

  it('409 si Firestore agota los reintentos de la transacción al aceptar', async () => {
    const { servicio } = prepararAceptar(PENDIENTE, {
      errorTransaccion: { code: 10 },
    });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toMatchObject({
      message: 'El horario elegido ya no está disponible. Elige otro horario.',
      status: 409,
    });
  });

  it('rechaza una Pendiente con motivo recortado y libera el horario', async () => {
    const { servicio, comprobarDisponibilidad, actualizaciones } =
      prepararAceptar(PENDIENTE);

    const detalle = await servicio.rechazar(usuario, 'res-1', {
      motivo: '   No hay personal ese día   ',
    });

    expect(detalle).toMatchObject({
      id: 'res-1',
      estado: 'rechazada',
      motivo: 'No hay personal ese día',
    });
    expect(
      actualizaciones.find((cambio) => cambio.ruta === 'reservas/res-1')?.datos,
    ).toMatchObject({
      estado: 'rechazada',
      motivo: 'No hay personal ese día',
      actualizadaEn: new Date('2026-11-02T12:00:00.000Z'),
    });
    expect(comprobarDisponibilidad).not.toHaveBeenCalled();
  });

  it('400 si el motivo falta, está vacío, tiene menos de 20 caracteres o excede 500', async () => {
    const { servicio, actualizaciones } = prepararAceptar(PENDIENTE);

    await expect(
      servicio.rechazar(usuario, 'res-1', {} as RechazarReservaDto),
    ).rejects.toMatchObject({
      message: 'El motivo es obligatorio.',
      status: 400,
    });
    await expect(
      servicio.rechazar(usuario, 'res-1', { motivo: '   ' }),
    ).rejects.toMatchObject({
      message: 'El motivo es obligatorio.',
      status: 400,
    });
    await expect(
      servicio.rechazar(usuario, 'res-1', { motivo: 'Motivo corto' }),
    ).rejects.toMatchObject({
      message: 'El motivo debe tener al menos 20 caracteres.',
      status: 400,
    });
    await expect(
      servicio.rechazar(usuario, 'res-1', { motivo: 'a'.repeat(501) }),
    ).rejects.toMatchObject({
      message: 'El motivo no puede exceder los 500 caracteres.',
      status: 400,
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('409 si Firestore agota los reintentos de la transacción al rechazar', async () => {
    const { servicio } = prepararAceptar(PENDIENTE, {
      errorTransaccion: { code: 10 },
    });

    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal disponible.',
      }),
    ).rejects.toMatchObject({
      message: 'El horario elegido ya no está disponible. Elige otro horario.',
      status: 409,
    });
  });

  it('MVP-28: al aceptar avisa al cliente tras la transacción', async () => {
    const { servicio, avisarReservaConfirmada } = prepararAceptar(PENDIENTE);

    await servicio.aceptar(usuario, 'res-1');

    expect(avisarReservaConfirmada).toHaveBeenCalledWith({
      uid: 'c1',
      reservaId: 'res-1',
      folio: 'SRV-RES',
      servicioNombre: 'Corte de cabello',
      inicio: new Date('2026-11-02T16:00:00.000Z'),
      negocioId: 'n1',
    });
  });

  it('MVP-28: si falla el aviso al aceptar, la confirmación no se rompe', async () => {
    const { servicio, avisarReservaConfirmada } = prepararAceptar(PENDIENTE);
    avisarReservaConfirmada.mockRejectedValueOnce(new Error('FCM caído'));

    const detalle = await servicio.aceptar(usuario, 'res-1');

    expect(detalle.estado).toBe('confirmada');
  });

  it('MVP-28 control negativo: no avisa si aceptar falla', async () => {
    const { servicio, avisarReservaConfirmada } = prepararAceptar({
      ...PENDIENTE,
      estado: 'confirmada',
    });

    await expect(servicio.aceptar(usuario, 'res-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(avisarReservaConfirmada).not.toHaveBeenCalled();
  });

  it('MVP-28: al rechazar avisa al cliente con el motivo recortado', async () => {
    const { servicio, avisarReservaRechazada } = prepararAceptar(PENDIENTE);

    await servicio.rechazar(usuario, 'res-1', {
      motivo: '   No hay personal ese día   ',
    });

    expect(avisarReservaRechazada).toHaveBeenCalledWith({
      uid: 'c1',
      reservaId: 'res-1',
      folio: 'SRV-RES',
      servicioNombre: 'Corte de cabello',
      motivo: 'No hay personal ese día',
    });
  });

  it('MVP-28: si falla el aviso al rechazar, el rechazo no se rompe', async () => {
    const { servicio, avisarReservaRechazada } = prepararAceptar(PENDIENTE);
    avisarReservaRechazada.mockRejectedValueOnce(new Error('FCM caído'));

    const detalle = await servicio.rechazar(usuario, 'res-1', {
      motivo: 'No hay personal ese día.',
    });

    expect(detalle.estado).toBe('rechazada');
  });

  it('MVP-28 control negativo: no avisa si rechazar falla', async () => {
    const { servicio, avisarReservaRechazada } = prepararAceptar({
      ...PENDIENTE,
      estado: 'confirmada',
    });

    await expect(
      servicio.rechazar(usuario, 'res-1', {
        motivo: 'No hay personal ese día.',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(avisarReservaRechazada).not.toHaveBeenCalled();
  });

  it('MVP-28: al cancelar el negocio avisa al cliente tras la transacción', async () => {
    const { servicio, avisarReservaCanceladaPorNegocio } = prepararAceptar({
      estado: 'confirmada',
      inicio: new Date('2026-11-02T16:00:00.000Z'),
    });

    const respuesta = await servicio.cancelar(usuario, 'res-1', {
      motivo: '   Emergencia imprevista en el local   ',
    });

    expect(respuesta.estado).toBe('cancelada');
    expect(avisarReservaCanceladaPorNegocio).toHaveBeenCalledWith({
      uid: 'c1',
      reservaId: 'res-1',
      folio: 'SRV-RES',
      servicioNombre: 'Corte de cabello',
      inicio: new Date('2026-11-02T16:00:00.000Z'),
      motivo: 'Emergencia imprevista en el local',
      negocioId: 'n1',
    });
  });

  it('MVP-28: si falla el aviso al cancelar el negocio, la cancelación no se rompe', async () => {
    const { servicio, avisarReservaCanceladaPorNegocio } = prepararAceptar({
      estado: 'confirmada',
      inicio: new Date('2026-11-02T16:00:00.000Z'),
    });
    avisarReservaCanceladaPorNegocio.mockRejectedValueOnce(
      new Error('FCM caído'),
    );

    const respuesta = await servicio.cancelar(usuario, 'res-1', {
      motivo: 'Emergencia imprevista en el local.',
    });

    expect(respuesta.estado).toBe('cancelada');
  });

  it('MVP-28 control negativo: no avisa si cancelar el negocio falla', async () => {
    const { servicio, avisarReservaCanceladaPorNegocio } =
      prepararAceptar(PENDIENTE);

    await expect(
      servicio.cancelar(usuario, 'res-1', {
        motivo: 'Emergencia imprevista en el local.',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(avisarReservaCanceladaPorNegocio).not.toHaveBeenCalled();
  });
});
