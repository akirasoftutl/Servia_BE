import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { SupabaseService } from '../src/comun/supabase/supabase.service.js';
import { MAX_IMAGENES_SERVICIO } from '../src/negocios/imagenes-servicio.util.js';
import {
  crearCuentaCliente,
  crearCuentaNegocio,
  hayEmulador,
  iniciarSesion,
  limpiarEmulador,
} from './emulador.js';
import { jpegValido, StorageFalso } from './storage-falso.js';

// Firestore real (emulador) con Supabase simulado: lo que el doble en memoria no
// prueba, la transacción del tope de 3 imágenes y la eliminación del servicio
// con su subcolección real. Sin emuladores se omite.
const describirConEmulador = hayEmulador ? describe : describe.skip;

describirConEmulador('Imágenes de servicio con el emulador BE#114', () => {
  let app: INestApplication;
  let uid: string;
  let token: string;
  let tokenCliente: string;
  const storage = new StorageFalso();

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SupabaseService)
      .useValue(storage)
      .compile();
    app = modulo.createNestApplication();
    configurarApp(app, app.get(ConfigService));
    await app.init();
  });
  beforeEach(async () => {
    await limpiarEmulador();
    storage.archivos.clear();
    storage.eliminados.length = 0;
    uid = await crearCuentaNegocio({
      correo: 'n@example.com',
      contrasena: 'secreto123',
      nombre: 'Negocio',
    });
    await crearCuentaCliente({
      correo: 'c@example.com',
      contrasena: 'secreto123',
      nombre: 'Cliente',
    });
    token = await iniciarSesion('n@example.com', 'secreto123');
    tokenCliente = await iniciarSesion('c@example.com', 'secreto123');
    await getFirestore()
      .doc(`negocios/${uid}`)
      .update({ perfilCompleto: true, visible: true });
    await getFirestore().doc(`negocios/${uid}/servicios/srv1`).set({
      nombre: 'Corte',
      descripcion: 'Corte clásico',
      precio: 100,
      duracionMin: 30,
      activo: true,
      tuvoReservas: false,
    });
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const http = () => request(app.getHttpServer());
  const subir = () =>
    http()
      .post('/negocios/mio/servicios/srv1/imagenes')
      .set('Authorization', `Bearer ${token}`)
      .attach('archivo', jpegValido(), 'foto.jpg');
  const imagenes = async () =>
    (await getFirestore().doc(`negocios/${uid}/servicios/srv1`).get()).data()
      ?.imagenes;

  it('flujo completo: subir 3, la cuarta 409, leer público, quitar una y eliminar el servicio borra los archivos', async () => {
    const subidas = [];
    for (let i = 0; i < MAX_IMAGENES_SERVICIO; i++) {
      subidas.push((await subir().expect(201)).body);
    }
    await subir().expect(409);
    expect(await imagenes()).toEqual(subidas);
    expect(storage.archivos.size).toBe(3);

    const publico = await http()
      .get(`/negocios/${uid}/servicios/srv1`)
      .expect(200);
    expect(publico.body.imagenes).toEqual(subidas);

    await http()
      .delete(`/negocios/mio/servicios/srv1/imagenes/${subidas[0].id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    expect(await imagenes()).toEqual(subidas.slice(1));
    expect(storage.archivos.size).toBe(2);

    await http()
      .delete('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    expect(storage.archivos.size).toBe(0);
    expect(
      (await getFirestore().doc(`negocios/${uid}/servicios/srv1`).get()).exists,
    ).toBe(false);
  });

  it('subidas simultáneas contra Firestore real dejan exactamente 3 imágenes y 3 archivos', async () => {
    const resultados = await Promise.all(
      Array.from({ length: 6 }, () => subir()),
    );

    expect(resultados.filter((r) => r.status === 201)).toHaveLength(3);
    expect(resultados.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await imagenes()).toHaveLength(3);
    expect(storage.archivos.size).toBe(3);
  });

  it('un cliente recibe 403 y sin token 401', async () => {
    await http()
      .post('/negocios/mio/servicios/srv1/imagenes')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .attach('archivo', jpegValido(), 'foto.jpg')
      .expect(403);
    await http()
      .post('/negocios/mio/servicios/srv1/imagenes')
      .attach('archivo', jpegValido(), 'foto.jpg')
      .expect(401);
    expect(storage.archivos.size).toBe(0);
  });

  it('con reservas el servicio no se elimina (409, D6) y conserva sus archivos', async () => {
    await subir().expect(201);
    await getFirestore()
      .doc(`negocios/${uid}/servicios/srv1`)
      .update({ tuvoReservas: true });

    await http()
      .delete('/negocios/mio/servicios/srv1')
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    expect(await imagenes()).toHaveLength(1);
    expect(storage.archivos.size).toBe(1);
  });
});
