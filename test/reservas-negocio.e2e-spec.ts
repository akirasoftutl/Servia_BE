import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { ReservasNegocioService } from '../src/reservas/reservas-negocio.service.js';

describe('Permisos de reservas del negocio por HTTP', () => {
  let app: INestApplication;
  const listar = vi.fn().mockResolvedValue({ items: [], siguiente: null });
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (tipo: string) => ({ uid: 'n1', tipo }),
        }),
      })
      .overrideProvider(ReservasNegocioService)
      .useValue({ listar })
      .compile();
    app = modulo.createNestApplication();
    await app.init();
  });
  beforeEach(() => {
    listar.mockClear();
  });
  afterAll(async () => {
    await app.close();
  });
  it('responde 401 sin token antes de consultar reservas', async () => {
    await request(app.getHttpServer()).get('/reservas/negocio').expect(401);
    expect(listar).not.toHaveBeenCalled();
  });
  it('responde 403 para un cliente antes de consultar reservas', async () => {
    await request(app.getHttpServer())
      .get('/reservas/negocio')
      .set('Authorization', 'Bearer cliente')
      .expect(403);
    expect(listar).not.toHaveBeenCalled();
  });
  it('permite la cuenta de negocio y transmite su uid', async () => {
    await request(app.getHttpServer())
      .get('/reservas/negocio')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(listar).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
      expect.anything(),
    );
  });
});
