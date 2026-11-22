import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import {
  CLIENTE_HTTP_LUGARES,
  type ClienteHttp,
  MENSAJE_SIN_DETALLE,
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
      location: { latitude: 21.1, longitude: -101.6 },
      apiKey: LLAVE,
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

describe('Detalle del domicilio por HTTP (Servia_BE#96)', () => {
  const RUTA_DETALLE = '/lugares/detalle';
  const llaveOriginal = process.env.GOOGLE_PLACES_API_KEY;
  const clienteHttp = vi.fn<ClienteHttp>();
  let app: INestApplication;
  let appSinLlave: INestApplication;

  const respuestaGoogle = () =>
    new Response(
      JSON.stringify({
        addressComponents: [
          { longText: 'Blvd. Adolfo López Mateos', types: ['route'] },
          { longText: '123', types: ['street_number'] },
          { longText: 'Centro', types: ['sublocality_level_1', 'political'] },
          { longText: '37000', types: ['postal_code'] },
          { longText: 'León', types: ['locality', 'political'] },
          { longText: 'CDMX', types: ['administrative_area_level_1'] },
        ],
        location: { latitude: 21.1, longitude: -101.6 },
      }),
      { status: 200 },
    );
  const pedir = (query: Record<string, string>, token = 'negocio') =>
    request(app.getHttpServer())
      .get(RUTA_DETALLE)
      .query(query)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    appSinLlave = await crearApp();
    process.env.GOOGLE_PLACES_API_KEY = LLAVE;
    app = await crearApp(clienteHttp);
  });
  beforeEach(() => {
    clienteHttp.mockReset();
    clienteHttp.mockImplementation(async () => respuestaGoogle());
  });
  afterAll(async () => {
    await app.close();
    await appSinLlave.close();
    if (llaveOriginal === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = llaveOriginal;
  });

  it('C1 una cuenta de negocio recibe los campos separados y ubicación, sin datos crudos ni llave', async () => {
    const respuesta = await pedir({
      lugarId: 'ChIJ_abc',
      sesion: 'sesion-e2e',
    });
    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({
      calle: 'Blvd. Adolfo López Mateos',
      numeroExterior: '123',
      colonia: 'Centro',
      codigoPostal: '37000',
      municipio: 'León',
      estado: 'Ciudad de México',
      ubicacion: { lat: 21.1, lng: -101.6 },
    });
    expect(JSON.stringify(respuesta.body)).not.toContain(LLAVE);
    const [destino, opciones] = clienteHttp.mock.calls[0];
    const url = new URL(destino as string);
    expect(url.pathname).toBe('/v1/places/ChIJ_abc');
    expect(url.searchParams.get('sessionToken')).toBe('sesion-e2e');
    expect(opciones?.headers).toMatchObject({
      'X-Goog-FieldMask': 'addressComponents,location',
    });
    expect(conexionExterna).not.toHaveBeenCalled();
  });

  it('HU-N104 C1 sin location devuelve ubicacion null por HTTP', async () => {
    clienteHttp.mockResolvedValue(
      new Response(JSON.stringify({ addressComponents: [] })),
    );
    const respuesta = await pedir({ lugarId: 'abc', sesion: 's' }).expect(200);
    expect(respuesta.body.ubicacion).toBeNull();
  });

  it('C4 responde 401 sin token y 403 a una cuenta de cliente, sin llamar a Google', async () => {
    await request(app.getHttpServer())
      .get(RUTA_DETALLE)
      .query({ lugarId: 'abc', sesion: 's' })
      .expect(401);
    await pedir({ lugarId: 'abc', sesion: 's' }, 'cliente').expect(403);
    expect(clienteHttp).not.toHaveBeenCalled();
  });

  for (const [caso, query, campo] of [
    ['sin lugarId', { sesion: 's' }, 'lugarId'],
    [
      'lugarId de 301 caracteres',
      { lugarId: 'a'.repeat(301), sesion: 's' },
      'lugarId',
    ],
    ['lugarId solo espacios', { lugarId: '   ', sesion: 's' }, 'lugarId'],
    ['sin sesion', { lugarId: 'abc' }, 'sesion'],
    ['sesion con +', { lugarId: 'abc', sesion: 'a+b' }, 'sesion'],
  ] as const) {
    it(`C4 responde 400 con ${caso} sin llamar a Google`, async () => {
      const respuesta = await pedir(query).expect(400);
      expect(respuesta.body.camposConError).toEqual([campo]);
      expect(clienteHttp).not.toHaveBeenCalled();
    });
  }

  it('C5 responde 503 en español si Google falla, sin exponer la llave', async () => {
    clienteHttp.mockResolvedValue(new Response(LLAVE, { status: 404 }));
    const respuesta = await pedir({ lugarId: 'inventado', sesion: 's' }).expect(
      503,
    );
    expect(respuesta.body.message).toBe(MENSAJE_SIN_DETALLE);
    expect(JSON.stringify(respuesta.body)).not.toContain(LLAVE);
  });

  it('C5 responde 503 sin llave y el resto de la API sigue funcionando', async () => {
    const respuesta = await request(appSinLlave.getHttpServer())
      .get(RUTA_DETALLE)
      .query({ lugarId: 'abc', sesion: 's' })
      .set('Authorization', 'Bearer negocio')
      .expect(503);
    expect(respuesta.body.message).toBe(MENSAJE_SIN_DETALLE);
    await request(appSinLlave.getHttpServer()).get('/salud').expect(200);
  });

  it('C5 responde 429 en la petición 31 del minuto compartida con el autocompletar', async () => {
    const autocompletar = (token: string) =>
      request(app.getHttpServer())
        .get(RUTA)
        .query({ q: 'abc', sesion: 's' })
        .set('Authorization', `Bearer ${token}`);
    for (let i = 0; i < 15; i++) {
      await autocompletar('negocio:mixto').expect(200);
      await pedir({ lugarId: 'abc', sesion: 's' }, 'negocio:mixto').expect(200);
    }
    const excedida = await pedir(
      { lugarId: 'abc', sesion: 's' },
      'negocio:mixto',
    ).expect(429);
    expect(excedida.body.message).toMatch(/Espera un minuto/);
    await pedir({ lugarId: 'abc', sesion: 's' }, 'negocio:otro').expect(200);
  });
});
