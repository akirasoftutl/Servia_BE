import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// Lunes 9 de noviembre de 2026, 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
const CUERPO = {
  negocioId: 'n1',
  servicioId: 's1',
  inicio: '2026-11-10T10:00:00-06:00',
};
const DIA = { abre: '09:00', cierra: '18:00' };

// HTTP, guards, ValidationPipe, controlador y servicio reales; Firestore en memoria.
describe('POST /reservas por HTTP (MVP-18)', () => {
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
    // HU-C14: una cuenta sin perfil en usuarios no puede crear reservas.
    for (const uid of ['c1', 'c2']) {
      db.sembrar(`usuarios/${uid}`, { tipo: 'cliente', activo: true });
    }
    db.sembrar('negocios/n1', {
      visible: true,
      activo: true,
      aceptaReservas: true,
      zonaHoraria: 'America/Mexico_City',
    });
    db.sembrar('negocios/n1/servicios/s1', {
      nombre: 'Corte',
      precio: 150,
      duracionMin: 60,
      activo: true,
      tuvoReservas: false,
    });
    db.sembrar('negocios/n1/horario/semana', {
      lunes: DIA,
      martes: DIA,
      miercoles: DIA,
      jueves: DIA,
      viernes: DIA,
      sabado: null,
      domingo: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await app.close();
  });

  const servidor = () => app.getHttpServer();

  it('responde 401 sin token y no crea la reserva', async () => {
    await request(servidor()).post('/reservas').send(CUERPO).expect(401);
    expect(db.documentos('reservas')).toHaveLength(0);
  });

  it('responde 403 con una cuenta de negocio y no crea la reserva', async () => {
    await request(servidor())
      .post('/reservas')
      .set('Authorization', 'Bearer negocio-1')
      .send(CUERPO)
      .expect(403);
    expect(db.documentos('reservas')).toHaveLength(0);
  });

  it.each([
    [
      'inicio sin zona horaria',
      { ...CUERPO, inicio: '2026-11-10T10:00:00' },
      'inicio',
    ],
    [
      'inicio inexistente',
      { ...CUERPO, inicio: '2026-02-30T10:00:00Z' },
      'inicio',
    ],
    ['sin servicio', { negocioId: 'n1', inicio: CUERPO.inicio }, 'servicioId'],
    ['negocio con /', { ...CUERPO, negocioId: 'a/b' }, 'negocioId'],
    ['campo no permitido', { ...CUERPO, clienteUid: 'otro' }, 'clienteUid'],
    [
      'observaciones largas',
      { ...CUERPO, observaciones: 'x'.repeat(501) },
      'observaciones',
    ],
  ])('responde 400 con %s', async (_caso, cuerpo, campo) => {
    const respuesta = await request(servidor())
      .post('/reservas')
      .set('Authorization', 'Bearer c1')
      .send(cuerpo)
      .expect(400);
    expect(respuesta.body.camposConError).toContain(campo);
    expect(db.documentos('reservas')).toHaveLength(0);
  });

  it('responde 404 si el servicio no existe', async () => {
    await request(servidor())
      .post('/reservas')
      .set('Authorization', 'Bearer c1')
      .send({ ...CUERPO, servicioId: 'no-existe' })
      .expect(404);
  });

  it('crea la reserva Pendiente con folio, ocupa el horario y responde 409 al siguiente cliente', async () => {
    const creada = await request(servidor())
      .post('/reservas')
      .set('Authorization', 'Bearer c1')
      .send({ ...CUERPO, observaciones: 'Sin prisa' })
      .expect(201);
    expect(creada.body).toEqual({
      id: expect.any(String),
      folio: expect.stringMatching(/^SRV-[A-HJ-NP-Z2-9]{6}$/),
      estado: 'pendiente',
      inicio: '2026-11-10T16:00:00.000Z',
      fin: '2026-11-10T17:00:00.000Z',
      precio: 150,
      duracionMin: 60,
      venceEn: '2026-11-09T17:00:00.000Z',
    });
    const [reserva] = db.documentos('reservas');
    expect(reserva.ruta).toBe(`reservas/${creada.body.id}`);
    expect(reserva.datos).toMatchObject({
      clienteUid: 'c1',
      negocioId: 'n1',
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      observaciones: 'Sin prisa',
    });

    const disponibilidad = await request(servidor())
      .get('/negocios/n1/servicios/s1/disponibilidad?fecha=2026-11-10')
      .expect(200);
    expect(
      disponibilidad.body.find((h: { hora: string }) => h.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: false });

    await request(servidor())
      .post('/reservas')
      .set('Authorization', 'Bearer c2')
      .send(CUERPO)
      .expect(409);
    expect(db.documentos('reservas')).toHaveLength(1);
  });
});
