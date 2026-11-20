import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import { VencimientoReservasService } from './vencimiento-reservas.service.js';

type Dato = Record<string, unknown>;

interface ReservaFalsa {
  id: string;
  datos: Dato;
}

const clonar = <T>(valor: T): T => structuredClone(valor);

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

interface EstadoConsulta {
  filtros: { campo: string; operador: string; valor: unknown }[];
  orden: { campo: string; direccion: 'asc' | 'desc' };
  limite?: number;
  despues?: { id: string; datos: Dato };
}

/** Doble de Firestore que conserva el estado real entre consultas y transacciones. */
class DbFalsa {
  readonly reservas = new Map<string, ReservaFalsa>();
  readonly actualizaciones: { id: string; cambios: Dato }[] = [];
  antesDeLeerLote?: () => void;

  constructor(reservas: ReservaFalsa[]) {
    for (const reserva of reservas) {
      this.reservas.set(reserva.id, {
        id: reserva.id,
        datos: clonar(reserva.datos),
      });
    }
  }

  collection(nombre: string) {
    expect(nombre).toBe('reservas');
    return this.consulta();
  }

  private consulta(
    estado: EstadoConsulta = {
      filtros: [],
      orden: { campo: '__name__', direccion: 'asc' },
    },
  ) {
    const reservas = this.reservas;
    const construir = (parcial: Partial<EstadoConsulta>) =>
      this.consulta({ ...estado, ...parcial });
    const leerLote = () => {
      this.antesDeLeerLote?.();
      this.antesDeLeerLote = undefined;
    };

    return {
      where: (campo: string, operador: string, valor: unknown) =>
        construir({
          filtros: [...estado.filtros, { campo, operador, valor }],
        }),
      orderBy: (campo: string, direccion: 'asc' | 'desc' = 'asc') =>
        construir({ orden: { campo, direccion } }),
      limit: (limite: number) => construir({ limite }),
      startAfter: (documento: { id: string; data: () => Dato }) =>
        construir({
          despues: { id: documento.id, datos: documento.data() },
        }),
      async get() {
        const actuales = [...reservas.values()].filter((reserva) =>
          estado.filtros.every(({ campo, operador, valor }) => {
            const actual = comparable(reserva.datos[campo]);
            const esperado = comparable(valor);
            if (operador === '==') return actual === esperado;
            if (operador === '<=') return actual <= esperado;
            if (operador === '>=') return actual >= esperado;
            throw new Error(`Operador no soportado: ${operador}`);
          }),
        );

        const { campo, direccion } = estado.orden;
        actuales.sort((a, b) => {
          const va = comparable(campo === '__name__' ? a.id : a.datos[campo]);
          const vb = comparable(campo === '__name__' ? b.id : b.datos[campo]);
          if (va !== vb) return va < vb ? -1 : 1;
          // Firestore desempata siempre por nombre de documento ascendente.
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });

        const desde = estado.despues;
        const despuesDelCursor = desde
          ? actuales.filter((reserva) => {
              const va = comparable(
                campo === '__name__' ? reserva.id : reserva.datos[campo],
              );
              const vb = comparable(
                campo === '__name__' ? desde.id : desde.datos[campo],
              );
              return va !== vb
                ? direccion === 'desc'
                  ? va < vb
                  : va > vb
                : reserva.id > desde.id;
            })
          : actuales;

        const limitados =
          estado.limite === undefined
            ? despuesDelCursor
            : despuesDelCursor.slice(0, estado.limite);

        // El snapshot se copia antes de cualquier cambio simulado por la prueba.
        const docs = limitados.map((reserva) => {
          const copia = clonar(reserva.datos);
          return {
            id: reserva.id,
            exists: true,
            ref: { id: reserva.id },
            data: () => clonar(copia),
          };
        });

        leerLote();

        return { docs, empty: docs.length === 0 };
      },
    };
  }

