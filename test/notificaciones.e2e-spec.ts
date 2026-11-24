import { createHash } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { NotificacionesService } from '../src/notificaciones/notificaciones.service.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// Lunes 9 de noviembre de 2026, 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
const DIA = { abre: '09:00', cierra: '18:00' };

const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

function aviso(
  uid: string,
  creadaEn: Date,
  cambios: Record<string, unknown> = {},
) {
  return {
    uid,
    tipo: 'SOLICITUD_REGISTRADA',
    reservaId: 'r1',
    titulo: 'Solicitud enviada',
    cuerpo: 'Tu solicitud quedó registrada.',
    leida: false,
    creadaEn,
    ...cambios,
  };
}

// HTTP, guards, ValidationPipe, controladores y servicios reales; Firestore en
// memoria y FCM simulado.
describe('Notificaciones por HTTP (MVP-28)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const sendEachForMulticast = vi.fn();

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
        messaging: () => ({ sendEachForMulticast }),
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
    sendEachForMulticast.mockReset();
    sendEachForMulticast.mockResolvedValue({
      successCount: 0,
      failureCount: 0,
      responses: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const como = (token: string) => ({ Authorization: `Bearer ${token}` });

  describe('Preferencias HU-N109', () => {
    const ruta = '/notificaciones/preferencias';
    const valores = {
      nuevaSolicitud: false,
      reservaCancelada: true,
      recordatorioCita: false,
    };
    it('GET sin datos devuelve ambos verdaderos', async () => {
      const respuesta = await request(servidor())
        .get(ruta)
        .set(como('negocio-1'))
        .expect(200);
      expect(respuesta.body).toEqual({
        nuevaSolicitud: true,
        reservaCancelada: true,
        recordatorioCita: true,
      });
    });
    it('PUT y GET persisten por cuenta, sin modificar la otra RN-46', async () => {
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send(valores)
        .expect(200, valores);
      await request(servidor())
        .put(ruta)
        .set(como('negocio-2'))
        .send({ nuevaSolicitud: true, reservaCancelada: false })
        .expect(200, {
          nuevaSolicitud: true,
          reservaCancelada: false,
          recordatorioCita: true,
        });
      await request(servidor())
        .get(ruta)
        .set(como('negocio-1'))
        .expect(200, valores);
      await request(servidor()).get(ruta).set(como('negocio-2')).expect(200, {
        nuevaSolicitud: true,
        reservaCancelada: false,
        recordatorioCita: true,
      });
    });
    it('PUT sin recordatorioCita lo conserva y rechaza un valor no booleano (BE#112)', async () => {
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send(valores)
        .expect(200, valores);
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send({ nuevaSolicitud: true, reservaCancelada: true })
        .expect(200, {
          nuevaSolicitud: true,
          reservaCancelada: true,
          recordatorioCita: false,
        });
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send({ ...valores, recordatorioCita: 'si' })
        .expect(400);
    });
    it.each([
      'NUEVA_SOLICITUD',
      'RESERVA_CANCELADA_CLIENTE',
      'RECORDATORIO_CITA_NEGOCIO',
    ])('PUT apaga %s solo en push y conserva aviso', async (tipo) => {
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send({
          nuevaSolicitud: false,
          reservaCancelada: false,
          recordatorioCita: false,
        })
        .expect(200);
      db.sembrar('usuarios/negocio-1/tokens/t', {
        token: 'web',
        activo: true,
        plataforma: 'web',
      });
      await app.get(NotificacionesService).notificar({
        uid: 'negocio-1',
        tipo,
        titulo: 'Aviso',
        cuerpo: 'Cuerpo',
      });
      expect(sendEachForMulticast).not.toHaveBeenCalled();
      expect(db.documentos('notificaciones').map((d) => d.datos)).toEqual([
        expect.objectContaining({ uid: 'negocio-1', tipo }),
      ]);
    });
    it.each([
      {},
      { nuevaSolicitud: true },
      { nuevaSolicitud: 'false', reservaCancelada: true },
      { nuevaSolicitud: false, reservaCancelada: null },
      { ...valores, uid: 'negocio-2' },
      { ...valores, extra: true },
    ])('400 cuerpo inválido %j sin escritura', async (cuerpo) => {
      await request(servidor())
        .put(ruta)
        .set(como('negocio-1'))
        .send(cuerpo)
        .expect(400);
      expect(db.almacen.size).toBe(0);
    });
    it.each(['get', 'put'] as const)(
      '%s exige token y negocio',
      async (metodo) => {
        await request(servidor())[metodo](ruta).send(valores).expect(401);
        await request(servidor())
          [metodo](ruta)
          .set(como('cliente-1'))
          .send(valores)
          .expect(403);
        expect(db.almacen.size).toBe(0);
      },
    );
  });

  describe('POST /notificaciones/tokens', () => {
    it('responde 401 sin token de sesión', async () => {
      await request(servidor())
        .post('/notificaciones/tokens')
        .send({ token: 'tok-1', plataforma: 'android' })
        .expect(401);
    });

    it('guarda el token con id SHA-256, activo y fechas (204)', async () => {
      await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1', plataforma: 'android' })
        .expect(204);

      expect(db.almacen.get(`usuarios/c1/tokens/${hash('tok-1')}`)).toEqual({
        token: 'tok-1',
        plataforma: 'android',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });
    });

    it.each([
      ['sin token', { plataforma: 'android' }, 'token'],
      ['token vacío', { token: '   ', plataforma: 'android' }, 'token'],
      ['sin plataforma', { token: 'tok-1' }, 'plataforma'],
      [
        'plataforma desconocida',
        { token: 'tok-1', plataforma: 'windows' },
        'plataforma',
      ],
    ])('responde 400 con %s', async (_caso, cuerpo, campo) => {
      const respuesta = await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c1'))
        .send(cuerpo)
        .expect(400);
      expect(respuesta.body.camposConError).toContain(campo);
      expect(db.documentosDeGrupo('tokens')).toHaveLength(0);
    });

    it('es idempotente: no duplica y conserva creadoEn', async () => {
      await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1', plataforma: 'android' })
        .expect(204);

      vi.setSystemTime(new Date('2026-11-09T16:00:00.000Z'));
      await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1', plataforma: 'ios' })
        .expect(204);

      const documentos = db.documentosDeGrupo('tokens');
      expect(documentos).toHaveLength(1);
      expect(documentos[0].datos).toMatchObject({
        plataforma: 'ios',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: new Date('2026-11-09T16:00:00.000Z'),
      });
    });

    it('un token pertenece a un solo usuario: se desactiva en la cuenta anterior', async () => {
      await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1', plataforma: 'android' })
        .expect(204);

      await request(servidor())
        .post('/notificaciones/tokens')
        .set(como('c2'))
        .send({ token: 'tok-1', plataforma: 'android' })
        .expect(204);

      expect(
        db.almacen.get(`usuarios/c1/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: false });
      expect(
        db.almacen.get(`usuarios/c2/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: true });
    });
  });

  describe('DELETE /notificaciones/tokens', () => {
    it('desactiva el token propio y responde 204', async () => {
      db.sembrar(`usuarios/c1/tokens/${hash('tok-1')}`, {
        token: 'tok-1',
        plataforma: 'android',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });

      await request(servidor())
        .delete('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1' })
        .expect(204);

      expect(
        db.almacen.get(`usuarios/c1/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: false });
    });

    it('responde 204 aunque el token no exista', async () => {
      await request(servidor())
        .delete('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'no-existe' })
        .expect(204);
    });

    it('no desactiva el token de otro usuario', async () => {
      db.sembrar(`usuarios/c2/tokens/${hash('tok-1')}`, {
        token: 'tok-1',
        plataforma: 'android',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });

      await request(servidor())
        .delete('/notificaciones/tokens')
        .set(como('c1'))
        .send({ token: 'tok-1' })
        .expect(204);

      expect(
        db.almacen.get(`usuarios/c2/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: true });
    });

    it('responde 400 sin token', async () => {
      await request(servidor())
        .delete('/notificaciones/tokens')
        .set(como('c1'))
        .send({})
        .expect(400);
    });
  });

  describe('GET /notificaciones', () => {
    beforeEach(() => {
      db.sembrar(
        'notificaciones/n1',
        aviso('c1', new Date('2026-11-08T10:00:00.000Z')),
      );
      db.sembrar(
        'notificaciones/n2',
        aviso('c1', new Date('2026-11-08T11:00:00.000Z'), { leida: true }),
      );
      db.sembrar(
        'notificaciones/n3',
        aviso('c1', new Date('2026-11-08T12:00:00.000Z')),
      );
      db.sembrar(
        'notificaciones/n4',
        aviso('c2', new Date('2026-11-08T13:00:00.000Z')),
      );
    });

    it('devuelve los avisos del usuario del más nuevo al más viejo, con noLeidas y cursor', async () => {
      const primera = await request(servidor())
        .get('/notificaciones')
        .query({ limite: 2 })
        .set(como('c1'))
        .expect(200);

      expect(primera.body.items.map((item: { id: string }) => item.id)).toEqual(
        ['n3', 'n2'],
      );
      expect(primera.body.noLeidas).toBe(2);
      expect(primera.body.siguiente).toEqual(expect.any(String));

      const segunda = await request(servidor())
        .get('/notificaciones')
        .query({ limite: 2, cursor: primera.body.siguiente })
        .set(como('c1'))
        .expect(200);

      expect(segunda.body.items.map((item: { id: string }) => item.id)).toEqual(
        ['n1'],
      );
      expect(segunda.body.noLeidas).toBe(2);
      expect(segunda.body.siguiente).toBeNull();
    });

    it('cada usuario solo ve sus propios avisos', async () => {
      const respuesta = await request(servidor())
        .get('/notificaciones')
        .set(como('c2'))
        .expect(200);

      expect(
        respuesta.body.items.map((item: { id: string }) => item.id),
      ).toEqual(['n4']);
      expect(respuesta.body.noLeidas).toBe(1);
    });

    it('funciona para una cuenta de negocio (sin rol obligatorio)', async () => {
      db.sembrar(
        'notificaciones/negocio1',
        aviso('negocio-1', new Date('2026-11-08T13:00:00.000Z')),
      );

      const respuesta = await request(servidor())
        .get('/notificaciones')
        .set(como('negocio-1'))
        .expect(200);

      expect(
        respuesta.body.items.map((item: { id: string }) => item.id),
      ).toEqual(['negocio1']);
    });

    it('usa 20 avisos por defecto', async () => {
      for (let indice = 0; indice < 25; indice++) {
        db.sembrar(
          `notificaciones/extra${indice}`,
          aviso('c9', new Date(2026, 0, 1, 0, indice)),
        );
      }

      const respuesta = await request(servidor())
        .get('/notificaciones')
        .set(como('c9'))
        .expect(200);

      expect(respuesta.body.items).toHaveLength(20);
      expect(respuesta.body.siguiente).toEqual(expect.any(String));
    });

    it.each([
      ['límite menor a 1', { limite: 0 }],
      ['límite mayor a 50', { limite: 51 }],
      ['límite no entero', { limite: 1.5 }],
      ['cursor de otro usuario', { cursor: 'n4' }],
    ])('responde 400 con %s', async (_caso, consulta) => {
      await request(servidor())
        .get('/notificaciones')
        .query(consulta)
        .set(como('c1'))
        .expect(400);
    });

    it('responde 401 sin token de sesión', async () => {
      await request(servidor()).get('/notificaciones').expect(401);
    });
  });

  describe('PATCH /notificaciones/:id/leida', () => {
    it('marca el aviso propio como leído y baja el conteo de no leídas', async () => {
      db.sembrar('notificaciones/n1', aviso('c1', AHORA));

      const respuesta = await request(servidor())
        .patch('/notificaciones/n1/leida')
        .set(como('c1'))
        .expect(200);

      expect(respuesta.body).toMatchObject({ id: 'n1', leida: true });
      expect(db.almacen.get('notificaciones/n1')).toMatchObject({
        leida: true,
      });

      const listado = await request(servidor())
        .get('/notificaciones')
        .set(como('c1'))
        .expect(200);
      expect(listado.body.noLeidas).toBe(0);
    });

    it('es idempotente', async () => {
      db.sembrar('notificaciones/n1', aviso('c1', AHORA, { leida: true }));

      await request(servidor())
        .patch('/notificaciones/n1/leida')
        .set(como('c1'))
        .expect(200);
      await request(servidor())
        .patch('/notificaciones/n1/leida')
        .set(como('c1'))
        .expect(200);

      expect(db.documentos('notificaciones')).toHaveLength(1);
    });

    it('responde 404 si el aviso es de otro usuario y no lo modifica', async () => {
      db.sembrar('notificaciones/n1', aviso('c2', AHORA));

      await request(servidor())
        .patch('/notificaciones/n1/leida')
        .set(como('c1'))
        .expect(404);

      expect(db.almacen.get('notificaciones/n1')).toMatchObject({
        leida: false,
      });
    });

    it('responde 404 si el aviso no existe', async () => {
      await request(servidor())
        .patch('/notificaciones/no-existe/leida')
        .set(como('c1'))
        .expect(404);
    });
  });

  describe('Los avisos no rompen la reserva', () => {
    beforeEach(() => {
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

    const solicitud = {
      negocioId: 'n1',
      servicioId: 's1',
      inicio: '2026-11-10T10:00:00-06:00',
    };

    it('si FCM falla, la reserva se crea y los avisos quedan en la lista', async () => {
      db.sembrar(`usuarios/c1/tokens/${hash('tok-1')}`, {
        token: 'tok-1',
        plataforma: 'android',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });
      sendEachForMulticast.mockRejectedValue(new Error('FCM no disponible'));

      const creada = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);

      expect(db.documentos('reservas')).toHaveLength(1);
      const avisos = db.documentos('notificaciones').map(({ datos }) => datos);
      expect(avisos).toHaveLength(2);
      expect(avisos).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uid: 'c1',
            tipo: 'SOLICITUD_REGISTRADA',
            reservaId: creada.body.id,
            leida: false,
          }),
          expect.objectContaining({
            uid: 'n1',
            tipo: 'NUEVA_SOLICITUD',
            reservaId: creada.body.id,
            leida: false,
          }),
        ]),
      );
      expect(
        db.almacen.get(`usuarios/c1/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: true });
    });

    it('crea los avisos para el cliente y para el negocio con los textos de la historia', async () => {
      db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });

      const creada = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);

      const avisos = db.documentos('notificaciones').map(({ datos }) => datos);
      expect(avisos).toHaveLength(2);
      expect(avisos).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uid: 'c1',
            tipo: 'SOLICITUD_REGISTRADA',
            reservaId: creada.body.id,
            titulo: 'Solicitud enviada',
          }),
          expect.objectContaining({
            uid: 'n1',
            tipo: 'NUEVA_SOLICITUD',
            reservaId: creada.body.id,
            titulo: 'Nueva solicitud',
            cuerpo:
              'Juan Pérez pidió Corte para el 10/11/2026 a las 10:00. Tienes hasta las 11:00 para responder.',
          }),
        ]),
      );

      const delCliente = await request(servidor())
        .get('/notificaciones')
        .set(como('c1'))
        .expect(200);
      expect(delCliente.body.items).toHaveLength(1);
      expect(delCliente.body.items[0].tipo).toBe('SOLICITUD_REGISTRADA');

      const delNegocio = await request(servidor())
        .get('/notificaciones')
        .set(como('n1'))
        .expect(200);
      expect(delNegocio.body.items).toHaveLength(1);
      expect(delNegocio.body.items[0]).toMatchObject({
        tipo: 'NUEVA_SOLICITUD',
        reservaId: creada.body.id,
      });
    });

    it('un negocio no recibe avisos de las reservas de otro negocio', async () => {
      db.sembrar('negocios/n2', {
        visible: true,
        activo: true,
        aceptaReservas: true,
        zonaHoraria: 'America/Mexico_City',
      });
      db.sembrar('negocios/n2/servicios/s1', {
        nombre: 'Corte',
        precio: 150,
        duracionMin: 60,
        activo: true,
        tuvoReservas: false,
      });
      db.sembrar('negocios/n2/horario/semana', {
        lunes: DIA,
        martes: DIA,
        miercoles: DIA,
        jueves: DIA,
        viernes: DIA,
        sabado: null,
        domingo: null,
      });

      const deN1 = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);
      const deN2 = await request(servidor())
        .post('/reservas')
        .set(como('c2'))
        .send({ ...solicitud, negocioId: 'n2' })
        .expect(201);

      const avisosN1 = await request(servidor())
        .get('/notificaciones')
        .set(como('n1'))
        .expect(200);
      expect(avisosN1.body.items).toHaveLength(1);
      expect(avisosN1.body.items[0]).toMatchObject({
        tipo: 'NUEVA_SOLICITUD',
        reservaId: deN1.body.id,
      });

      const avisosN2 = await request(servidor())
        .get('/notificaciones')
        .set(como('n2'))
        .expect(200);
      expect(avisosN2.body.items).toHaveLength(1);
      expect(avisosN2.body.items[0]).toMatchObject({
        tipo: 'NUEVA_SOLICITUD',
        reservaId: deN2.body.id,
      });
    });

    it('sin tokens, la reserva se crea y el aviso del negocio queda en la lista', async () => {
      const creada = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);

      expect(sendEachForMulticast).not.toHaveBeenCalled();
      const delNegocio = await request(servidor())
        .get('/notificaciones')
        .set(como('n1'))
        .expect(200);
      expect(delNegocio.body.items).toEqual([
        expect.objectContaining({
          tipo: 'NUEVA_SOLICITUD',
          reservaId: creada.body.id,
        }),
      ]);
    });

    it('el push web del negocio lleva el icono de la PWA', async () => {
      db.sembrar(`usuarios/n1/tokens/${hash('tok-web')}`, {
        token: 'tok-web',
        plataforma: 'web',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });

      const creada = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);

      expect(sendEachForMulticast).toHaveBeenCalledWith(
        expect.objectContaining({
          tokens: ['tok-web'],
          notification: expect.objectContaining({ title: 'Nueva solicitud' }),
          data: expect.objectContaining({
            tipo: 'NUEVA_SOLICITUD',
            reservaId: creada.body.id,
          }),
          webpush: {
            notification: { icon: '/pwa-192x192.png' },
          },
        }),
      );
    });

    it('el push incluye reservaId y desactiva el token que FCM rechaza', async () => {
      db.sembrar(`usuarios/c1/tokens/${hash('tok-1')}`, {
        token: 'tok-1',
        plataforma: 'android',
        activo: true,
        creadoEn: AHORA,
        actualizadoEn: AHORA,
      });
      sendEachForMulticast.mockResolvedValue({
        successCount: 0,
        failureCount: 1,
        responses: [
          {
            success: false,
            error: { code: 'messaging/registration-token-not-registered' },
          },
        ],
      });

      const creada = await request(servidor())
        .post('/reservas')
        .set(como('c1'))
        .send(solicitud)
        .expect(201);

      expect(sendEachForMulticast).toHaveBeenCalledWith(
        expect.objectContaining({
          tokens: ['tok-1'],
          data: expect.objectContaining({ reservaId: creada.body.id }),
        }),
      );
      expect(
        db.almacen.get(`usuarios/c1/tokens/${hash('tok-1')}`),
      ).toMatchObject({ activo: false });
    });
  });
});
