import { Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { CLIENTE_HTTP_MAPA } from '../src/negocios/mapa-estatico.service.js';
import { NegociosService } from '../src/negocios/negocios.service.js';
import { codificarGeohash } from '../src/negocios/geohash.util.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

const LLAVE = 'llave-falsa-http-mapa-119';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=',
  'base64',
);

describe('Mapa del negocio HTTP sin servicios externos (HU-C92/N103)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const http = vi.fn<typeof fetch>();
  const externo = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Llamada externa prohibida');
  });
  const logs = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'].map((m) =>
    vi.spyOn(Logger.prototype, m as 'log').mockImplementation(() => {}),
  );
  const sembrar = (id = 'n1', extra: Record<string, unknown> = {}) =>
    db.sembrar(`negocios/${id}`, {
      nombre: id,
      activo: true,
      visible: true,
      perfilCompleto: true,
      categoriaId: 'cabello-barba',
      tieneHorario: true,
      serviciosActivos: 1,
      aceptaReservas: true,
      ubicacion: { lat: 21.123456, lng: -101.654321 },
      geohash: codificarGeohash(21.123456, -101.654321),
      ...extra,
    });
  async function crear(llave = LLAVE) {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService)
      .useValue(
        new ConfigService({
          googleMapsStatic: { apiKey: llave },
          vencimientoAutomatico: false,
        }),
      )
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        firestore: () => db,
        auth: () => ({
          verifyIdToken: async (tipo: string) => ({ uid: 'n1', tipo }),
        }),
      })
      .overrideProvider(CLIENTE_HTTP_MAPA)
      .useValue(http)
      .compile();
    const instancia = modulo.createNestApplication();
    configurarApp(instancia, instancia.get(ConfigService));
    await instancia.init();
    return instancia;
  }
  beforeAll(async () => {
    app = await crear();
  });
  beforeEach(() => {
    db = new FirestoreEnMemoria();
    http
      .mockReset()
      .mockImplementation(
        async () =>
          new Response(PNG, { headers: { 'Content-Type': 'image/png' } }),
      );
    externo.mockClear();
    logs.forEach((l) => l.mockClear());
  });
  afterEach(() => {
    expect(externo).not.toHaveBeenCalled();
  });
  afterAll(async () => {
    await app.close();
    externo.mockRestore();
    logs.forEach((l) => l.mockRestore());
  });

  it('C1 devuelve PNG público con caché y marcador de la ubicación persistida', async () => {
    sembrar();
    const r = await request(app.getHttpServer())
      .get('/negocios/n1/mapa')
      .expect(200)
      .expect('Content-Type', /image\/png/)
      .expect('Cache-Control', 'public, max-age=86400');
    expect(r.body).toEqual(PNG);
    const url = new URL(http.mock.calls[0][0] as string);
    expect(url.searchParams.get('center')).toBe('21.123456,-101.654321');
    expect(url.searchParams.get('markers')).toBe('21.123456,-101.654321');
    expect(url.searchParams.get('size')).toBe('600x300');
    expect(url.searchParams.get('zoom')).toBe('16');
  });
  it.each([
    { ancho: 100, alto: 640, zoom: 10 },
    { ancho: 640, alto: 100, zoom: 19 },
  ])('C1 acepta límites %j', async (query) => {
    sembrar();
    await request(app.getHttpServer())
      .get('/negocios/n1/mapa')
      .query(query)
      .expect(200);
    const url = new URL(http.mock.calls[0][0] as string);
    expect(url.searchParams.get('size')).toBe(`${query.ancho}x${query.alto}`);
    expect(url.searchParams.get('zoom')).toBe(String(query.zoom));
  });
  const SIN_UBICACION = 'Este negocio no tiene ubicación en el mapa.';
  const NO_DISPONIBLE = 'Negocio no encontrado o no está disponible.';
  it.each([
    ['sin-ubicacion', { ubicacion: null }, SIN_UBICACION],
    [
      'ubicacion-invalida',
      { ubicacion: { lat: 'x', lng: 200 } },
      SIN_UBICACION,
    ],
    ['oculto', { visible: false }, NO_DISPONIBLE],
    ['desactivado', { activo: false }, NO_DISPONIBLE],
    ['inexistente', null, NO_DISPONIBLE],
  ] as const)(
    'C2 responde 404 sin Google: %s',
    async (_caso, extra, mensaje) => {
      if (extra) sembrar('n1', extra);
      const r = await request(app.getHttpServer())
        .get('/negocios/n1/mapa')
        .expect(404);
      expect(r.body.message).toBe(mensaje);
      expect(http).not.toHaveBeenCalled();
    },
  );
  it('C3 mio/mapa entrega el mapa propio aunque no sea visible, sin caché compartida', async () => {
    sembrar('n1', {
      visible: false,
      perfilCompleto: false,
      ubicacion: { lat: 20.5, lng: -100.25 },
    });
    const r = await request(app.getHttpServer())
      .get('/negocios/mio/mapa')
      .query({ ancho: 300, alto: 200, zoom: 14 })
      .set('Authorization', 'Bearer negocio')
      .expect(200)
      .expect('Content-Type', /image\/png/)
      .expect('Cache-Control', 'private, no-store');
    expect(r.body).toEqual(PNG);
    const url = new URL(http.mock.calls[0][0] as string);
    expect(url.searchParams.get('markers')).toBe('20.5,-100.25');
    expect(url.searchParams.get('size')).toBe('300x200');
    expect(url.searchParams.get('zoom')).toBe('14');
  });
  it('C3 mio/mapa sin ubicación responde 404 sin Google', async () => {
    sembrar('n1', { visible: false, ubicacion: null });
    const r = await request(app.getHttpServer())
      .get('/negocios/mio/mapa')
      .set('Authorization', 'Bearer negocio')
      .expect(404);
    expect(r.body.message).toBe(SIN_UBICACION);
    expect(http).not.toHaveBeenCalled();
  });
  it.each([
    ['cliente', 403],
    [null, 401],
  ] as const)(
    'C3 mio/mapa con cuenta %s responde %i sin Google',
    async (token, estado) => {
      sembrar();
      const peticion = request(app.getHttpServer()).get('/negocios/mio/mapa');
      if (token) peticion.set('Authorization', `Bearer ${token}`);
      await peticion.expect(estado);
      expect(http).not.toHaveBeenCalled();
    },
  );
  it('C4 mio/mapa también rechaza zoom fuera de rango sin Google', async () => {
    sembrar();
    const r = await request(app.getHttpServer())
      .get('/negocios/mio/mapa')
      .query({ zoom: 99 })
      .set('Authorization', 'Bearer negocio')
      .expect(400);
    expect(r.body.message).toEqual(['El zoom debe estar entre 10 y 19.']);
    expect(http).not.toHaveBeenCalled();
  });
  it.each([
    ...['ancho', 'alto'].flatMap((c) =>
      [99, 641, 1.5, 'texto', '', ' ', ['100', '200']].map((v) => ({ [c]: v })),
    ),
    ...[9, 20, 10.5, 'NaN', 'Infinity', '', 'texto'].map((zoom) => ({ zoom })),
    { lat: 21, lng: -101 },
    { ubicacion: '21,-101' },
  ])(
    'C4 rechaza consulta inválida en español sin Google: %j',
    async (query) => {
      sembrar();
      const r = await request(app.getHttpServer())
        .get('/negocios/n1/mapa')
        .query(query)
        .expect(400);
      expect(r.body.message.length).toBeGreaterThan(0);
      expect(
        r.body.message.every((m: string) =>
          /El (ancho|alto|zoom)|El campo/.test(m),
        ),
      ).toBe(true);
      expect(http).not.toHaveBeenCalled();
    },
  );
  it('C5 no expone la llave en el PNG, cabeceras, errores o logs', async () => {
    sembrar();
    const r = await request(app.getHttpServer())
      .get('/negocios/n1/mapa')
      .expect(200);
    expect(r.body.includes(LLAVE)).toBe(false);
    expect(JSON.stringify(r.headers)).not.toContain(LLAVE);
    http.mockRejectedValue(
      new Error(`https://maps.googleapis.com/?key=${LLAVE}`),
    );
    const fallo = await request(app.getHttpServer())
      .get('/negocios/n1/mapa')
      .expect(503);
    expect(fallo.body.message).toBe('No se pudo cargar el mapa.');
    expect(
      JSON.stringify({ body: fallo.body, headers: fallo.headers }),
    ).not.toContain(LLAVE);
    expect(logs.flatMap((l) => l.mock.calls)).toEqual([]);
  });
  it('C6 arranca sin llave y responde 503 sin Google', async () => {
    sembrar();
    const sinLlave = await crear('');
    try {
      await request(sinLlave.getHttpServer()).get('/salud').expect(200);
      const r = await request(sinLlave.getHttpServer())
        .get('/negocios/n1/mapa')
        .expect(503);
      expect(r.body.message).toBe('No se pudo cargar el mapa.');
      expect(http).not.toHaveBeenCalled();
    } finally {
      await sinLlave.close();
    }
  });
  it('C6 convierte Google caido a 503', async () => {
    sembrar();
    http.mockResolvedValue(new Response(LLAVE, { status: 500 }));
    const r = await request(app.getHttpServer())
      .get('/negocios/n1/mapa')
      .expect(503);
    expect(r.body.message).toBe('No se pudo cargar el mapa.');
  });
  it('C6 convierte Google lento a 503 al agotar el límite', async () => {
    sembrar();
    let llamado!: () => void;
    const esperandoGoogle = new Promise<void>((r) => (llamado = r));
    http.mockImplementation(() => {
      llamado();
      return new Promise(() => {});
    });
    // Solo se simula setTimeout: el servidor HTTP y supertest siguen reales.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const respuesta = request(app.getHttpServer())
        .get('/negocios/n1/mapa')
        .then((r) => r);
      await esperandoGoogle;
      await vi.advanceTimersByTimeAsync(5000);
      const r = await respuesta;
      expect(r.status).toBe(503);
      expect(r.body.message).toBe('No se pudo cargar el mapa.');
    } finally {
      vi.useRealTimers();
    }
  });
  it('C7 conserva perfiles, ubicación, rutas con :id y cercanos', async () => {
    sembrar();
    const servicio = app.get(NegociosService);
    const perfilPublico = await servicio.obtenerNegocioPublico('n1');
    const perfilPropio = await servicio.obtenerPerfilMio({
      uid: 'n1',
      tipo: 'negocio',
    });
    const antes = structuredClone([...db.almacen]);
    await request(app.getHttpServer()).get('/negocios/n1/mapa').expect(200);
    const publico = await request(app.getHttpServer())
      .get('/negocios/n1')
      .expect(200);
    const propio = await request(app.getHttpServer())
      .get('/negocios/mio')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(publico.body).toEqual(JSON.parse(JSON.stringify(perfilPublico)));
    expect(propio.body).toEqual(JSON.parse(JSON.stringify(perfilPropio)));
    expect(publico.body.ubicacion).toEqual({
      lat: 21.123456,
      lng: -101.654321,
    });
    await request(app.getHttpServer())
      .get('/negocios/n1/servicios')
      .expect(200);
    const cercanos = await request(app.getHttpServer())
      .get('/negocios/cercanos')
      .query({ lat: 21.123456, lng: -101.654321 })
      .expect(200);
    expect(cercanos.body.items[0].id).toBe('n1');
    expect([...db.almacen]).toEqual(antes);
  });
  it('Swagger describe PNG, límites, caché y errores', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Mapa').setVersion('1').build(),
    );
    const ruta = doc.paths['/negocios/{id}/mapa'].get!;
    expect(ruta.responses[200]).toHaveProperty('content.image/png');
    expect(ruta.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'ancho',
          schema: expect.objectContaining({
            minimum: 100,
            maximum: 640,
            default: 600,
          }),
        }),
        expect.objectContaining({
          name: 'alto',
          schema: expect.objectContaining({ default: 300 }),
        }),
        expect.objectContaining({
          name: 'zoom',
          schema: expect.objectContaining({
            minimum: 10,
            maximum: 19,
            default: 16,
          }),
        }),
      ]),
    );
    for (const estado of [400, 404, 503])
      expect(ruta.responses[estado]).toBeDefined();
    const mio = doc.paths['/negocios/mio/mapa'].get!;
    expect(mio.responses[200]).toHaveProperty('content.image/png');
    for (const estado of [400, 401, 403, 404, 503])
      expect(mio.responses[estado]).toBeDefined();
  });
});