  async runTransaction<T>(
    operacion: (transaccion: {
      get: (ref: { id: string }) => Promise<{
        exists: boolean;
        data: () => Dato | undefined;
      }>;
      update: (ref: { id: string }, cambios: Dato) => void;
    }) => Promise<T>,
  ): Promise<T> {
    return operacion({
      get: async (ref) => {
        const reserva = this.reservas.get(ref.id);
        return {
          exists: reserva !== undefined,
          data: () => (reserva ? clonar(reserva.datos) : undefined),
        };
      },
      update: (ref, cambios) => {
        const reserva = this.reservas.get(ref.id);
        if (!reserva) throw new Error(`No existe la reserva ${ref.id}.`);
        const copia = clonar(cambios);
        reserva.datos = { ...reserva.datos, ...copia };
        this.actualizaciones.push({ id: ref.id, cambios: copia });
      },
    });
  }
}

function reserva(id: string, datos: Dato = {}): ReservaFalsa {
  return {
    id,
    datos: {
      estado: 'pendiente',
      creadaEn: new Date('2026-11-02T10:00:00.000Z'),
      venceEn: new Date('2026-11-02T12:00:00.000Z'),
      inicio: new Date('2026-11-02T18:00:00.000Z'),
      ...datos,
    },
  };
}

function preparar(reservas: ReservaFalsa[], habilitado = true) {
  const db = new DbFalsa(reservas);
  const firebase = {
    firestore: () => db,
  } as unknown as FirebaseService;
  const config = {
    get: vi.fn((clave: string) =>
      clave === 'vencimientoAutomatico' ? habilitado : undefined,
    ),
  } as unknown as ConfigService;
  const avisarReservaVencida = vi.fn().mockResolvedValue(undefined);
  const notificaciones = {
    avisarReservaVencida,
  } as unknown as NotificacionesService;
  return {
    servicio: new VencimientoReservasService(firebase, config, notificaciones),
    db,
    avisarReservaVencida,
  };
}

