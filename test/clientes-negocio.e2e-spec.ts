import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { ClientesNegocioService } from '../src/clientes/clientes-negocio.service.js';

// Guardas y ValidationPipe reales; el servicio se simula sin ampliar Firestore en memoria.
describe('Clientes del negocio por HTTP', () => {
  let app: INestApplication;
  const listar = vi.fn().mockResolvedValue({ items: [], siguiente: null });
  const historial = vi
    .fn()
    .mockResolvedValue({
      cliente: { clienteUid: 'c1' },
      items: [],
      siguiente: null,
    });
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (tipo: string) => ({ uid: 'n1', tipo }),
        }),
      })
      .overrideProvider(ClientesNegocioService)
      .useValue({ listar, historial })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    listar.mockClear();
    historial.mockClear();
  });
  afterAll(async () => {
    await app.close();
  });
  const rutas = [
    '/negocios/mio/clientes',
    '/negocios/mio/clientes/c1/reservas',
  ];
  it.each(rutas)(
    'C5: 401 sin token en %s sin consultar el servicio',
    async (ruta) => {
      await request(app.getHttpServer()).get(ruta).expect(401);
      expect(listar).not.toHaveBeenCalled();
      expect(historial).not.toHaveBeenCalled();
    },
  );
  it.each(rutas)(
    'C5: 403 para cliente en %s sin consultar el servicio',
    async (ruta) => {
      await request(app.getHttpServer())
        .get(ruta)
        .set('Authorization', 'Bearer cliente')
        .expect(403);
      expect(listar).not.toHaveBeenCalled();
      expect(historial).not.toHaveBeenCalled();
    },
  );
  it('transmite el usuario del token y filtros de lista; límite por omisión 20', async () => {
    await request(app.getHttpServer())
      .get(rutas[0])
      .set('Authorization', 'Bearer negocio')
      .expect(200, { items: [], siguiente: null });
    expect(listar).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1', tipo: 'negocio' }),
      expect.objectContaining({ limite: 20 }),
    );
    await request(app.getHttpServer())
      .get(rutas[0] + '?limite=1&q=Ana&cursor=v1.abc')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(listar).toHaveBeenLastCalledWith(
      expect.objectContaining({ uid: 'n1' }),
      expect.objectContaining({ limite: 1, q: 'Ana', cursor: 'v1.abc' }),
    );
  });
  it('transmite uid del cliente y filtros del historial con bloque cliente', async () => {
    await request(app.getHttpServer())
      .get(rutas[1] + '?estado=cancelada&limite=50')
      .set('Authorization', 'Bearer negocio')
      .expect(200, {
        cliente: { clienteUid: 'c1' },
        items: [],
        siguiente: null,
      });
    expect(historial).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1' }),
      'c1',
      expect.objectContaining({ limite: 50, estado: 'cancelada' }),
    );
  });
  it.each([
    'limite=0',
    'limite=51',
    'limite=1.5',
    'limite=abc',
    'cursor=',
    'intruso=x',
  ])('rechaza %s en ambas rutas antes de consultar servicio', async (query) => {
    for (const ruta of rutas)
      await request(app.getHttpServer())
        .get(ruta + '?' + query)
        .set('Authorization', 'Bearer negocio')
        .expect(400);
    expect(listar).not.toHaveBeenCalled();
    expect(historial).not.toHaveBeenCalled();
  });
  it.each(['q=a', 'q=' + 'a'.repeat(51), 'q[]=ana'])(
    'C4: búsqueda inválida %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(rutas[0] + '?' + query)
        .set('Authorization', 'Bearer negocio')
        .expect(400);
      expect(listar).not.toHaveBeenCalled();
    },
  );
  it('rechaza estado desconocido', async () => {
    await request(app.getHttpServer())
      .get(rutas[1] + '?estado=desconocida')
      .set('Authorization', 'Bearer negocio')
      .expect(400);
    expect(historial).not.toHaveBeenCalled();
  });
  it('Swagger documenta ambas rutas, filtros y tipos de respuesta', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    const lista = doc.paths[rutas[0]].get!;
    const detalle =
      doc.paths['/negocios/mio/clientes/{clienteUid}/reservas'].get!;
    expect(lista.responses['200']).toBeDefined();
    expect(detalle.responses['404']).toBeDefined();
    expect(lista.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'q' }),
        expect.objectContaining({ name: 'limite' }),
        expect.objectContaining({ name: 'cursor' }),
      ]),
    );
    expect(
      doc.components?.schemas?.RespuestaHistorialClienteDto,
    ).toHaveProperty('properties.cliente');
  });
});
