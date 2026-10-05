import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

// Funciona con o sin credenciales de Firebase en el .env: la API debe arrancar igual.
describe('API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /salud es público y responde 200', async () => {
    const respuesta = await request(app.getHttpServer())
      .get('/salud')
      .expect(200);
    expect(respuesta.body.estado).toBe('ok');
    expect(typeof respuesta.body.firebase).toBe('boolean');
  });
});
