import 'reflect-metadata';
import { HttpException, HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Timestamp } from 'firebase-admin/firestore';
import {
  ErrorTransaccionAbortada,
  FirestoreEnMemoria,
} from '../../test/firestore-en-memoria.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { CrearReporteDto } from './crear-reporte.dto.js';
import {
  LIMITE_REPORTES_MIOS,
  LIMITE_REPORTES_POR_DIA,
  LIMITE_REPORTES_POR_HORA,
  MENSAJE_LIMITE_REPORTES,
  VENTANA_DIA_MS,
  VENTANA_HORA_MS,
} from './soporte.constantes.js';
import { SoporteController } from './soporte.controller.js';
import { SoporteService } from './soporte.service.js';

const cuerpo = {
  asunto: 'Error del panel',
  descripcion: 'No puedo consultar mis servicios.',
};
describe('Reportes de soporte BE#101', () => {
  let db: FirestoreEnMemoria;
  let servicio: SoporteService;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T16:00:00Z'));
    db = new FirestoreEnMemoria();
    servicio = new SoporteService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  afterEach(() => vi.useRealTimers());
  it.each(['cliente', 'negocio'] as const)(
    'guarda uid, tipo %s, estado y fecha del servidor; responde solo el contrato',
    async (tipo) => {
      const respuesta = await servicio.crear({ uid: 'propio', tipo }, cuerpo);
      expect(respuesta).toEqual({
        id: expect.any(String),
        asunto: cuerpo.asunto,
        estado: 'abierto',
        creadaEn: '2026-11-20T16:00:00.000Z',
      });
      expect(db.almacen.get(`reportes/${respuesta.id}`)).toEqual({
        ...cuerpo,
        uid: 'propio',
        tipo,
        estado: 'abierto',
        creadaEn: Timestamp.now(),
      });
    },
  );
  it('RN-46: excluye reportes ajenos y ordena los propios del más reciente al más antiguo', async () => {
    for (const [id, uid, fecha] of [
      ['viejo', 'propio', '2026-11-18'],
      ['nuevo', 'propio', '2026-11-20'],
      ['ajeno', 'otro', '2026-11-21'],
    ]) {
      db.sembrar(`reportes/${id}`, {
        ...cuerpo,
        uid,
        estado: 'abierto',
        creadaEn: Timestamp.fromDate(new Date(fecha)),
      });
    }
    expect(
      (await servicio.mios({ uid: 'propio', tipo: 'negocio' })).map(
        (r) => r.id,
      ),
    ).toEqual(['nuevo', 'viejo']);
    expect(await servicio.mios({ uid: 'vacio', tipo: 'cliente' })).toEqual([]);
  });
  it('RN-08: cuenta desactivada no crea ni lista', async () => {
    db.sembrar('usuarios/propio', { activo: false, tipo: 'negocio' });
    const usuario = { uid: 'propio', tipo: 'negocio' as const };
    await expect(servicio.crear(usuario, cuerpo)).rejects.toThrow(
      'desactivada',
    );
    await expect(servicio.mios(usuario)).rejects.toThrow('desactivada');
    expect(db.documentos('reportes')).toHaveLength(0);
  });
  it('recupera el tipo del perfil si falta el claim y rechaza cuentas sin tipo', async () => {
    db.sembrar('usuarios/propio', { tipo: 'cliente' });
    await servicio.crear({ uid: 'propio' }, cuerpo);
    expect(db.documentos('reportes')[0].datos.tipo).toBe('cliente');
    await expect(servicio.crear({ uid: 'sin-tipo' }, cuerpo)).rejects.toThrow(
      'tipo registrado',
    );
  });
  it.each([
    { asunto: 'abcd' },
    { asunto: 'a'.repeat(101) },
    { descripcion: 'd'.repeat(19) },
    { descripcion: 'd'.repeat(1001) },
    { asunto: '   abcd   ' },
    { descripcion: '   corta   ' },
    { asunto: 12345 },
    { descripcion: null },
    { asunto: undefined },
  ])('valida rangos, tipos y extremos: %j', async (cambios) => {
    const errores = await validate(
      plainToInstance(CrearReporteDto, { ...cuerpo, ...cambios }),
    );
    expect(errores.length).toBeGreaterThan(0);
    expect(Object.values(errores[0].constraints ?? {}).join(' ')).toMatch(
      /El asunto|La descripción/,
    );
  });
  it.each([
    [5, 20],
    [100, 1000],
  ])(
    'acepta los límites %i/%i tras recortar extremos',
    async (asunto, descripcion) => {
      const dto = plainToInstance(CrearReporteDto, {
        asunto: `  ${'a'.repeat(asunto)}  `,
        descripcion: `  ${'d'.repeat(descripcion)}  `,
      });
      expect(await validate(dto)).toEqual([]);
      expect(dto.asunto).toHaveLength(asunto);
      expect(dto.descripcion).toHaveLength(descripcion);
    },
  );
});

