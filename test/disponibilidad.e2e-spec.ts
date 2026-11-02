import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';

// Dobles de Firestore: ejercita HTTP, controlador, guards y cálculo reales.
describe('Disponibilidad pública por HTTP', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const consulta = { where: () => consulta, get: async () => ({ docs: [] }) };
    const negocio = {
      get: async () => ({
        exists: true,
        data: () => ({ visible: true, activo: true, aceptaReservas: true }),
      }),
      collection: (nombre: string) =>
        nombre === 'bloqueos'
          ? consulta
          : {
              doc: () => ({
                get: async () =>
                  nombre === 'servicios'
                    ? {
                        exists: true,
                        data: () => ({ activo: true, duracionMin: 60 }),
                      }
                    : { exists: false, data: () => ({}) },
              }),
            },
    };
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        firestore: () => ({
          collection: (nombre: string) =>
            nombre === 'reservas' ? consulta : { doc: () => negocio },
        }),
      })
      .compile();
    app = modulo.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  it('devuelve el calendario sin token', async () => {
    const respuesta = await request(app.getHttpServer())
      .get('/negocios/n1/servicios/s1/disponibilidad')
      .expect(200);
    expect(respuesta.body).toHaveLength(30);
  });
  it('rechaza una fecha inválida con 400 sin token', async () => {
    await request(app.getHttpServer())
      .get('/negocios/n1/servicios/s1/disponibilidad?fecha=2026-02-30')
      .expect(400);
  });
});
