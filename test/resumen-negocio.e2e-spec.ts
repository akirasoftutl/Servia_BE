import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { ResumenNegocioService } from '../src/negocios/resumen-negocio.service.js';

describe('GET /negocios/mio/resumen por HTTP (BE#89)', () => {
  let app: INestApplication;
  const resumen = {
    pendientes: 2,
    hoy: 1,
    proximos7Dias: 3,
    serviciosPublicados: 4,
    clientesAtendidos: 0,
    proximas: [],
    generadoEn: '2026-11-19T18:00:00.000Z',
  };
  const obtener = vi.fn().mockResolvedValue(resumen);

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (tipo: string) => ({ uid: 'n1', tipo }),
        }),
      })
      .overrideProvider(ResumenNegocioService)
      .useValue({ obtener })
      .compile();
    app = modulo.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    obtener.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 401 sin token antes de calcular el resumen', async () => {
    await request(app.getHttpServer()).get('/negocios/mio/resumen').expect(401);
    expect(obtener).not.toHaveBeenCalled();
  });

  it('responde 403 para una cuenta de cliente antes de calcular el resumen (RN-07)', async () => {
    await request(app.getHttpServer())
      .get('/negocios/mio/resumen')
      .set('Authorization', 'Bearer cliente')
      .expect(403);
    expect(obtener).not.toHaveBeenCalled();
  });

  it('devuelve 200 con el resumen del negocio del token (RN-46)', async () => {
    const respuesta = await request(app.getHttpServer())
      .get('/negocios/mio/resumen')
      .set('Authorization', 'Bearer negocio')
      .expect(200);

    expect(respuesta.body).toEqual(resumen);
    expect(obtener).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
    );
  });
});