describe('Límites de reportes de soporte BE#104', () => {
  let db: FirestoreEnMemoria;
  let servicio: SoporteService;
  const usuarioA = { uid: 'cuenta-a', tipo: 'cliente' as const };
  const usuarioB = { uid: 'cuenta-b', tipo: 'negocio' as const };

  async function esperar429(promesa: Promise<unknown>) {
    let error: unknown;
    try {
      await promesa;
    } catch (capturado) {
      error = capturado;
    }
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    expect(http.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(http.message).toBe(MENSAJE_LIMITE_REPORTES);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T16:00:00.000Z'));
    db = new FirestoreEnMemoria();
    servicio = new SoporteService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  afterEach(() => vi.useRealTimers());

  it('superado el límite por hora responde 429 con el mensaje exacto y no escribe nada', async () => {
    for (let i = 0; i < LIMITE_REPORTES_POR_HORA; i++) {
      await servicio.crear(usuarioA, cuerpo);
    }
    const versionCandado = db.version(
      `usuarios/${usuarioA.uid}/limites/reportes`,
    );

    await esperar429(servicio.crear(usuarioA, cuerpo));

    expect(db.documentos('reportes')).toHaveLength(LIMITE_REPORTES_POR_HORA);
    expect(db.version(`usuarios/${usuarioA.uid}/limites/reportes`)).toBe(
      versionCandado,
    );
  });

  it('pasada la ventana de una hora vuelve a permitir envíos', async () => {
    for (let i = 0; i < LIMITE_REPORTES_POR_HORA; i++) {
      await servicio.crear(usuarioA, cuerpo);
    }
    await esperar429(servicio.crear(usuarioA, cuerpo));

    vi.advanceTimersByTime(VENTANA_HORA_MS - 1);
    await esperar429(servicio.crear(usuarioA, cuerpo));

    vi.advanceTimersByTime(1);
    const nuevo = await servicio.crear(usuarioA, cuerpo);
    expect(nuevo.creadaEn).toBe('2026-11-20T17:00:00.000Z');
    expect(db.documentos('reportes')).toHaveLength(
      LIMITE_REPORTES_POR_HORA + 1,
    );
  });

  it('superado el límite diario responde 429 y no escribe; tras 24 h vuelve a permitir', async () => {
    const tandas = LIMITE_REPORTES_POR_DIA / LIMITE_REPORTES_POR_HORA;
    for (let tanda = 0; tanda < tandas; tanda++) {
      if (tanda > 0) vi.advanceTimersByTime(VENTANA_HORA_MS + 60_000);
      for (let i = 0; i < LIMITE_REPORTES_POR_HORA; i++) {
        await servicio.crear(usuarioA, cuerpo);
      }
    }
    // Ya pasó más de una hora desde la última tanda, pero sigue en la ventana de 24 h.
    vi.advanceTimersByTime(VENTANA_HORA_MS + 60_000);
    await esperar429(servicio.crear(usuarioA, cuerpo));
    expect(db.documentos('reportes')).toHaveLength(LIMITE_REPORTES_POR_DIA);

    // Al salir la primera tanda de la ventana de 24 h vuelve a permitir.
    vi.setSystemTime(
      new Date(new Date('2026-11-20T16:00:00.000Z').getTime() + VENTANA_DIA_MS),
    );
    await servicio.crear(usuarioA, cuerpo);
    expect(db.documentos('reportes')).toHaveLength(LIMITE_REPORTES_POR_DIA + 1);
  });

  it('un usuario bloqueado no afecta el límite de otro usuario (RN-46)', async () => {
    for (let i = 0; i < LIMITE_REPORTES_POR_HORA; i++) {
      await servicio.crear(usuarioA, cuerpo);
    }
    await esperar429(servicio.crear(usuarioA, cuerpo));

    const deOtro = await servicio.crear(usuarioB, cuerpo);
    expect(deOtro.estado).toBe('abierto');
    expect(
      db.documentos('reportes').filter((d) => d.datos.uid === usuarioB.uid),
    ).toHaveLength(1);
  });

  it('dos envíos simultáneos al borde del tope no superan el límite por carrera', async () => {
    for (let i = 0; i < LIMITE_REPORTES_POR_HORA - 1; i++) {
      await servicio.crear(usuarioA, cuerpo);
    }
    const intentosAntes = db.intentos;

    const resultados = await Promise.allSettled([
      servicio.crear(usuarioA, cuerpo),
      servicio.crear(usuarioA, cuerpo),
    ]);

    const exitosos = resultados.filter((r) => r.status === 'fulfilled');
    const rechazados = resultados.filter((r) => r.status === 'rejected');
    expect(exitosos).toHaveLength(1);
    expect(rechazados).toHaveLength(1);
    const error = rechazados[0].reason as HttpException;
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.message).toBe(MENSAJE_LIMITE_REPORTES);
    expect(db.documentos('reportes')).toHaveLength(LIMITE_REPORTES_POR_HORA);
    expect(db.intentos - intentosAntes).toBeGreaterThanOrEqual(3);
  });

  it('mapea transacción abortada por contención a 429 con el mensaje esperado', async () => {
    vi.spyOn(db, 'runTransaction').mockRejectedValueOnce(
      new ErrorTransaccionAbortada(),
    );
    await esperar429(servicio.crear(usuarioA, cuerpo));
    expect(db.documentos('reportes')).toHaveLength(0);
  });

  it('mios devuelve a lo más los últimos 50 propios ordenados del más reciente al más antiguo (RN-46)', async () => {
    const base = new Date('2026-11-20T00:00:00.000Z').getTime();
    for (let i = 1; i <= LIMITE_REPORTES_MIOS + 10; i++) {
      db.sembrar(`reportes/r-${String(i).padStart(2, '0')}`, {
        ...cuerpo,
        uid: usuarioA.uid,
        estado: 'abierto',
        creadaEn: Timestamp.fromDate(new Date(base + i * 60_000)),
      });
    }
    db.sembrar('reportes/ajeno-reciente', {
      ...cuerpo,
      uid: usuarioB.uid,
      estado: 'abierto',
      creadaEn: Timestamp.fromDate(new Date(base + 999 * 60_000)),
    });

    const lista = await servicio.mios(usuarioA);

    expect(lista).toHaveLength(LIMITE_REPORTES_MIOS);
    expect(lista[0].id).toBe('r-60');
    expect(lista[LIMITE_REPORTES_MIOS - 1].id).toBe('r-11');
    expect(lista.some((r) => r.id === 'ajeno-reciente')).toBe(false);
  });

  it('Swagger documenta la respuesta 429 en POST /soporte/reportes', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      SoporteController.prototype,
      'crear',
    )!.value as () => void;
    const respuestas = Reflect.getMetadata(
      'swagger/apiResponse',
      metodo,
    ) as Record<string, { description?: string }>;
    expect(respuestas['429']).toBeDefined();
    expect(respuestas['429'].description).toContain(MENSAJE_LIMITE_REPORTES);
  });
});