const ahora = new Date('2026-11-02T12:00:00.000Z');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VencimientoReservasService (MVP-25)', () => {
  it('vence una Pendiente cuando se cumplen las 2 horas', async () => {
    const { servicio, db } = preparar([reserva('r1')]);

    expect(await servicio.vencerPendientes(ahora)).toBe(1);

    expect(db.reservas.get('r1')?.datos).toMatchObject({
      estado: 'rechazada_vencimiento',
      actualizadaEn: ahora,
    });
  });

  it('vence a la hora de inicio cuando llega antes de las 2 horas', async () => {
    const { servicio, db } = preparar([
      reserva('r1', {
        creadaEn: new Date('2026-11-02T11:30:00.000Z'),
        venceEn: new Date('2026-11-02T12:00:00.000Z'),
        inicio: new Date('2026-11-02T12:00:00.000Z'),
      }),
    ]);

    expect(await servicio.vencerPendientes(ahora)).toBe(1);
    expect(db.reservas.get('r1')?.datos.estado).toBe('rechazada_vencimiento');
  });

  it('no toca una Pendiente sin vencer', async () => {
    const { servicio, db } = preparar([
      reserva('r1', { venceEn: new Date('2026-11-02T12:00:01.000Z') }),
    ]);

    expect(await servicio.vencerPendientes(ahora)).toBe(0);
    expect(db.reservas.get('r1')?.datos.estado).toBe('pendiente');
    expect(db.actualizaciones).toHaveLength(0);
  });

  it('no toca una reserva que ya cambió de estado antes de la transacción', async () => {
    const { servicio, db } = preparar([reserva('r1')]);

    // La consulta ya vio la reserva como Pendiente vencida…
    db.antesDeLeerLote = () => {
      const actual = db.reservas.get('r1')!;
      actual.datos = { ...actual.datos, estado: 'confirmada' };
    };

    // …pero el negocio la confirmó antes de que corriera la transacción.
    expect(await servicio.vencerPendientes(ahora)).toBe(0);
    expect(db.reservas.get('r1')?.datos.estado).toBe('confirmada');
    expect(db.actualizaciones).toHaveLength(0);
  });

  it('es idempotente: la segunda ejecución no cambia nada más', async () => {
    const { servicio, db } = preparar([
      reserva('r1', { venceEn: new Date('2026-11-02T11:00:00.000Z') }),
      reserva('r2', { venceEn: new Date('2026-11-02T11:30:00.000Z') }),
    ]);

    expect(await servicio.vencerPendientes(ahora)).toBe(2);
    expect(db.actualizaciones).toHaveLength(2);

    expect(await servicio.vencerPendientes(ahora)).toBe(0);
    expect(db.actualizaciones).toHaveLength(2);
    expect(
      [...db.reservas.values()].every(
        (item) => item.datos.estado === 'rechazada_vencimiento',
      ),
    ).toBe(true);
  });

  it('procesa todas las pendientes vencidas en lotes de 100', async () => {
    const reservas = Array.from({ length: 101 }, (_, indice) =>
      reserva(`r${String(indice).padStart(3, '0')}`),
    );
    const { servicio, db } = preparar(reservas);

    expect(await servicio.vencerPendientes(ahora)).toBe(101);
    expect(db.actualizaciones).toHaveLength(101);
  });

  it('la tarea no corre con VENCIMIENTO_AUTOMATICO=false', async () => {
    const { servicio, db } = preparar([reserva('r1')], false);
    const vencer = vi.spyOn(servicio, 'vencerPendientes');

    await servicio.vencerPorTarea();

    expect(vencer).not.toHaveBeenCalled();
    expect(db.actualizaciones).toHaveLength(0);
  });

  it('la tarea registra cuántas venció', async () => {
    const { servicio } = preparar([reserva('r1')]);
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    await servicio.vencerPorTarea();

    expect(log).toHaveBeenCalledWith(expect.stringContaining('1 reserva(s)'));
  });

  it('la tarea registra el error y no tumba la API si Firebase falla', async () => {
    const firebase = {
      firestore: () => {
        throw new Error('Firebase no está configurado.');
      },
    } as unknown as FirebaseService;
    const config = {
      get: () => true,
    } as unknown as ConfigService;
    const servicio = new VencimientoReservasService(firebase, config);
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(servicio.vencerPorTarea()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('Firebase no está configurado.'),
    );
  });

  it('MVP-28: al vencer una reserva avisa al cliente tras la transacción', async () => {
    const { servicio, avisarReservaVencida } = preparar([
      reserva('r1', {
        clienteUid: 'c1',
        folio: 'SRV-7KQ2MX',
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      }),
    ]);

    expect(await servicio.vencerPendientes(ahora)).toBe(1);
    expect(avisarReservaVencida).toHaveBeenCalledWith({
      uid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
    });
  });

  it('MVP-28: si falla el aviso al vencer, la reserva igual se vence', async () => {
    const { servicio, db, avisarReservaVencida } = preparar([
      reserva('r1', {
        clienteUid: 'c1',
        folio: 'SRV-7KQ2MX',
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      }),
    ]);
    avisarReservaVencida.mockRejectedValueOnce(new Error('FCM caído'));

    expect(await servicio.vencerPendientes(ahora)).toBe(1);
    expect(db.reservas.get('r1')?.datos.estado).toBe('rechazada_vencimiento');
  });

  it('MVP-28 control negativo: no avisa si la reserva ya cambió de estado antes de vencer', async () => {
    const { servicio, db, avisarReservaVencida } = preparar([
      reserva('r1', {
        clienteUid: 'c1',
        folio: 'SRV-7KQ2MX',
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      }),
    ]);
    db.antesDeLeerLote = () => {
      const actual = db.reservas.get('r1')!;
      actual.datos = { ...actual.datos, estado: 'confirmada' };
    };

    expect(await servicio.vencerPendientes(ahora)).toBe(0);
    expect(avisarReservaVencida).not.toHaveBeenCalled();
  });
});
