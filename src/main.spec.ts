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

const origenes = ['http://localhost:5173', 'http://localhost:4173'];

it('expone por HTTP los metadatos de servicios a la PWA en otro origen', async () => {
  const modulo = await Test.createTestingModule({
    providers: [
      {
        provide: ConfigService,
        useValue: {
          get: (clave: string) => (clave === 'corsOrigenes' ? origenes : 0),
        },
      },
    ],
  }).compile();
  app = modulo.createNestApplication();
  vi.mocked(NestFactory).create.mockResolvedValue(app);
  await import('./main.js');

  // Tanto el dev (5173) como el preview/installable (4173) pueden llamar a la API.
  for (const origen of origenes) {
    const respuesta = await request(app.getHttpServer())
      .delete('/servicio-simulado')
      .set('Origin', origen);
    expect(respuesta.headers['access-control-allow-origin']).toBe(origen);
    const expuestos = String(respuesta.headers['access-control-expose-headers'])
      .toLowerCase()
      .split(',');
    expect(expuestos).toContain('x-servicios-activos');
    expect(expuestos).toContain('x-visible');
  }
});
