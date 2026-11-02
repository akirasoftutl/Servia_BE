import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';

// Firebase en memoria: el token "cliente" es del uid c1 y el token "negocio" del uid n1.
// Auth guarda el correo de cada cuenta y rechaza correos repetidos como Firebase.
interface Estado {
  usuarios: Map<string, Record<string, unknown>>;
  correosAuth: Map<string, string>;
  fallarFirestore: boolean;
  lecturasFirestore: number;
}

const estado: Estado = {
  usuarios: new Map(),
  correosAuth: new Map(),
  fallarFirestore: false,
  lecturasFirestore: 0,
};

function reiniciar(): void {
  estado.usuarios = new Map<string, Record<string, unknown>>([
    [
      'c1',
      {
        tipo: 'cliente',
        nombre: 'Juan Pérez',
        correo: 'juan@example.com',
        telefono: '4771234567',
        activo: true,
      },
    ],
    [
      'c2',
      {
        tipo: 'cliente',
        nombre: 'Ana López',
        correo: 'ana@example.com',
        telefono: '4770000000',
        activo: true,
      },
    ],
    [
      'n1',
      {
        tipo: 'negocio',
        nombre: 'Barbería',
        correo: 'barberia@example.com',
        telefono: '4779999999',
        activo: true,
      },
    ],
  ]);
  estado.correosAuth = new Map([
    ['c1', 'juan@example.com'],
    ['c2', 'ana@example.com'],
    ['n1', 'barberia@example.com'],
  ]);
  estado.fallarFirestore = false;
  estado.lecturasFirestore = 0;
}

const firebaseDoble = {
  configurado: false,
  auth: () => ({
    verifyIdToken: async (token: string) => {
      if (token === 'cliente') return { uid: 'c1', tipo: 'cliente' };
      if (token === 'negocio') return { uid: 'n1', tipo: 'negocio' };
      throw new Error('token inválido');
    },
    getUser: async (uid: string) => ({
      uid,
      email: estado.correosAuth.get(uid),
    }),
    updateUser: async (uid: string, cambios: { email?: string }) => {
      if (cambios.email) {
        for (const [otro, correo] of estado.correosAuth) {
          if (otro !== uid && correo === cambios.email) {
            throw Object.assign(new Error('ocupado'), {
              code: 'auth/email-already-exists',
            });
          }
        }
        estado.correosAuth.set(uid, cambios.email);
      }
      return { uid };
    },
  }),
  firestore: () => ({
    collection: () => ({
      doc: (uid: string) => ({
        get: async () => ({
          lectura: estado.lecturasFirestore++,
          exists: estado.usuarios.has(uid),
          data: () => estado.usuarios.get(uid),
        }),
        update: async (cambios: Record<string, unknown>) => {
          if (estado.fallarFirestore)
            throw new Error('Firestore no disponible');
          estado.usuarios.set(uid, { ...estado.usuarios.get(uid), ...cambios });
        },
      }),
    }),
  }),
};

describe('Perfil del cliente por HTTP (MVP-05)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue(firebaseDoble)
      .compile();
    app = modulo.createNestApplication();
    // Igual que main.ts.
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
    reiniciar();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /usuarios/yo', () => {
    it('devuelve nombre, correo y teléfono del cliente del token', async () => {
      const respuesta = await request(app.getHttpServer())
        .get('/usuarios/yo')
        .set('Authorization', 'Bearer cliente')
        .expect(200);
      expect(respuesta.body).toEqual({
        nombre: 'Juan Pérez',
        correo: 'juan@example.com',
        telefono: '4771234567',
      });
    });

    it('responde 401 sin token', async () => {
      await request(app.getHttpServer()).get('/usuarios/yo').expect(401);
      expect(estado.lecturasFirestore).toBe(0);
    });

    it('responde 403 a una cuenta de negocio sin leer Firestore (RN-09)', async () => {
      await request(app.getHttpServer())
        .get('/usuarios/yo')
        .set('Authorization', 'Bearer negocio')
        .expect(403);
      expect(estado.lecturasFirestore).toBe(0);
    });
  });
});
