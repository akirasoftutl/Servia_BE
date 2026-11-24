import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import {
  MAX_FAVORITOS_SERVICIOS,
  MENSAJE_FAVORITOS_SERVICIOS_LLENOS,
  MENSAJE_SERVICIO_NO_DISPONIBLE,
} from '../src/favoritos/favoritos.constantes.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// HTTP real, guards, validación y servicio; solo Firebase se sustituye.
// El token es el uid; los uid que empiezan con «n» son de negocio.
describe('Favoritos de servicios por HTTP BE#122', () => {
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
  const barberia = (extra: Record<string, unknown> = {}) => ({
    nombre: 'Barbería',
    activo: true,
    visible: true,
    categoriaId: 'cabello-barba',
    tieneHorario: true,
    aceptaReservas: true,
    telefono: '4771112233',
    correoContacto: 'privado@negocio.mx',
    ...extra,
  });
  const corte = (extra: Record<string, unknown> = {}) => ({
    nombre: 'Corte',
    descripcion: 'Corte clásico',
    precio: 150,
    duracionMin: 30,
    activo: true,
    ...extra,
  });
  beforeEach(() => {
    db = new FirestoreEnMemoria();
    db.sembrar('negocios/barberia', barberia());
    db.sembrar('negocios/barberia/servicios/corte', corte());
  });
  afterAll(async () => {
    await app.close();
  });
  const http = () => request(app.getHttpServer());
  const favoritosDe = (uid: string) =>
    db.documentos(`usuarios/${uid}/favoritosServicios`);
  const ruta = '/favoritos/servicios/barberia/corte';

  it('PUT guarda en la cuenta del token (204), repetirlo no duplica y GET lo devuelve', async () => {
    await http()
      .put(ruta)
      .auth('c1', { type: 'bearer' })
      .expect(204)
      .expect('');
    expect(favoritosDe('c1')[0].ruta).toBe(
      'usuarios/c1/favoritosServicios/barberia_corte',
    );
    const antes = favoritosDe('c1')[0].datos.creadoEn;
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    expect(favoritosDe('c1')).toHaveLength(1);
    expect(favoritosDe('c1')[0].datos.creadoEn).toBe(antes);

    const r = await http()
      .get('/favoritos/servicios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(r.body).toEqual({
      items: [
        {
          servicioId: 'corte',
          nombre: 'Corte',
          precio: 150,
          duracionMin: 30,
          negocioId: 'barberia',
          negocioNombre: 'Barbería',
          aceptaReservas: true,
        },
      ],
    });
    expect(JSON.stringify(r.body)).not.toMatch(
      /privado@negocio|4771112233|Corte clásico/,
    );
  });

  it('no altera los favoritos de negocios (BE#111): siguen en su ruta y funcionan igual', async () => {
    await http()
      .put('/favoritos/negocios/barberia')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    expect(db.documentos('usuarios/c1/favoritos')).toHaveLength(1);
    expect(favoritosDe('c1')).toHaveLength(1);
    const negocios = await http()
      .get('/favoritos/negocios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(negocios.body.items.map((i: { id: string }) => i.id)).toEqual([
      'barberia',
    ]);
  });

  it('el uid sale del token: un cuerpo o una consulta con otro uid se ignora', async () => {
    await http()
      .put(`${ruta}?uid=c2`)
      .auth('c1', { type: 'bearer' })
      .send({ uid: 'c2' })
      .expect(204);
    expect(favoritosDe('c2')).toHaveLength(0);
    expect(favoritosDe('c1')).toHaveLength(1);
  });

  it('RN-46: aislamiento, GET devuelve solo los del cliente y DELETE de otro no toca los ajenos', async () => {
    db.sembrar('negocios/barberia/servicios/barba', corte({ nombre: 'Barba' }));
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    await http()
      .put('/favoritos/servicios/barberia/barba')
      .auth('c2', { type: 'bearer' })
      .expect(204);
    const c1 = await http()
      .get('/favoritos/servicios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(
      c1.body.items.map((i: { servicioId: string }) => i.servicioId),
    ).toEqual(['corte']);
    const c2 = await http()
      .get('/favoritos/servicios')
      .auth('c2', { type: 'bearer' })
      .expect(200);
    expect(
      c2.body.items.map((i: { servicioId: string }) => i.servicioId),
    ).toEqual(['barba']);
    await http()
      .delete('/favoritos/servicios/barberia/barba')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    expect(favoritosDe('c2')).toHaveLength(1);
  });

  it('GET: del más reciente al más antiguo', async () => {
    db.sembrar('negocios/barberia/servicios/barba', corte({ nombre: 'Barba' }));
    db.sembrar('usuarios/c1/favoritosServicios/barberia_corte', {
      negocioId: 'barberia',
      servicioId: 'corte',
      creadoEn: Timestamp.fromMillis(1000),
    });
    db.sembrar('usuarios/c1/favoritosServicios/barberia_barba', {
      negocioId: 'barberia',
      servicioId: 'barba',
      creadoEn: Timestamp.fromMillis(2000),
    });
    const r = await http()
      .get('/favoritos/servicios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(
      r.body.items.map((i: { servicioId: string }) => i.servicioId),
    ).toEqual(['barba', 'corte']);
  });

  it('servicio inactivo: GET lo omite, PUT 404 en español, y reaparece al reactivarlo', async () => {
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    db.sembrar('negocios/barberia/servicios/corte', corte({ activo: false }));
    const oculto = await http()
      .get('/favoritos/servicios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(oculto.body).toEqual({ items: [] });
    const r = await http().put(ruta).auth('c1', { type: 'bearer' }).expect(404);
    expect(r.body.message).toBe(MENSAJE_SERVICIO_NO_DISPONIBLE);
    expect(favoritosDe('c1')).toHaveLength(1);
    db.sembrar('negocios/barberia/servicios/corte', corte());
    const vuelve = await http()
      .get('/favoritos/servicios')
      .auth('c1', { type: 'bearer' })
      .expect(200);
    expect(vuelve.body.items).toHaveLength(1);
  });

  it('negocio no visible: GET lo omite, PUT 404 en español, y reaparece al volver a ser visible', async () => {
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    db.sembrar('negocios/barberia', barberia({ visible: false }));
    expect(
      (await http().get('/favoritos/servicios').auth('c1', { type: 'bearer' }))
        .body,
    ).toEqual({ items: [] });
    const r = await http().put(ruta).auth('c1', { type: 'bearer' }).expect(404);
    expect(r.body.message).toBe(MENSAJE_SERVICIO_NO_DISPONIBLE);
    db.sembrar('negocios/barberia', barberia());
    expect(
      (await http().get('/favoritos/servicios').auth('c1', { type: 'bearer' }))
        .body.items,
    ).toHaveLength(1);
  });

  it('PUT 404 si el servicio o el negocio no existen, es de otro negocio o los ids son inválidos, sin escribir', async () => {
    db.sembrar('negocios/otro', barberia());
    db.sembrar('negocios/otro/servicios/x', corte());
    for (const r of [
      '/favoritos/servicios/barberia/fantasma',
      '/favoritos/servicios/fantasma/corte',
      '/favoritos/servicios/barberia/x',
      '/favoritos/servicios/../corte',
      '/favoritos/servicios/barberia/..',
      '/favoritos/servicios/barberia/__x__',
      '/favoritos/servicios/a%2Fb/corte',
      '/favoritos/servicios/barberia/a%2Fb',
    ]) {
      await http().put(r).auth('c1', { type: 'bearer' }).expect(404);
    }
    expect(db.documentos('usuarios')).toHaveLength(0);
  });

  it('DELETE quita el favorito y responde 204 siempre', async () => {
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    await http().delete(ruta).auth('c1', { type: 'bearer' }).expect(204);
    expect(favoritosDe('c1')).toHaveLength(0);
    await http().delete(ruta).auth('c1', { type: 'bearer' }).expect(204);
    await http()
      .delete('/favoritos/servicios/fantasma/nada')
      .auth('c1', { type: 'bearer' })
      .expect(204);
  });

  it('DELETE quita aunque el servicio ya esté inactivo', async () => {
    await http().put(ruta).auth('c1', { type: 'bearer' }).expect(204);
    db.sembrar('negocios/barberia/servicios/corte', corte({ activo: false }));
    await http().delete(ruta).auth('c1', { type: 'bearer' }).expect(204);
    expect(favoritosDe('c1')).toHaveLength(0);
  });

  it('tope: con el máximo guardado uno nuevo da 409 sin escribir y uno repetido 204', async () => {
    for (let i = 0; i < MAX_FAVORITOS_SERVICIOS; i++) {
      db.sembrar(`negocios/barberia/servicios/x${i}`, corte());
      db.sembrar(`usuarios/c1/favoritosServicios/barberia_x${i}`, {
        negocioId: 'barberia',
        servicioId: `x${i}`,
        creadoEn: Timestamp.fromMillis(i),
      });
    }
    const r = await http().put(ruta).auth('c1', { type: 'bearer' }).expect(409);
    expect(r.body.message).toBe(MENSAJE_FAVORITOS_SERVICIOS_LLENOS);
    expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_SERVICIOS);
    await http()
      .put('/favoritos/servicios/barberia/x5')
      .auth('c1', { type: 'bearer' })
      .expect(204);
    await http().put(ruta).auth('c2', { type: 'bearer' }).expect(204);
  });

  const rutas = [
    ['get', '/favoritos/servicios'],
    ['put', ruta],
    ['delete', ruta],
  ] as const;
  it.each(rutas)(
    '%s %s: una cuenta de negocio recibe 403 sin escribir',
    async (metodo, r) => {
      await http()[metodo](r).auth('negocio1', { type: 'bearer' }).expect(403);
      expect(db.documentos('usuarios')).toHaveLength(0);
    },
  );
  it.each(rutas)(
    '%s %s: sin token o con token inválido recibe 401',
    async (metodo, r) => {
      await http()[metodo](r).expect(401);
      await http()[metodo](r).auth('invalido', { type: 'bearer' }).expect(401);
      expect(db.documentos('usuarios')).toHaveLength(0);
    },
  );
});
