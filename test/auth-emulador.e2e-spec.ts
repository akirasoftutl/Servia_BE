import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import {
  desactivarCuenta,
  hayEmulador,
  iniciarSesion,
  limpiarEmulador,
} from './emulador.js';

// Sin los emuladores la suite se omite: `npm test` no depende de Java.
const describirConEmulador = hayEmulador ? describe : describe.skip;

const CLIENTE = {
  nombre: 'Ana Cliente',
  correo: 'ana@example.com',
  telefono: '4771234567',
  contrasena: 'secreto123',
};

const NEGOCIO = {
  nombreNegocio: 'Barbería El Bigote',
  correo: 'barberia@example.com',
  telefono: '4777654321',
  contrasena: 'secreto123',
};

describe('Registro y sesión con el emulador de Firebase (MVP-01, MVP-02, MVP-03)', () => {
  let app: INestApplication;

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
  });

  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const servidor = () => app.getHttpServer();

  const registrarCliente = async () => {
    const respuesta = await request(servidor())
      .post('/auth/registro/cliente')
      .send(CLIENTE)
      .expect(201);
    const token = await iniciarSesion(CLIENTE.correo, CLIENTE.contrasena);
    return { uid: respuesta.body.id as string, token };
  };

  const registrarNegocio = async () => {
    const respuesta = await request(servidor())
      .post('/auth/registro/negocio')
      .send(NEGOCIO)
      .expect(201);
    const token = await iniciarSesion(NEGOCIO.correo, NEGOCIO.contrasena);
    return { uid: respuesta.body.id as string, token };
  };

  describirConEmulador('POST /auth/registro/cliente', () => {
    it('responde 201, guarda el reclamo y el perfil sin contraseña', async () => {
      const respuesta = await request(servidor())
        .post('/auth/registro/cliente')
        .send(CLIENTE)
        .expect(201);

      expect(respuesta.body).toMatchObject({
        nombre: CLIENTE.nombre,
        correo: CLIENTE.correo,
        telefono: CLIENTE.telefono,
        tipo: 'cliente',
        activo: true,
      });
      expect(respuesta.body.id).toEqual(expect.any(String));

      const uid = respuesta.body.id as string;
      const usuarioAuth = await getAuth().getUser(uid);
      expect(usuarioAuth.customClaims).toMatchObject({ tipo: 'cliente' });

      const documento = await getFirestore()
        .collection('usuarios')
        .doc(uid)
        .get();
      expect(documento.exists).toBe(true);
      const datos = documento.data() ?? {};
      expect(datos).toMatchObject({
        tipo: 'cliente',
        nombre: CLIENTE.nombre,
        correo: CLIENTE.correo,
        telefono: CLIENTE.telefono,
        activo: true,
      });
      expect(datos).not.toHaveProperty('contrasena');
      expect(datos).not.toHaveProperty('password');
      expect(datos.creadoEn).toBeDefined();
      expect(datos.actualizadoEn).toBeDefined();
    });
  });

  describirConEmulador('POST /auth/registro/negocio', () => {
    it('responde 201 y crea el perfil y el negocio con perfilCompleto false', async () => {
      const respuesta = await request(servidor())
        .post('/auth/registro/negocio')
        .send(NEGOCIO)
        .expect(201);

      expect(respuesta.body).toMatchObject({
        nombreNegocio: NEGOCIO.nombreNegocio,
        correo: NEGOCIO.correo,
        telefono: NEGOCIO.telefono,
        tipo: 'negocio',
        perfilCompleto: false,
      });

      const uid = respuesta.body.id as string;
      const usuarioAuth = await getAuth().getUser(uid);
      expect(usuarioAuth.customClaims).toMatchObject({ tipo: 'negocio' });

      const usuario = await getFirestore()
        .collection('usuarios')
        .doc(uid)
        .get();
      expect(usuario.exists).toBe(true);
      expect(usuario.data()).toMatchObject({
        tipo: 'negocio',
        nombre: NEGOCIO.nombreNegocio,
        correo: NEGOCIO.correo,
        telefono: NEGOCIO.telefono,
        activo: true,
      });
      expect(usuario.data()).not.toHaveProperty('contrasena');
      expect(usuario.data()).not.toHaveProperty('password');

      const negocio = await getFirestore()
        .collection('negocios')
        .doc(uid)
        .get();
      expect(negocio.exists).toBe(true);
      expect(negocio.data()).toMatchObject({
        uidDueno: uid,
        nombre: NEGOCIO.nombreNegocio,
        perfilCompleto: false,
        activo: true,
      });
    });
  });

  describirConEmulador('Correo repetido (RN-02)', () => {
    it('un correo de cliente responde 409 en los dos registros', async () => {
      await request(servidor())
        .post('/auth/registro/cliente')
        .send(CLIENTE)
        .expect(201);

      await request(servidor())
        .post('/auth/registro/cliente')
        .send(CLIENTE)
        .expect(409);

      await request(servidor())
        .post('/auth/registro/negocio')
        .send({ ...NEGOCIO, correo: CLIENTE.correo })
        .expect(409);

      expect((await getAuth().listUsers()).users).toHaveLength(1);
    });

    it('un correo de negocio responde 409 en los dos registros', async () => {
      await request(servidor())
        .post('/auth/registro/negocio')
        .send(NEGOCIO)
        .expect(201);

      await request(servidor())
        .post('/auth/registro/negocio')
        .send(NEGOCIO)
        .expect(409);

      await request(servidor())
        .post('/auth/registro/cliente')
        .send({ ...CLIENTE, correo: NEGOCIO.correo })
        .expect(409);

      expect((await getAuth().listUsers()).users).toHaveLength(1);
    });
  });

  describirConEmulador('Validación de los registros (RN-05, RN-09)', () => {
    it.each([
      ['cliente sin nombre', '/auth/registro/cliente', { ...CLIENTE, nombre: '' }, 'nombre'],
      [
        'cliente con correo inválido',
        '/auth/registro/cliente',
        { ...CLIENTE, correo: 'ana.example.com' },
        'correo',
      ],
      [
        'cliente con contraseña corta',
        '/auth/registro/cliente',
        { ...CLIENTE, contrasena: '1234567' },
        'contrasena',
      ],
      [
        'negocio sin nombre',
        '/auth/registro/negocio',
        { ...NEGOCIO, nombreNegocio: '' },
        'nombreNegocio',
      ],
      [
        'negocio con correo inválido',
        '/auth/registro/negocio',
        { ...NEGOCIO, correo: 'barberia.example.com' },
        'correo',
      ],
      [
        'negocio con contraseña corta',
        '/auth/registro/negocio',
        { ...NEGOCIO, contrasena: '1234567' },
        'contrasena',
      ],
      [
        'negocio sin teléfono',
        '/auth/registro/negocio',
        { ...NEGOCIO, telefono: '' },
        'telefono',
      ],
    ])('responde 400 con %s', async (_caso, ruta, cuerpo, campo) => {
      const respuesta = await request(servidor())
        .post(ruta)
        .send(cuerpo)
        .expect(400);

      expect(respuesta.body.camposConError).toContain(campo);
      expect((await getAuth().listUsers()).users).toHaveLength(0);
      expect((await getFirestore().collection('usuarios').get()).empty).toBe(
        true,
      );
    });
  });

  describirConEmulador('GET /auth/yo (RN-08, RN-09)', () => {
    it('responde 401 sin token', async () => {
      await request(servidor()).get('/auth/yo').expect(401);
    });

    it('responde 401 con un token inválido', async () => {
      await request(servidor())
        .get('/auth/yo')
        .set('Authorization', 'Bearer token-invalido')
        .expect(401);
    });

    it('devuelve los datos y el tipo del cliente', async () => {
      const { uid, token } = await registrarCliente();

      const respuesta = await request(servidor())
        .get('/auth/yo')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(respuesta.body).toEqual({
        uid,
        nombre: CLIENTE.nombre,
        correo: CLIENTE.correo,
        tipo: 'cliente',
      });
    });

    it('devuelve el negocioId cuando la cuenta es de negocio', async () => {
      const { uid, token } = await registrarNegocio();

      const respuesta = await request(servidor())
        .get('/auth/yo')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(respuesta.body).toEqual({
        uid,
        nombre: NEGOCIO.nombreNegocio,
        correo: NEGOCIO.correo,
        tipo: 'negocio',
        negocioId: uid,
      });
    });

    it('responde 403 si la cuenta está desactivada', async () => {
      const { uid, token } = await registrarCliente();
      await desactivarCuenta(uid);

      await request(servidor())
        .get('/auth/yo')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    });
  });
});
