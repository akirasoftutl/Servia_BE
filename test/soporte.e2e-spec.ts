import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import {
  LIMITE_REPORTES_MIOS,
  LIMITE_REPORTES_POR_HORA,
  MENSAJE_LIMITE_REPORTES,
} from '../src/soporte/soporte.constantes.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// HTTP real, guards, validación y servicio; solo Firebase se sustituye.
describe('Soporte por HTTP BE#101', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const cuerpo = {
    asunto: '  Error del panel  ',
    descripcion: '  No puedo consultar mis servicios.  ',
  };
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (token: string) => {
            if (token === 'invalido') throw new Error('Token inválido');
            return {
              uid: token,
              tipo: token.startsWith('n') ? 'negocio' : 'cliente',
            };
          },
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
    db = new FirestoreEnMemoria();
  });
  afterAll(async () => {
    await app.close();
  });
  it.each(['cliente1', 'negocio1'])(
    '201 y GET para %s con campos recortados y uid del token',
    async (token) => {
      const r = await request(app.getHttpServer())
        .post('/soporte/reportes')
        .auth(token, { type: 'bearer' })
        .send(cuerpo)
        .expect(201);
      expect(r.body).toEqual({
        id: expect.any(String),
        asunto: cuerpo.asunto.trim(),
        estado: 'abierto',
        creadaEn: expect.any(String),
      });
      expect(db.documentos('reportes')[0].datos).toMatchObject({
        uid: token,
        tipo: token.startsWith('n') ? 'negocio' : 'cliente',
        descripcion: cuerpo.descripcion.trim(),
      });
      const lista = await request(app.getHttpServer())
        .get('/soporte/reportes/mios')
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(lista.body).toEqual([r.body]);
      const otra = await request(app.getHttpServer())
        .get('/soporte/reportes/mios')
        .auth('otro', { type: 'bearer' })
        .expect(200);
      expect(otra.body).toEqual([]);
    },
  );
  it.each([
    { uid: 'ajeno' },
    { tipo: 'cliente' },
    { asunto: 'abcd' },
    { asunto: 'a'.repeat(101) },
    { descripcion: 'corta' },
    { descripcion: 'd'.repeat(1001) },
  ])('400 en español sin escribir: %j', async (cambios) => {
    const r = await request(app.getHttpServer())
      .post('/soporte/reportes')
      .auth('negocio1', { type: 'bearer' })
      .send({ ...cuerpo, ...cambios })
      .expect(400);
    expect(r.body.message.join(' ')).toMatch(
      /El campo|El asunto|La descripción/,
    );
    expect(db.documentos('reportes')).toHaveLength(0);
  });
  it.each(['', 'invalido'])(
    '401 en ambas rutas con token %j',
    async (token) => {
      const post = request(app.getHttpServer())
        .post('/soporte/reportes')
        .send(cuerpo);
      if (token) post.auth(token, { type: 'bearer' });
      await post.expect(401);
      const get = request(app.getHttpServer()).get('/soporte/reportes/mios');
      if (token) get.auth(token, { type: 'bearer' });
      await get.expect(401);
      expect(db.documentos('reportes')).toHaveLength(0);
    },
  );

  it('BE#104: 429 en HTTP al pasar el límite sin escribir y sin afectar a otra cuenta', async () => {
    for (let i = 0; i < LIMITE_REPORTES_POR_HORA; i++) {
      await request(app.getHttpServer())
        .post('/soporte/reportes')
        .auth('cliente1', { type: 'bearer' })
        .send(cuerpo)
        .expect(201);
    }

    const bloqueado = await request(app.getHttpServer())
      .post('/soporte/reportes')
      .auth('cliente1', { type: 'bearer' })
      .send(cuerpo)
      .expect(429);
    expect(bloqueado.body.message).toBe(MENSAJE_LIMITE_REPORTES);
    expect(
      db.documentos('reportes').filter((d) => d.datos.uid === 'cliente1'),
    ).toHaveLength(LIMITE_REPORTES_POR_HORA);

    await request(app.getHttpServer())
      .post('/soporte/reportes')
      .auth('negocio1', { type: 'bearer' })
      .send(cuerpo)
      .expect(201);
    expect(
      db.documentos('reportes').filter((d) => d.datos.uid === 'negocio1'),
    ).toHaveLength(1);
  });

  it('BE#104: GET /soporte/reportes/mios devuelve a lo más los últimos 50 propios', async () => {
    const base = new Date('2026-11-20T00:00:00.000Z').getTime();
    for (let i = 1; i <= LIMITE_REPORTES_MIOS + 5; i++) {
      db.sembrar(`reportes/h-${String(i).padStart(2, '0')}`, {
        asunto: `Reporte ${i}`,
        descripcion: 'Descripción suficientemente larga para prueba.',
        uid: 'cliente1',
        tipo: 'cliente',
        estado: 'abierto',
        creadaEn: Timestamp.fromDate(new Date(base + i * 60_000)),
      });
    }

    const r = await request(app.getHttpServer())
      .get('/soporte/reportes/mios')
      .auth('cliente1', { type: 'bearer' })
      .expect(200);
    expect(r.body).toHaveLength(LIMITE_REPORTES_MIOS);
    expect(r.body[0].id).toBe('h-55');
    expect(r.body[LIMITE_REPORTES_MIOS - 1].id).toBe('h-06');
  });
});
