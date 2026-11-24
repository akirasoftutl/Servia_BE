import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { codificarGeohash } from '../src/negocios/geohash.util.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

describe('HU-C93 cercanos HTTP sin servicios externos', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const fetchExterno = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Llamada externa prohibida');
  });
  const logs = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'].map(
    (metodo) =>
      vi.spyOn(Logger.prototype, metodo as 'log').mockImplementation(() => {}),
  );
  function sembrar(
    id: string,
    lat: number,
    lng: number,
    extra: Record<string, unknown> = {},
  ) {
    db.sembrar(`negocios/${id}`, {
      nombre: id,
      categoriaId: 'cabello-barba',
      activo: true,
      visible: true,
      perfilCompleto: true,
      serviciosActivos: 1,
      tieneHorario: true,
      aceptaReservas: true,
      ubicacion: { lat, lng },
      geohash: codificarGeohash(lat, lng),
      ...extra,
    });
  }
  const consultar = (query: Record<string, unknown> = { lat: 21, lng: -101 }) =>
    request(app.getHttpServer()).get('/negocios/cercanos').query(query);
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({ configurado: false, firestore: () => db })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: exceptionFactoryValidacion,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    db = new FirestoreEnMemoria();
    logs.forEach((log) => log.mockClear());
    fetchExterno.mockClear();
  });
  afterEach(() => {
    expect(fetchExterno).not.toHaveBeenCalled();
  });
  afterAll(async () => {
    await app.close();
    logs.forEach((log) => log.mockRestore());
    fetchExterno.mockRestore();
  });

  it('C2/C3 lista solo visibles dentro del radio, por distancia y con reservas pausadas', async () => {
    sembrar('lejos', 21.03, -101);
    sembrar('cerca', 21.001, -101, { aceptaReservas: false });
    sembrar('fuera', 21.06, -101);
    sembrar('oculto', 21, -101, { visible: false });
    sembrar('incompleto', 21, -101, { visible: false, perfilCompleto: false });
    sembrar('sin-servicios', 21, -101, { visible: false, serviciosActivos: 0 });
    sembrar('desactivado', 21, -101, { activo: false });
    sembrar('sin-ubicacion', 21, -101, { ubicacion: null });
    sembrar('ubicacion-invalida', 21, -101, {
      ubicacion: { lat: 'invalida', lng: -101 },
    });
    sembrar('sin-geohash', 21, -101, { geohash: null });
    const { body } = await consultar().expect(200);
    expect(body.items.map((i: { id: string }) => i.id)).toEqual([
      'cerca',
      'lejos',
    ]);
    expect(
      body.items.map((i: { distanciaKm: number }) => i.distanciaKm),
    ).toEqual([0.1, 3.3]);
    expect(body.items[0]).toMatchObject({
      nombre: 'cerca',
      categoriaId: 'cabello-barba',
      aceptaReservas: false,
      ubicacion: { lat: 21.001, lng: -101 },
    });
    expect(body.items[1].ubicacion).toEqual({ lat: 21.03, lng: -101 });
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items.every((i: object) => !('geohash' in i))).toBe(true);
    expect(
      body.items.every(
        (i: object) =>
          Object.keys(i).sort().join(',') ===
          'aceptaReservas,categoriaId,distanciaKm,fotos,id,nombre,ubicacion',
      ),
    ).toBe(true);
    await consultar({ lat: 21, lng: -101, radioKm: 0.01 }).expect(200, {
      items: [],
    });
    expect(
      (
        await consultar({ lat: 21, lng: -101, radioKm: 20 }).expect(200)
      ).body.items.map((i: { id: string }) => i.id),
    ).toContain('fuera');
  });
  it('C2 cubre un negocio al otro lado del borde de celda', async () => {
    // El ecuador y meridiano cero son bordes a todas las precisiones.
    sembrar('vecino', -0.00001, -0.00001);
    const respuesta = await consultar({
      lat: 0.00001,
      lng: 0.00001,
      radioKm: 0.01,
    }).expect(200);
    expect(respuesta.body.items.map((i: { id: string }) => i.id)).toEqual([
      'vecino',
    ]);
  });
  it('C2 ordena antes de redondear y limita a los 50 realmente más cercanos', async () => {
    for (let i = 0; i < 60; i++)
      sembrar(`n${String(i).padStart(2, '0')}`, 21 + (60 - i) * 0.00001, -101);
    const { body } = await consultar().expect(200);
    expect(body.items).toHaveLength(50);
    expect(body.items[0].id).toBe('n59');
    expect(body.items.at(-1).id).toBe('n10');
    expect(new Set(body.items.map((i: { id: string }) => i.id)).size).toBe(50);
  });
  it.each([
    {},
    { lng: -101 },
    { lat: 21 },
    { lat: '', lng: -101 },
    { lat: ' ', lng: -101 },
    { lat: 'texto', lng: -101 },
    { lat: 'NaN', lng: -101 },
    { lat: 95, lng: -101 },
    { lat: -91, lng: -101 },
    { lat: 21, lng: 181 },
    { lat: 21, lng: -181 },
    { lat: 21, lng: 'texto' },
    ...['21', 'texto', '0', '-1', '', 'Infinity', 'NaN'].map((radioKm) => ({
      lat: 21,
      lng: -101,
      radioKm,
    })),
    { lat: [21, 22], lng: -101 },
  ])('C4 valida y responde 400 en español: %j', async (query) => {
    const { body } = await consultar(query).expect(400);
    expect(body.message.length).toBeGreaterThan(0);
    expect(
      body.message.every((m: string) => /latitud|longitud|radio/.test(m)),
    ).toBe(true);
    expect(db.almacen.size).toBe(0);
  });
  it.each([
    { lat: 90, lng: 180 },
    { lat: -90, lng: -180 },
  ])('C4 acepta límites globales %j', async (query) => {
    await consultar(query).expect(200, { items: [] });
  });
  it('C5 es pública y no cae en :id con los controladores reales del módulo', async () => {
    sembrar('cercanos', 21, -101);
    const { body } = await consultar().expect(200);
    expect(body.items[0].id).toBe('cercanos');
    expect(body).not.toHaveProperty('horario');
    expect(db.lecturas).not.toContain('negocios/cercanos');
  });
  it('C6 no persiste ni registra las coordenadas, tampoco al rechazar la consulta', async () => {
    sembrar('negocio', 21, -101);
    const antes = structuredClone([...db.almacen]);
    const versiones = [...db.versiones];
    await consultar({ lat: 21.1234567, lng: -101.7654321 }).expect(200);
    await consultar({ lat: 95.1234567, lng: -101.7654321 }).expect(400);
    expect([...db.almacen]).toEqual(antes);
    expect([...db.versiones]).toEqual(versiones);
    expect(logs.flatMap((log) => log.mock.calls)).toEqual([]);
  });
  it('Swagger documenta consulta, límites, respuesta y errores en español', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('HU-C93').setVersion('1').build(),
    );
    const ruta = doc.paths['/negocios/cercanos'].get!;
    expect(ruta.summary).toContain('HU-C93');
    expect(ruta.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'lat',
          required: true,
          schema: expect.objectContaining({ minimum: -90, maximum: 90 }),
        }),
        expect.objectContaining({
          name: 'lng',
          required: true,
          schema: expect.objectContaining({ minimum: -180, maximum: 180 }),
        }),
        expect.objectContaining({
          name: 'radioKm',
          required: false,
          schema: expect.objectContaining({ default: 5, maximum: 20 }),
        }),
      ]),
    );
    expect(ruta.responses[400]).toBeDefined();
    expect(doc.components!.schemas!.NegocioCercanoDto).toHaveProperty(
      'properties.distanciaKm',
    );
    expect(doc.components!.schemas!.NegocioCercanoDto).toHaveProperty(
      'properties.ubicacion.nullable',
      true,
    );
    expect(doc.components!.schemas!.NegocioCercanoDto).toHaveProperty(
      'properties.ubicacion.allOf',
      [{ $ref: '#/components/schemas/UbicacionDto' }],
    );
    expect(doc.components!.schemas!.NegocioCercanoDto).not.toHaveProperty(
      'properties.geohash',
    );
  });
});
