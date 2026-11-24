import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { CATEGORIAS_SERVICIO_INICIALES } from '../src/negocios/categorias-servicio.util.js';
import {
  crearCuentaNegocio,
  hayEmulador,
  iniciarSesion,
  limpiarEmulador,
} from './emulador.js';

// Firestore real (emulador): lo que el doble en memoria no prueba. El catálogo
// se siembra solo la primera vez, PUT usa update y por eso conserva `imagenes`,
// y cambiar la categoría del negocio quita la del servicio en un lote.
const describirConEmulador = hayEmulador ? describe : describe.skip;

describirConEmulador('Categorías por servicio con el emulador BE#120', () => {
  let app: INestApplication;
  let uid: string;
  let token: string;
  const IMAGENES = [{ id: 'img1', url: 'https://cdn.example/img1.jpg' }];
  const SERVICIO = {
    nombre: 'Corte',
    descripcion: 'Corte clásico',
    precio: 100,
    duracionMin: 30,
  };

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
    uid = await crearCuentaNegocio({
      correo: 'n@example.com',
      contrasena: 'secreto123',
      nombre: 'Negocio',
    });
    token = await iniciarSesion('n@example.com', 'secreto123');
    await getFirestore().doc(`negocios/${uid}`).update({
      perfilCompleto: true,
      visible: true,
      categoriaId: 'cabello-barba',
    });
    await getFirestore()
      .doc(`negocios/${uid}/servicios/srv1`)
      .set({
        ...SERVICIO,
        activo: true,
        tuvoReservas: false,
        imagenes: IMAGENES,
      });
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const http = () => request(app.getHttpServer());
  const servicio = async () =>
    (await getFirestore().doc(`negocios/${uid}/servicios/srv1`).get()).data();

  it('GET /categorias-servicio siembra el catálogo la primera vez y es idempotente', async () => {
    const esperadas = CATEGORIAS_SERVICIO_INICIALES.filter(
      (c) => c.categoriaId === 'cabello-barba',
    );
    const r = await http()
      .get('/categorias-servicio?categoriaId=cabello-barba')
      .expect(200);
    expect(r.body.map((c: { id: string }) => c.id)).toEqual(
      esperadas.map((c) => c.id),
    );
    await http().get('/categorias-servicio').expect(200);
    const total = (await getFirestore().collection('categoriasServicio').get())
      .size;
    expect(total).toBe(CATEGORIAS_SERVICIO_INICIALES.length);
    await http().get('/categorias-servicio?categoriaId=no-existe').expect(404);
  });

  it('PUT asigna la categoría y CONSERVA imagenes y tuvoReservas (update, no set); null la quita', async () => {
    const id = CATEGORIAS_SERVICIO_INICIALES.find(
      (c) => c.categoriaId === 'cabello-barba',
    )!.id;
    const r = await http()
      .put('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...SERVICIO, categoriaServicioId: id })
      .expect(200);
    expect(r.body.categoriaServicio.id).toBe(id);
    expect(r.body.imagenes).toEqual(IMAGENES);
    expect((await servicio())?.categoriaServicioId).toBe(id);
    expect((await servicio())?.imagenes).toEqual(IMAGENES);

    await http()
      .put('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...SERVICIO, categoriaServicioId: null })
      .expect(200);
    expect((await servicio())?.categoriaServicioId).toBeNull();
    expect((await servicio())?.imagenes).toEqual(IMAGENES);
  });

  it('una categoría de otra categoría del negocio responde 400 y no escribe', async () => {
    const ajena = CATEGORIAS_SERVICIO_INICIALES.find(
      (c) => c.categoriaId === 'fitness',
    )!.id;
    await http()
      .put('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...SERVICIO, nombre: 'Cambiado', categoriaServicioId: ajena })
      .expect(400);
    expect((await servicio())?.nombre).toBe('Corte');
  });

  it('cambiar la categoría del negocio quita categoriaServicioId y conserva la personalizada', async () => {
    const id = CATEGORIAS_SERVICIO_INICIALES.find(
      (c) => c.categoriaId === 'cabello-barba',
    )!.id;
    await http()
      .put('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...SERVICIO, categoriaServicioId: id })
      .expect(200);
    await getFirestore()
      .doc(`negocios/${uid}/servicios/srv2`)
      .set({
        ...SERVICIO,
        activo: false,
        categoriaServicioId: null,
        categoriaPersonalizada: 'Novias',
      });
    await http().get('/categorias').expect(200);
    await http()
      .put('/negocios/mio')
      .set('Authorization', `Bearer ${token}`)
      .send({ categoriaId: 'fitness' })
      .expect(200);
    expect((await servicio())?.categoriaServicioId).toBeNull();
    expect((await servicio())?.imagenes).toEqual(IMAGENES);
    const srv2 = (
      await getFirestore().doc(`negocios/${uid}/servicios/srv2`).get()
    ).data();
    expect(srv2?.categoriaPersonalizada).toBe('Novias');
  });

  it('GET /negocios?q= (BE#110) no cambia: la personalizada no entra en la búsqueda global', async () => {
    await http()
      .put('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...SERVICIO, categoriaPersonalizada: 'Novias' })
      .expect(200);
    const porNombre = await http().get('/negocios?q=corte').expect(200);
    expect(JSON.stringify(porNombre.body)).toContain(uid);
    const porCategoria = await http().get('/negocios?q=novias').expect(200);
    expect(JSON.stringify(porCategoria.body)).not.toContain(uid);
    expect(JSON.stringify(porCategoria.body)).not.toContain(
      'categoriaPersonalizada',
    );
  });
});
