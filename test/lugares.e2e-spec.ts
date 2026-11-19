import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import {
  CLIENTE_HTTP_LUGARES,
  type ClienteHttp,
  MENSAJE_SIN_SUGERENCIAS,
} from '../src/lugares/lugares.service.js';

// Valor ficticio: nunca es una llave real de Google.
const LLAVE = 'llave-falsa-e2e-456';
const RUTA = '/lugares/autocompletar';

// Ninguna prueba sale a internet: si algo llama al fetch global, falla.
const conexionExterna = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
  throw new Error('No se permiten llamadas externas');
});

async function crearApp(clienteHttp?: ClienteHttp) {
  let constructor = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FirebaseService)
    .useValue({
      configurado: false,
      auth: () => ({
        // El token es "tipo" o "tipo:uid" para separar los conteos por negocio.
        verifyIdToken: async (token: string) => {
          const [tipo, uid = tipo] = token.split(':');
          return { uid, tipo };
        },
      }),
    });
  if (clienteHttp) {
    constructor = constructor
      .overrideProvider(CLIENTE_HTTP_LUGARES)
      .useValue(clienteHttp);
  }
  const app = (await constructor.compile()).createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: exceptionFactoryValidacion,
    }),
  );
  await app.init();
  return app;
}

function prediccion(texto: string) {
  return {
    placePrediction: {
      placeId: 'abc',
      types: ['route'],
      text: { text: texto, matches: [] },
    },
  };
}

describe('Autocompletar el domicilio por HTTP sin la llave de Google (Servia_BE#61)', () => {
  let app: INestApplication;
  const llaveOriginal = process.env.GOOGLE_PLACES_API_KEY;

  beforeAll(async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    app = await crearApp();
  });
  afterAll(async () => {
    await app.close();
    if (llaveOriginal !== undefined)
      process.env.GOOGLE_PLACES_API_KEY = llaveOriginal;
  });

  it('la API arranca sin la variable y el resto de rutas funciona', async () => {
    await request(app.getHttpServer()).get('/salud').expect(200);
  });

  it('responde 503 con mensaje en español y sin llamar a Google', async () => {
    const respuesta = await request(app.getHttpServer())
      .get(RUTA)
      .query({ q: 'Blvd López Mateos', sesion: 's1' })
      .set('Authorization', 'Bearer negocio')
      .expect(503);
    expect(respuesta.body.message).toBe(MENSAJE_SIN_SUGERENCIAS);
    expect(conexionExterna).not.toHaveBeenCalled();
  });

  it('responde 401 sin token', async () => {
    await request(app.getHttpServer())
      .get(RUTA)
      .query({ q: 'abc', sesion: 's1' })
      .expect(401);
  });

  it('responde 403 a una cuenta de cliente', async () => {
    await request(app.getHttpServer())
      .get(RUTA)
      .query({ q: 'abc', sesion: 's1' })
      .set('Authorization', 'Bearer cliente')
      .expect(403);
  });
});

describe('Autocompletar el domicilio por HTTP con un cliente falso (Servia_BE#61)', () => {
  let app: INestApplication;
  const llaveOriginal = process.env.GOOGLE_PLACES_API_KEY;
  const clienteHttp = vi.fn<ClienteHttp>();

  beforeAll(async () => {
    process.env.GOOGLE_PLACES_API_KEY = LLAVE;
    app = await crearApp(clienteHttp);
  });
  beforeEach(() => {
    clienteHttp.mockReset();
    clienteHttp.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            suggestions: [1, 2, 3, 4, 5, 6].map((n) =>
              prediccion(`Blvd. López Mateos ${n}, León, Gto., México`),
            ),
          }),
          { status: 200 },
        ),
    );
  });
  afterAll(async () => {
    await app.close();
    if (llaveOriginal === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = llaveOriginal;
  });

  it('una cuenta de negocio recibe hasta 5 sugerencias con texto e identificador opaco', async () => {
    const respuesta = await request(app.getHttpServer())
      .get(RUTA)
      .query({ q: '  Blvd López Mateos León  ', sesion: 'sesion-e2e' })
      .set('Authorization', 'Bearer negocio')
      .expect(200);

    expect(respuesta.body).toEqual(
      [1, 2, 3, 4, 5].map((n) => ({
        texto: `Blvd. López Mateos ${n}, León, Gto., México`,
        lugarId: 'abc',
      })),
    );
    expect(JSON.stringify(respuesta.body)).not.toContain(LLAVE);
    expect(JSON.parse(clienteHttp.mock.calls[0][1]?.body as string)).toEqual({
      input: 'Blvd López Mateos León',
      includedRegionCodes: ['mx'],
      languageCode: 'es',
      sessionToken: 'sesion-e2e',
    });
    expect(conexionExterna).not.toHaveBeenCalled();
  });

  for (const [caso, query, campo] of [
    ['q de 2 letras', { q: 'ab', sesion: 's' }, 'q'],
    ['q de 101 caracteres', { q: 'a'.repeat(101), sesion: 's' }, 'q'],
    ['q solo espacios', { q: '     ', sesion: 's' }, 'q'],
    ['sin sesion', { q: 'abc' }, 'sesion'],
    ['sesion de 37 caracteres', { q: 'abc', sesion: 'a'.repeat(37) }, 'sesion'],
    ['sesion con +', { q: 'abc', sesion: 'abc+def' }, 'sesion'],
  ] as const) {
    it(`responde 400 con ${caso} sin llamar a Google`, async () => {
      const respuesta = await request(app.getHttpServer())
        .get(RUTA)
        .query(query)
        .set('Authorization', 'Bearer negocio')
        .expect(400);
      expect(respuesta.body.camposConError).toEqual([campo]);
      expect(clienteHttp).not.toHaveBeenCalled();
    });
  }

  it('responde 503 si Google falla, sin exponer la llave', async () => {
    clienteHttp.mockResolvedValue(new Response('error', { status: 500 }));
    const respuesta = await request(app.getHttpServer())
      .get(RUTA)
      .query({ q: 'abc', sesion: 's' })
      .set('Authorization', 'Bearer negocio')
      .expect(503);
    expect(respuesta.body.message).toBe(MENSAJE_SIN_SUGERENCIAS);
    expect(JSON.stringify(respuesta.body)).not.toContain(LLAVE);
  });

  it('responde 429 en la petición 31 del minuto y no afecta a otro negocio', async () => {
    const pedir = (token: string) =>
      request(app.getHttpServer())
        .get(RUTA)
        .query({ q: 'abc', sesion: 's' })
        .set('Authorization', `Bearer ${token}`);

    const estados: number[] = [];
    for (let i = 0; i < 31; i++) {
      estados.push((await pedir('negocio:limite')).status);
    }
    expect(estados.slice(0, 30)).toEqual(Array(30).fill(200));
    expect(estados[30]).toBe(429);

    const excedida = await pedir('negocio:limite').expect(429);
    expect(excedida.body.message).toMatch(/Espera un minuto/);
    expect(clienteHttp).toHaveBeenCalledTimes(30);

    await pedir('negocio:otro').expect(200);
  });
});
