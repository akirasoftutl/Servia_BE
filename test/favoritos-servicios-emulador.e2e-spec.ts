import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { MAX_FAVORITOS_SERVICIOS } from '../src/favoritos/favoritos.constantes.js';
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

describirConEmulador('Favoritos de servicios con el emulador BE#122', () => {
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
  const sembrarNegocio = (id: string, visible = true) =>
    db()
      .collection('negocios')
      .doc(id)
      .set({
        nombre: `Negocio ${id}`,
        activo: true,
        visible,
        categoriaId: 'cabello-barba',
        tieneHorario: true,
        aceptaReservas: true,
      });
  const sembrarServicios = async (n: number, negocio = 'neg') => {
    await sembrarNegocio(negocio);
    await Promise.all(
      Array.from({ length: n }, (_, i) =>
        db()
          .doc(`negocios/${negocio}/servicios/s${i}`)
          .set({
            nombre: `Servicio ${i}`,
            precio: 100 + i,
            duracionMin: 30,
            activo: true,
          }),
      ),
    );
  };
  const guardados = async () =>
    (await db().collection(`usuarios/${uid}/favoritosServicios`).get()).size;
  const idsDe = (r: { body: { items: { servicioId: string }[] } }) =>
    r.body.items.map((i) => i.servicioId);

  it('flujo completo contra Firestore real: PUT idempotente, GET ordenado, desactivar/reaparecer, DELETE, 401/403', async () => {
    await sembrarServicios(3);
    for (const i of [0, 1]) {
      await http()
        .put(`/favoritos/servicios/neg/s${i}`)
        .auth(token, { type: 'bearer' })
        .expect(204);
    }
    const ref = db().doc(`usuarios/${uid}/favoritosServicios/neg_s0`);
    const creado = (await ref.get()).data()!;
    expect(creado.negocioId).toBe('neg');
    expect(creado.servicioId).toBe('s0');
    await http()
      .put('/favoritos/servicios/neg/s0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect((await ref.get()).data()).toEqual(creado);
    expect(await guardados()).toBe(2);

    const lista = await http()
      .get('/favoritos/servicios')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(idsDe(lista)).toEqual(['s1', 's0']);
    expect(lista.body.items[0]).toEqual({
      servicioId: 's1',
      nombre: 'Servicio 1',
      precio: 101,
      duracionMin: 30,
      negocioId: 'neg',
      negocioNombre: 'Negocio neg',
      aceptaReservas: true,
    });

    await db().doc('negocios/neg/servicios/s1').update({ activo: false });
    expect(
      idsDe(
        await http()
          .get('/favoritos/servicios')
          .auth(token, { type: 'bearer' })
          .expect(200),
      ),
    ).toEqual(['s0']);
    await http()
      .put('/favoritos/servicios/neg/s1')
      .auth(token, { type: 'bearer' })
      .expect(404);
    await db().doc('negocios/neg/servicios/s1').update({ activo: true });
    expect(
      idsDe(
        await http()
          .get('/favoritos/servicios')
          .auth(token, { type: 'bearer' }),
      ),
    ).toEqual(['s1', 's0']);

    await db().doc('negocios/neg').update({ visible: false });
    expect(
      (
        await http()
          .get('/favoritos/servicios')
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.items,
    ).toEqual([]);
    await db().doc('negocios/neg').update({ visible: true });

    await http()
      .put('/favoritos/servicios/neg/inexistente')
      .auth(token, { type: 'bearer' })
      .expect(404);
    await http()
      .delete('/favoritos/servicios/neg/s0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    await http()
      .delete('/favoritos/servicios/neg/s0')
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(await guardados()).toBe(1);

    for (const [metodo, ruta] of [
      ['get', '/favoritos/servicios'],
      ['put', '/favoritos/servicios/neg/s0'],
      ['delete', '/favoritos/servicios/neg/s0'],
    ] as const) {
      await http()
        [metodo](ruta)
        .auth(tokenNegocio, { type: 'bearer' })
        .expect(403);
      await http()[metodo](ruta).expect(401);
    }
  });

  it('altas simultáneas no superan el tope: con tope-5 guardados y 25 PUT a la vez quedan exactamente tope', async () => {
    await sembrarServicios(MAX_FAVORITOS_SERVICIOS + 20);
    const previos = MAX_FAVORITOS_SERVICIOS - 5;
    for (let i = 0; i < previos; i++) {
      await db()
        .doc(`usuarios/${uid}/favoritosServicios/neg_s${i}`)
        .set({
          negocioId: 'neg',
          servicioId: `s${i}`,
          creadoEn: Timestamp.fromMillis(i + 1),
        });
    }
    const respuestas = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        http()
          .put(`/favoritos/servicios/neg/s${previos + i}`)
          .auth(token, { type: 'bearer' }),
      ),
    );
    const estados = respuestas.map((r) => r.status);
    expect(estados.filter((s) => s === 204)).toHaveLength(5);
    expect(estados.filter((s) => s === 409)).toHaveLength(20);
    expect(await guardados()).toBe(MAX_FAVORITOS_SERVICIOS);
  }, 60_000);

  it('GET con el tope guardado lee todos y responde del más reciente al más antiguo', async () => {
    await sembrarServicios(MAX_FAVORITOS_SERVICIOS);
    for (let i = 0; i < MAX_FAVORITOS_SERVICIOS; i++) {
      await db()
        .doc(`usuarios/${uid}/favoritosServicios/neg_s${i}`)
        .set({
          negocioId: 'neg',
          servicioId: `s${i}`,
          creadoEn: Timestamp.fromMillis(i + 1),
        });
    }
    const r = await http()
      .get('/favoritos/servicios')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(r.body.items).toHaveLength(MAX_FAVORITOS_SERVICIOS);
    expect(r.body.items[0].servicioId).toBe(`s${MAX_FAVORITOS_SERVICIOS - 1}`);
    expect(r.body.items.at(-1).servicioId).toBe('s0');
  }, 60_000);
});
