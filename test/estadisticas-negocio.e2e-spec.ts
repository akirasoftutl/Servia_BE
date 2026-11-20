import {
  BadRequestException,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import type { UsuarioAutenticado } from '../src/comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import type { EstadisticasQueryDto } from '../src/negocios/dto/estadisticas-query.dto.js';
import { EstadisticasNegocioService } from '../src/negocios/estadisticas-negocio.service.js';

const ruta = '/negocios/mio/estadisticas';
const respuesta = {
  periodo: { desde: '2026-11-19', hasta: '2026-11-19' },
  totalReservas: 0,
  porEstado: {
    pendiente: 0,
    confirmada: 0,
    rechazada: 0,
    rechazadaVencimiento: 0,
    cancelada: 0,
    completada: 0,
  },
  cancelaciones: { porCliente: 0, porNegocio: 0 },
  clientesAtendidos: 0,
  serviciosMasReservados: [],
  porDia: [{ fecha: '2026-11-19', reservas: 0 }],
};

describe('Estadísticas del negocio por HTTP', () => {
  let app: INestApplication;
  const obtener =
    vi.fn<
      (
        usuario: UsuarioAutenticado | undefined,
        filtro: EstadisticasQueryDto,
      ) => Promise<typeof respuesta>
    >();
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (token: string) => ({
            uid: token === 'negocio2' ? 'n2' : 'n1',
            tipo: token === 'cliente' ? 'cliente' : 'negocio',
          }),
        }),
      })
      .overrideProvider(EstadisticasNegocioService)
      .useValue({ obtener })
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
    obtener.mockReset();
    obtener.mockResolvedValue(respuesta);
  });
  afterAll(async () => {
    await app.close();
  });

  it('C6: sin token devuelve 401 y no consulta el servicio', async () => {
    await request(app.getHttpServer()).get(ruta).expect(401);
    expect(obtener).not.toHaveBeenCalled();
  });
  it('C6: cliente recibe 403 y no consulta el servicio (RN-07)', async () => {
    await request(app.getHttpServer())
      .get(ruta)
      .set('Authorization', 'Bearer cliente')
      .expect(403);
    expect(obtener).not.toHaveBeenCalled();
  });
  it.each([
    ['negocio', 'n1'],
    ['negocio2', 'n2'],
  ])(
    'C6: usa exclusivamente el uid de %s y responde 200',
    async (token, uid) => {
      await request(app.getHttpServer())
        .get(ruta)
        .query({ desde: '2026-11-19', hasta: '2026-11-19' })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect(respuesta);
      expect(obtener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ uid, tipo: 'negocio' }),
        { desde: '2026-11-19', hasta: '2026-11-19' },
      );
    },
  );
  it('transmite consulta vacía para resolver los últimos 30 días', async () => {
    await request(app.getHttpServer())
      .get(ruta)
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(obtener).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'n1' }),
      {},
    );
  });
  it('C6: no acepta un negocioId proporcionado por el solicitante', async () => {
    const res = await request(app.getHttpServer())
      .get(ruta)
      .query({ negocioId: 'n2' })
      .set('Authorization', 'Bearer negocio')
      .expect(400);
    expect(res.body.message).toContain(
      "El campo 'negocioId' no está permitido.",
    );
    expect(obtener).not.toHaveBeenCalled();
  });
  it.each([
    [
      { desde: '2026-02-30' },
      'La fecha desde no es una fecha válida (AAAA-MM-DD).',
    ],
    [{ hasta: 'mal' }, 'La fecha hasta no es una fecha válida (AAAA-MM-DD).'],
    [
      { desde: '2026-11-20', hasta: '2026-11-19' },
      'La fecha hasta no puede ser anterior a la fecha desde.',
    ],
    [
      { desde: '2024-01-01', hasta: '2025-01-01' },
      'El periodo no puede pasar de 366 días.',
    ],
  ])(
    'C4: %j responde 400 en español usando la validación real',
    async (filtro, mensaje) => {
      // El doble delega esta llamada al servicio real: no fabrica el error de fechas.
      // Solo hace falta la zona del negocio; leer reservas sería un error de la prueba.
      const validador = new EstadisticasNegocioService({
        firestore: () => ({
          collection: (nombre: string) => {
            if (nombre !== 'negocios')
              throw new Error(
                'No debe consultar reservas para fechas inválidas.',
              );
            return { doc: () => ({ get: async () => ({ data: () => ({}) }) }) };
          },
        }),
      } as unknown as FirebaseService);
      obtener.mockImplementationOnce((usuario, query) =>
        validador.obtener(usuario, query),
      );
      const res = await request(app.getHttpServer())
        .get(ruta)
        .query(filtro)
        .set('Authorization', 'Bearer negocio')
        .expect(400);
      expect(res.body.message).toBe(mensaje);
    },
  );
  it('C4: parámetros repetidos y campos desconocidos reciben 400 en español', async () => {
    const res = await request(app.getHttpServer())
      .get(ruta + '?desde=2026-11-19&desde=2026-11-20')
      .set('Authorization', 'Bearer negocio')
      .expect(400);
    expect(res.body.message).toContain(
      'La fecha desde debe ser un texto (AAAA-MM-DD).',
    );
    expect(obtener).not.toHaveBeenCalled();
  });
  it('C5: conserva el 400 y el mensaje de acortar del servicio', async () => {
    obtener.mockRejectedValueOnce(
      new BadRequestException(
        'El periodo tiene demasiadas reservas. Acórtalo e inténtalo de nuevo.',
      ),
    );
    const res = await request(app.getHttpServer())
      .get(ruta)
      .set('Authorization', 'Bearer negocio')
      .expect(400);
    expect(res.body.message).toBe(
      'El periodo tiene demasiadas reservas. Acórtalo e inténtalo de nuevo.',
    );
  });
  it('Swagger documenta query, respuesta anidada, permisos y errores', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    const endpoint = doc.paths[ruta]?.get;
    expect(endpoint).toBeDefined();
    expect(endpoint?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'desde', required: false }),
        expect.objectContaining({ name: 'hasta', required: false }),
      ]),
    );
    expect(Object.keys(endpoint?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403']),
    );
    expect(endpoint?.security).toEqual([{ bearer: [] }]);
    expect(
      doc.components?.schemas?.RespuestaEstadisticasNegocioDto,
    ).toMatchObject({
      properties: {
        porDia: { type: 'array' },
        serviciosMasReservados: { type: 'array', maxItems: 5 },
      },
    });
  });
});
