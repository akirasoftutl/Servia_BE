import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// 20:30 del 9 de noviembre en México; UTC ya está en el día siguiente.
const AHORA = new Date('2026-11-10T02:30:00.000Z');
const MOTIVO = 'No hay personal disponible para la cita.';

describe('Completar reservas por HTTP (MVP-27)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (token: string) => ({
            uid: token,
            tipo: token.startsWith('n') ? 'negocio' : 'cliente',
          }),
        }),
        firestore: () => db,
      })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: exceptionFactoryValidacion,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    db = new FirestoreEnMemoria();
    db.sembrar('reservas/r1', {
      negocioId: 'n1',
      clienteUid: 'c1',
      folio: 'SRV-7KQ2MX',
      estado: 'confirmada',
      inicio: AHORA,
      fin: new Date(AHORA.getTime() + 3600000),
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      venceEn: new Date(AHORA.getTime() - 3600000),
      observaciones: 'Con tijera',
    });
    db.sembrar('usuarios/c1', {
      nombre: 'Ana',
      telefono: '4771234567',
      correo: 'ana@example.com',
    });
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await app.close();
  });
  const cambiar = (datos: Record<string, unknown>) =>
    db.sembrar('reservas/r1', { ...db.almacen.get('reservas/r1'), ...datos });
  const completar = (id = 'r1', token = 'n1') =>
    request(app.getHttpServer())
      .patch(`/reservas/negocio/${id}/completar`)
      .set('Authorization', `Bearer ${token}`);
  async function verificarSinEscritura(operacion: PromiseLike<unknown>) {
    const antes = new Map(db.almacen);
    const versiones = new Map(db.versiones);
    await operacion;
    expect(db.almacen).toEqual(antes);
    expect(db.versiones).toEqual(versiones);
  }

  it.each([0, -1, -3600000])(
    'C1: sin cuerpo completa con inicio a %i ms y devuelve el detalle',
    async (delta) => {
      const inicio = new Date(AHORA.getTime() + delta);
      cambiar({ inicio });
      const respuesta = await completar().expect(200);
      expect(respuesta.body).toEqual({
        id: 'r1',
        folio: 'SRV-7KQ2MX',
        estado: 'completada',
        inicio: inicio.toISOString(),
        fin: new Date(AHORA.getTime() + 3600000).toISOString(),
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
        cliente: {
          nombre: 'Ana',
          telefono: '4771234567',
          correo: 'ana@example.com',
        },
        venceEn: new Date(AHORA.getTime() - 3600000).toISOString(),
        segundosRestantes: null,
        observaciones: 'Con tijera',
        motivo: null,
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'completada',
        completadaEn: AHORA,
        actualizadaEn: AHORA,
      });
      expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
    },
  );
  it('C2: inicio a +1 ms responde 409 sin cambios', async () => {
    cambiar({ inicio: new Date(AHORA.getTime() + 1) });
    await verificarSinEscritura(
      completar()
        .expect(409)
        .expect(({ body }) => {
          expect(body.message).toBe(
            'La cita todavía no empieza; solo puedes marcar como completada una reserva cuando ya comenzó.',
          );
        }),
    );
  });
  it.each([
    'pendiente',
    'rechazada',
    'rechazada_vencimiento',
    'cancelada',
    'completada',
  ])('C3: %s responde 409 sin cambios', async (estado) => {
    cambiar({ estado, venceEn: new Date(AHORA.getTime() + 3600000) });
    await verificarSinEscritura(
      completar()
        .expect(409)
        .expect(({ body }) => {
          expect(body.message).toBe(
            `Esta reserva no se puede marcar como completada porque está ${estado}.`,
          );
        }),
    );
  });
  it('C3: Pendiente vencida usa estado efectivo sin persistir cambios', async () => {
    cambiar({ estado: 'pendiente' });
    await verificarSinEscritura(
      completar()
        .expect(409)
        .expect(({ body }) => {
          expect(body.message).toBe(
            'Esta reserva no se puede marcar como completada porque está rechazada_vencimiento.',
          );
        }),
    );
  });
  it.each([
    ['negocio', 'cancelar', 'n1'],
    ['mias', 'cancelar', 'c1'],
    ['negocio', 'aceptar', 'n1'],
    ['negocio', 'rechazar', 'n1'],
    ['negocio', 'completar', 'n1'],
  ])('C4: una Completada no admite %s/%s', async (ambito, accion, token) => {
    // Se completa por la API antes de intentar cada operación prohibida (RN-54).
    await completar().expect(200);
    const peticion = request(app.getHttpServer())
      .patch(`/reservas/${ambito}/r1/${accion}`)
      .set('Authorization', `Bearer ${token}`);
    if (ambito === 'negocio' && ['rechazar', 'cancelar'].includes(accion)) {
      peticion.send({ motivo: MOTIVO });
    }
    const mensaje =
      accion === 'completar'
        ? 'Esta reserva no se puede marcar como completada porque está completada.'
        : accion === 'cancelar'
          ? 'Esta reserva ya no se puede cancelar porque está completada.'
          : 'Solo se pueden aceptar o rechazar solicitudes pendientes.';
    await verificarSinEscritura(
      peticion.expect(409).expect(({ body }) => {
        expect(body.message).toBe(mensaje);
      }),
    );
  });
  it('C1/C4: dos solicitudes simultáneas solo completan una vez', async () => {
    const version = db.version('reservas/r1');
    const respuestas = await Promise.all([completar(), completar()]);
    expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(db.version('reservas/r1')).toBe(version + 1);
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'completada',
      completadaEn: AHORA,
    });
  });
  it.each(['confirmada', 'completada', 'pendiente'])(
    'C5: reserva ajena %s responde el mismo 404 que inexistente',
    async (estado) => {
      cambiar({ negocioId: 'n2', estado });
      let mensaje: unknown;
      await verificarSinEscritura(
        completar('ausente')
          .expect(404)
          .expect(({ body }) => {
            mensaje = body.message;
            expect(mensaje).toBe('La reserva no existe.');
          }),
      );
      await verificarSinEscritura(
        completar()
          .expect(404)
          .expect(({ body }) => {
            expect(body.message).toBe(mensaje);
          }),
      );
    },
  );
  it('C5: sin token responde 401 antes de acceder a Firestore', async () => {
    await verificarSinEscritura(
      request(app.getHttpServer())
        .patch('/reservas/negocio/r1/completar')
        .expect(401),
    );
    expect(db.intentos).toBe(0);
    expect(db.lecturas).toEqual([]);
  });
  it('C5: cliente responde 403 antes de acceder a Firestore', async () => {
    await verificarSinEscritura(completar('r1', 'c1').expect(403));
    expect(db.intentos).toBe(0);
    expect(db.lecturas).toEqual([]);
  });
});
