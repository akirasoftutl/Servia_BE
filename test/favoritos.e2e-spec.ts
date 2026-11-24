import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import {
  MAX_FAVORITOS_NEGOCIOS,
  MENSAJE_FAVORITOS_LLENOS,
  MENSAJE_NEGOCIO_NO_DISPONIBLE,
} from '../src/favoritos/favoritos.constantes.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// HTTP real, guards, validación y servicio; solo Firebase se sustituye.
// El token es el uid; los uid que empiezan con «n» son de negocio.
describe('Favoritos de negocios por HTTP BE#111', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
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
    db.sembrar('negocios/barberia', {
      nombre: 'Barbería',
      activo: true,
      visible: true,
      categoriaId: 'cabello-barba',
      tieneHorario: true,
      aceptaReservas: true,
      telefono: '4771112233',
      correoContacto: 'privado@negocio.mx',
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const http = () => request(app.getHttpServer());
  const favoritosDe = (uid: string) =>
    db.documentos(`usuarios/${uid}/favoritos`);

  it('PUT guarda en la cuenta del token (204), repetirlo no duplica y GET lo devuelve', async () => {
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204)
      .expect('');
    const antes = favoritosDe('c1')[0].datos.creadoEn;
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    expect(favoritosDe('c1')).toHaveLength(1);
    expect(favoritosDe('c1')[0].datos.creadoEn).toBe(antes);

    const r = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(r.body).toEqual({
      items: [
        {
          id: 'barberia',
          nombre: 'Barbería',
          categoriaId: 'cabello-barba',
          fotos: expect.anything(),
          aceptaReservas: true,
        },
      ],
    });
    expect(JSON.stringify(r.body)).not.toMatch(/privado@negocio|4771112233/);
  });

  it('el uid sale del token: un cuerpo o una consulta con otro uid se ignora o se rechaza', async () => {
    await http()
      .put('/favoritos/negocios/barberia?uid=c2')
      .auth('c1', { type: 'bearer' })
      .send({ uid: 'c2' })
      .expect(204);
    expect(favoritosDe('c2')).toHaveLength(0);
    expect(favoritosDe('c1')).toHaveLength(1);
  });

  it('RN-46: aislamiento, GET devuelve solo los del cliente y DELETE de otro no toca los ajenos', async () => {
    db.sembrar('negocios/otro', {
      nombre: 'Otro',
      activo: true,
      visible: true,
    });
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http()
      .put('/favoritos/negocios/otro')
      .auth('c2', { type: 'bearer' })
      .expect(204);
    const c1 = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(c1.body.items.map((i: { id: string }) => i.id)).toEqual([
      'barberia',
    ]);
    const c2 = await http()
      .get('/favoritos/negocios')
      .auth('c2', { type: 'bearer' })
      .expect(200);
    expect(c2.body.items.map((i: { id: string }) => i.id)).toEqual(['otro']);
    await http()
      .delete('/favoritos/negocios/otro')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    expect(favoritosDe('c2')).toHaveLength(1);
  });

  it('GET: del más reciente al más antiguo', async () => {
    db.sembrar('negocios/b2', { nombre: 'B2', activo: true, visible: true });
    db.sembrar('usuarios/c1/favoritos/barberia', {
      negocioId: 'barberia',
      creadoEn: Timestamp.fromMillis(1000),
    });
    db.sembrar('usuarios/c1/favoritos/b2', {
      negocioId: 'b2',
      creadoEn: Timestamp.fromMillis(2000),
    });
    const r = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([
      'b2',
      'barberia',
    ]);
  });

  it('negocio no visible: GET lo omite, PUT 404 en español, y reaparece al volver a ser visible', async () => {
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    db.sembrar('negocios/barberia', {
      nombre: 'Barbería',
      activo: true,
      visible: false,
    });
    const oculto = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(oculto.body).toEqual({ items: [] });
    const r = await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(404);
    expect(r.body.message).toBe(MENSAJE_NEGOCIO_NO_DISPONIBLE);
    expect(favoritosDe('c1')).toHaveLength(1);
    db.sembrar('negocios/barberia', {
      nombre: 'Barbería',
      activo: true,
      visible: true,
    });
    const vuelve = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(vuelve.body.items).toHaveLength(1);
  });

  it('PUT 404 si el negocio no existe y con ids inválidos, sin escribir', async () => {
    for (const id of ['fantasma', '..', '.', '__x__', 'a%2Fb']) {
      await http()
        .put(`/favoritos/negocios/${id}`)
        .auth('c1', { type: 'bearer' })
        .expect(404);
    }
    expect(db.documentos('usuarios')).toHaveLength(0);
    expect(db.almacen.size).toBe(1);
  });

  it('DELETE quita el favorito y responde 204 siempre', async () => {
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http()
      .delete('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    expect(favoritosDe('c1')).toHaveLength(0);
    await http()
      .delete('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http()
      .delete('/favoritos/negocios/fantasma')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http()
      .delete('/favoritos/negocios/..')
      .auth('c1', { type: 'bearer' })
      .expect((r) => {
        if (![204, 404].includes(r.status))
          throw new Error(`status ${r.status}`);
      });
  });

  it('tope: con el máximo guardado uno nuevo da 409 sin escribir y uno repetido 204', async () => {
    db.sembrar('negocios/nuevo', { nombre: 'N', activo: true, visible: true });
    for (let i = 0; i < MAX_FAVORITOS_NEGOCIOS; i++) {
      db.sembrar(`negocios/x${i}`, {
        nombre: `X${i}`,
        activo: true,
        visible: true,
      });
      db.sembrar(`usuarios/c1/favoritos/x${i}`, {
        negocioId: `x${i}`,
        creadoEn: Timestamp.fromMillis(i),
      });
    }
    const r = await http()
      .put('/favoritos/negocios/nuevo')
      .auth('c1', { type: 'bearer' })
      .expect(409);
    expect(r.body.message).toBe(MENSAJE_FAVORITOS_LLENOS);
    expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_NEGOCIOS);
    await http()
      .put('/favoritos/negocios/x5')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http()
      .put('/favoritos/negocios/nuevo')
      .auth('c2', { type: 'bearer' })
      .expect(204);
  });

  const rutas = [
    ['get', '/favoritos/negocios'],
    ['put', '/favoritos/negocios/barberia'],
    ['delete', '/favoritos/negocios/barberia'],
  ] as const;
  it.each(rutas)(
    '%s %s: una cuenta de negocio recibe 403 sin escribir',
    async (metodo, ruta) => {
      await http()
        [metodo](ruta)
        .auth('negocio1', { type: 'bearer' })
        .expect(403);
      expect(db.documentos('usuarios')).toHaveLength(0);
    },
  );
  it.each(rutas)(
    '%s %s: sin token o con token inválido recibe 401',
    async (metodo, ruta) => {
      await http()[metodo](ruta).expect(401);
      await http()
        [metodo](ruta)
        .auth('invalido', { type: 'bearer' })
        .expect(401);
      expect(db.documentos('usuarios')).toHaveLength(0);
    },
  );
});
