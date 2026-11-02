import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@nestjs/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nestjs/core')>()),
  NestFactory: { create: vi.fn() },
}));
vi.mock('./app.module.js', () => ({ AppModule: class {} }));
let app: INestApplication;
afterEach(async () => {
  await app?.close();
});

it('expone por HTTP los metadatos de servicios a la PWA en otro origen', async () => {
  const modulo = await Test.createTestingModule({
    providers: [
      {
        provide: ConfigService,
        useValue: {
          get: (clave: string) =>
            clave === 'corsOrigenes' ? ['http://localhost:5173'] : 0,
        },
      },
    ],
  }).compile();
  app = modulo.createNestApplication();
  vi.mocked(NestFactory).create.mockResolvedValue(app);
  await import('./main.js');
  const respuesta = await request(app.getHttpServer())
    .delete('/servicio-simulado')
    .set('Origin', 'http://localhost:5173');
  expect(respuesta.headers['access-control-allow-origin']).toBe(
    'http://localhost:5173',
  );
  const expuestos = String(respuesta.headers['access-control-expose-headers'])
    .toLowerCase()
    .split(',');
  expect(expuestos).toContain('x-servicios-activos');
  expect(expuestos).toContain('x-visible');
});
