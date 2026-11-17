import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { ReservasNegocioService } from '../src/reservas/reservas-negocio.service.js';

describe('Permisos de reservas del negocio por HTTP', () => {
  let app: INestApplication;
  const listar = vi.fn().mockResolvedValue({ items: [], siguiente: null });
  const obtenerDetalle = vi.fn().mockResolvedValue({ id: 'res_1' });
  const aceptar = vi
    .fn()
    .mockResolvedValue({ id: 'res_1', estado: 'confirmada' });
  const rechazar = vi
    .fn()
    .mockResolvedValue({ id: 'res_1', estado: 'rechazada' });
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
      .useValue({ listar, obtenerDetalle, aceptar, rechazar })
      .compile();
    app = modulo.createNestApplication();
    await app.init();
  });
  beforeEach(() => {
    listar.mockClear();
    obtenerDetalle.mockClear();
    aceptar.mockClear();
    rechazar.mockClear();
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
  it('responde 401 sin token al consultar el detalle de una reserva', async () => {
    await request(app.getHttpServer())
      .get('/reservas/negocio/res_1')
      .expect(401);
    expect(obtenerDetalle).not.toHaveBeenCalled();
  });

  it('responde 403 para un cliente al consultar el detalle de una reserva', async () => {
    await request(app.getHttpServer())
      .get('/reservas/negocio/res_1')
      .set('Authorization', 'Bearer cliente')
      .expect(403);
    expect(obtenerDetalle).not.toHaveBeenCalled();
  });

  it('permite la cuenta de negocio al consultar detalle y transmite su uid e id', async () => {
    await request(app.getHttpServer())
      .get('/reservas/negocio/res_1')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(obtenerDetalle).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
      'res_1',
    );
  });
  it('responde 401 sin token al aceptar una reserva', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/aceptar')
      .expect(401);
    expect(aceptar).not.toHaveBeenCalled();
  });

  it('responde 403 para un cliente al aceptar una reserva', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/aceptar')
      .set('Authorization', 'Bearer cliente')
      .expect(403);
    expect(aceptar).not.toHaveBeenCalled();
  });

  it('permite la cuenta de negocio al aceptar y transmite su uid e id', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/aceptar')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(aceptar).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
      'res_1',
    );
  });

  it('responde 401 sin token al rechazar una reserva', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/rechazar')
      .send({ motivo: 'Motivo de rechazo suficientemente largo.' })
      .expect(401);
    expect(rechazar).not.toHaveBeenCalled();
  });

  it('responde 403 para un cliente al rechazar una reserva', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/rechazar')
      .set('Authorization', 'Bearer cliente')
      .send({ motivo: 'Motivo de rechazo suficientemente largo.' })
      .expect(403);
    expect(rechazar).not.toHaveBeenCalled();
  });

  it('permite la cuenta de negocio al rechazar y transmite su uid, id y dto', async () => {
    await request(app.getHttpServer())
      .patch('/reservas/negocio/res_1/rechazar')
      .set('Authorization', 'Bearer negocio')
      .send({ motivo: 'No hay personal disponible para ese día.' })
      .expect(200);
    expect(rechazar).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
      'res_1',
      expect.objectContaining({ motivo: 'No hay personal disponible para ese día.' }),
    );
  });
});
