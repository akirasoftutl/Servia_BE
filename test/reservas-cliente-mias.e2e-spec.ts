import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// 2026-11-09 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
const SERVICIO = {
  id: 's1',
  nombre: 'Corte',
  precio: 150,
  duracionMin: 60,
};

// HTTP, guards, ValidationPipe, controlador y servicio reales; Firestore en memoria.
describe('GET /reservas/mias por HTTP (Mis reservas)', () => {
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
            tipo: token.startsWith('negocio') ? 'negocio' : 'cliente',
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
    db.sembrar('negocios/n1', { nombre: 'Salón Bella' });
    db.sembrar('negocios/n2', { nombre: 'Barbería Sur' });

    const reserva = (id: string, datos: Record<string, unknown>) =>
      db.sembrar(`reservas/${id}`, {
        folio: `SRV-${id.toUpperCase()}`,
        clienteUid: 'c1',
        negocioId: 'n1',
        servicio: SERVICIO,
        inicio: new Date('2026-11-10T16:00:00.000Z'),
        fin: new Date('2026-11-10T17:00:00.000Z'),
        estado: 'confirmada',
        venceEn: null,
        ...datos,
      });

    reserva('r1', {
      estado: 'pendiente',
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
    });
    reserva('r2', {
      negocioId: 'n2',
      inicio: new Date('2026-11-12T10:00:00.000Z'),
      fin: new Date('2026-11-12T11:00:00.000Z'),
    });
    reserva('r3', {
      estado: 'pendiente',
      inicio: new Date('2026-11-11T10:00:00.000Z'),
      fin: new Date('2026-11-11T11:00:00.000Z'),
      venceEn: new Date('2026-11-09T14:00:00.000Z'),
    });
    reserva('r4', {
      inicio: new Date('2026-11-08T10:00:00.000Z'),
      fin: new Date('2026-11-08T11:00:00.000Z'),
    });
    reserva('r5', { clienteUid: 'c2', estado: 'rechazada' });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const comoCliente = (peticion: request.Test) =>
    peticion.set('Authorization', 'Bearer c1');

  it('responde 401 sin token y 403 con una cuenta de negocio', async () => {
    await request(servidor()).get('/reservas/mias').expect(401);
    await request(servidor())
      .get('/reservas/mias')
      .set('Authorization', 'Bearer negocio-1')
      .expect(403);
  });

  it.each([
    ['vista desconocida', 'vista=todas', 'vista'],
    ['límite 0', 'limite=0', 'limite'],
    ['límite mayor a 50', 'limite=51', 'limite'],
    ['límite no entero', 'limite=abc', 'limite'],
    ['parámetro extra', 'clienteUid=c2', 'clienteUid'],
  ])('responde 400 con %s', async (_caso, consulta, campo) => {
    const respuesta = await comoCliente(
      request(servidor()).get(`/reservas/mias?${consulta}`),
    ).expect(400);
    expect(respuesta.body.camposConError).toContain(campo);
  });

  it('responde 400 si el cursor es de otra reserva o no existe', async () => {
    for (const cursor of ['r5', 'no-existe']) {
      await comoCliente(
        request(servidor()).get(`/reservas/mias?cursor=${cursor}`),
      ).expect(400);
    }
  });

  it('por defecto devuelve próximas del cliente del token, ascendentes y con negocio y servicio', async () => {
    const respuesta = await comoCliente(
      request(servidor()).get('/reservas/mias'),
    ).expect(200);

    expect(respuesta.body.siguiente).toBeNull();
    expect(respuesta.body.items.map((item: { id: string }) => item.id)).toEqual(
      ['r1', 'r2'],
    );
    expect(respuesta.body.items[0]).toEqual({
      id: 'r1',
      folio: 'SRV-R1',
      estado: 'pendiente',
      inicio: '2026-11-10T16:00:00.000Z',
      fin: '2026-11-10T17:00:00.000Z',
      servicio: SERVICIO,
      negocio: { id: 'n1', nombre: 'Salón Bella' },
    });
    // Control negativo: quitar el filtro por clienteUid haría aparecer r5.
    expect(
      respuesta.body.items.map((item: { id: string }) => item.id),
    ).not.toContain('r5');
  });

  it('vista=historial devuelve las pasadas y la pendiente vencida como rechazada_vencimiento', async () => {
    const respuesta = await comoCliente(
      request(servidor()).get('/reservas/mias?vista=historial'),
    ).expect(200);

    expect(respuesta.body.items.map((item: { id: string }) => item.id)).toEqual(
      ['r3', 'r4'],
    );
    expect(respuesta.body.items[0].estado).toBe('rechazada_vencimiento');
    expect(respuesta.body.items[0].negocio).toEqual({
      id: 'n1',
      nombre: 'Salón Bella',
    });
    expect(
      respuesta.body.items.map((item: { id: string }) => item.id),
    ).not.toContain('r5');
  });

  it('pagina con limite y cursor en ambas vistas', async () => {
    const primera = await comoCliente(
      request(servidor()).get('/reservas/mias?limite=1'),
    ).expect(200);
    expect(primera.body.items).toHaveLength(1);
    expect(primera.body.siguiente).toBe('r1');

    const segunda = await comoCliente(
      request(servidor()).get(
        `/reservas/mias?limite=1&cursor=${primera.body.siguiente}`,
      ),
    ).expect(200);
    expect(segunda.body.items.map((item: { id: string }) => item.id)).toEqual([
      'r2',
    ]);
    expect(segunda.body.siguiente).toBeNull();

    const historial = await comoCliente(
      request(servidor()).get('/reservas/mias?vista=historial&limite=1'),
    ).expect(200);
    expect(historial.body.siguiente).toBe('r3');
    const historial2 = await comoCliente(
      request(servidor()).get(
        `/reservas/mias?vista=historial&limite=1&cursor=${historial.body.siguiente}`,
      ),
    ).expect(200);
    expect(
      historial2.body.items.map((item: { id: string }) => item.id),
    ).toEqual(['r4']);
  });
});
