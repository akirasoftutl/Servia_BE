import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { MAX_FAVORITOS_NEGOCIOS } from '../src/favoritos/favoritos.constantes.js';
import {
  crearCuentaCliente,
  crearCuentaNegocio,
  hayEmulador,
  iniciarSesion,
  limpiarEmulador,
} from './emulador.js';

// Firestore real (emulador): getAll, delete, orderBy y, sobre todo, que la
// transacción del tope aguante altas simultáneas. Sin emuladores se omite.
const describirConEmulador = hayEmulador ? describe : describe.skip;

describirConEmulador('Favoritos de negocios con el emulador BE#111', () => {
  let app: INestApplication;
  let uid: string;
  let token: string;
  let tokenNegocio: string;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    configurarApp(app, app.get(ConfigService));
    await app.init();
  });
  beforeEach(async () => {
    await limpiarEmulador();
    uid = await crearCuentaCliente({
      correo: 'c@example.com',
      contrasena: 'secreto123',
      nombre: 'Cliente',
    });
    await crearCuentaNegocio({
      correo: 'n@example.com',
      contrasena: 'secreto123',
      nombre: 'Negocio',
    });
    token = await iniciarSesion('c@example.com', 'secreto123');
    tokenNegocio = await iniciarSesion('n@example.com', 'secreto123');
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const http = () => request(app.getHttpServer());
  const db = () => getFirestore();
  const sembrarNegocios = (n: number, visible = true) =>
    Promise.all(
      Array.from({ length: n }, (_, i) =>
        db()
          .collection('negocios')
          .doc(`neg${i}`)
          .set({
            nombre: `Negocio ${i}`,
            activo: true,
            visible,
            categoriaId: 'cabello-barba',
            tieneHorario: true,
            aceptaReservas: true,
          }),
      ),
    );
  const guardados = async () =>
    (await db().collection(`usuarios/${uid}/favoritos`).get()).size;

  it('flujo completo contra Firestore real: PUT idempotente, GET ordenado, ocultar/reaparecer, DELETE, 401/403', async () => {
    await sembrarNegocios(3);
    for (const i of [0, 1]) {
      await http()
        .put(`/favoritos/negocios/neg${i}`)
        .auth(token, { type: 'bearer' })
        .expect(204);
    }
    const creado = (
      await db().doc(`usuarios/${uid}/favoritos/neg0`).get()
    ).data()!;
    await http()
      .put('/favoritos/negocios/neg0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(
      (await db().doc(`usuarios/${uid}/favoritos/neg0`).get()).data(),
    ).toEqual(creado);
    expect(await guardados()).toBe(2);

    const lista = await http()
      .get('/favoritos/negocios')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(lista.body.items.map((i: { id: string }) => i.id)).toEqual([
      'neg1',
      'neg0',
    ]);

    await db().doc('negocios/neg1').update({ visible: false });
    const sinNeg1 = await http()
      .get('/favoritos/negocios')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(sinNeg1.body.items.map((i: { id: string }) => i.id)).toEqual([
      'neg0',
    ]);
    await http()
      .put('/favoritos/negocios/neg1')
      .auth(token, { type: 'bearer' })
      .expect(404);
    await db().doc('negocios/neg1').update({ visible: true });
    expect(
      (await http().get('/favoritos/negocios').auth(token, { type: 'bearer' }))
        .body.items,
    ).toHaveLength(2);

    await http()
      .put('/favoritos/negocios/inexistente')
      .auth(token, { type: 'bearer' })
      .expect(404);
    await http()
      .delete('/favoritos/negocios/neg0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    await http()
      .delete('/favoritos/negocios/neg0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(await guardados()).toBe(1);

    await http()
      .get('/favoritos/negocios')
      .auth(tokenNegocio, { type: 'bearer' })
      .expect(403);
    await http()
      .put('/favoritos/negocios/neg0')
      .auth(tokenNegocio, { type: 'bearer' })
      .expect(403);
    await http()
      .delete('/favoritos/negocios/neg0')
      .auth(tokenNegocio, { type: 'bearer' })
      .expect(403);
    await http().get('/favoritos/negocios').expect(401);
  });

  it('altas simultáneas no superan el tope: con tope-5 guardados y 25 PUT a la vez quedan exactamente tope', async () => {
    const total = MAX_FAVORITOS_NEGOCIOS + 20;
    await sembrarNegocios(total);
    const previos = MAX_FAVORITOS_NEGOCIOS - 5;
    for (let i = 0; i < previos; i++) {
      await db()
        .doc(`usuarios/${uid}/favoritos/neg${i}`)
        .set({ negocioId: `neg${i}`, creadoEn: Timestamp.fromMillis(i + 1) });
    }
    const respuestas = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        http()
          .put(`/favoritos/negocios/neg${previos + i}`)
          .auth(token, { type: 'bearer' }),
      ),
    );
    const estados = respuestas.map((r) => r.status);
    expect(estados.filter((s) => s === 204)).toHaveLength(5);
    expect(estados.filter((s) => s === 409)).toHaveLength(20);
    expect(await guardados()).toBe(MAX_FAVORITOS_NEGOCIOS);
  }, 60_000);

  it('GET con el tope guardado lee todos y responde del más reciente al más antiguo', async () => {
    await sembrarNegocios(MAX_FAVORITOS_NEGOCIOS);
    for (let i = 0; i < MAX_FAVORITOS_NEGOCIOS; i++) {
      await db()
        .doc(`usuarios/${uid}/favoritos/neg${i}`)
        .set({ negocioId: `neg${i}`, creadoEn: Timestamp.fromMillis(i + 1) });
    }
    const r = await http()
      .get('/favoritos/negocios')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(r.body.items).toHaveLength(MAX_FAVORITOS_NEGOCIOS);
    expect(r.body.items[0].id).toBe(`neg${MAX_FAVORITOS_NEGOCIOS - 1}`);
    expect(r.body.items.at(-1).id).toBe('neg0');
  }, 60_000);
});
