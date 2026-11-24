import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

const AHORA = new Date('2026-11-09T15:00:00.000Z');
const INICIO = new Date('2026-11-10T16:00:00.000Z');
const FIN = new Date('2026-11-10T17:00:00.000Z');
const VENCE = new Date('2026-11-09T17:00:00.000Z');
const COPIA = {
  id: 's1',
  nombre: 'Corte original',
  precio: 150,
  duracionMin: 60,
};

// HTTP, guards, controlador y servicio reales; solo Firebase se sustituye.
describe('GET /reservas/mias/:id por HTTP (MVP-20)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (token: string) => {
            if (token === 'invalido') throw new Error('Token inválido');
            return {
              uid: token,
              tipo: token.startsWith('negocio') ? 'negocio' : 'cliente',
            };
          },
        }),
        firestore: () => db,
      })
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
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    db = new FirestoreEnMemoria();
    db.sembrar('reservas/r1', {
      clienteUid: 'c1',
      negocioId: 'n1',
      folio: 'SRV-7KQ2MX',
      estado: 'pendiente',
      servicio: COPIA,
      inicio: INICIO,
      fin: FIN,
      venceEn: VENCE,
      observaciones: 'Con tijera',
      motivo: 'Motivo guardado',
    });
    db.sembrar('negocios/n1', {
      nombre: 'Salón',
      telefono: '4771234567',
      direccion: {
        calle: 'Juárez',
        numeroExterior: '10',
        colonia: 'Centro',
        codigoPostal: '37000',
        municipio: 'León',
        estado: 'Guanajuato',
      },
    });
    db.sembrar('negocios/n1/servicios/s1', {
      nombre: 'Nuevo',
      precio: 999,
      duracionMin: 90,
    });
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await app.close();
  });

  const consultar = (id = 'r1', token = 'c1') =>
    request(app.getHttpServer())
      .get(`/reservas/mias/${id}`)
      .set('Authorization', `Bearer ${token}`);
  const cambiarReserva = (datos: Record<string, unknown>) =>
    db.sembrar('reservas/r1', { ...db.almacen.get('reservas/r1'), ...datos });

  it.each(['Date', 'Timestamp'])(
    'C1: 200 con el contrato completo, fechas %s y copia del servicio',
    async (tipo) => {
      if (tipo === 'Timestamp')
        cambiarReserva({
          inicio: Timestamp.fromDate(INICIO),
          fin: Timestamp.fromDate(FIN),
          venceEn: Timestamp.fromDate(VENCE),
        });
      const respuesta = await consultar().expect(200);
      expect(respuesta.body).toEqual({
        id: 'r1',
        folio: 'SRV-7KQ2MX',
        estado: 'pendiente',
        inicio: INICIO.toISOString(),
        fin: FIN.toISOString(),
        venceEn: VENCE.toISOString(),
        servicio: COPIA,
        negocio: {
          id: 'n1',
          nombre: 'Salón',
          telefono: '4771234567',
          direccionTexto: 'Juárez 10, Col. Centro, 37000, León, Guanajuato',
        },
        observaciones: 'Con tijera',
        motivo: null,
        cancelable: true,
        cancelableHasta: INICIO.toISOString(),
        reprogramable: true,
        reprogramableHasta: INICIO.toISOString(),
        motivoNoReprogramable: null,
      });
      expect(db.lecturas).toEqual(['reservas/r1', 'negocios/n1']);
    },
  );

  it('C1: negocio inexistente conserva 200 y sus textos vacíos', async () => {
    db.almacen.delete('negocios/n1');
    const respuesta = await consultar().expect(200);
    expect(respuesta.body.negocio).toEqual({
      id: 'n1',
      nombre: '',
      direccionTexto: '',
      telefono: '',
    });
    expect(respuesta.body.servicio).toEqual(COPIA);
  });

  it.each([
    [{ direccion: 'Dirección anterior' }, 'Dirección anterior'],
    [{ direccionTexto: 'Texto anterior', telefono: 123 }, 'Texto anterior'],
  ])(
    'C1: admite negocio anterior a BE#65 (%j)',
    async (datos, direccionTexto) => {
      db.sembrar('negocios/n1', datos);
      const respuesta = await consultar().expect(200);
      expect(respuesta.body.negocio).toEqual({
        id: 'n1',
        nombre: '',
        direccionTexto,
        telefono: '',
      });
    },
  );

  it.each([
    ['rechazada', undefined, 'Motivo guardado'],
    ['cancelada', 'negocio', 'Motivo guardado'],
    ['cancelada', 'cliente', null],
    ['cancelada', undefined, null],
    ['pendiente', 'negocio', null],
    ['confirmada', 'negocio', null],
    ['completada', 'negocio', null],
    ['rechazada_vencimiento', 'negocio', null],
  ])(
    'C2: motivo para %s y canceladaPor=%s',
    async (estado, canceladaPor, motivo) => {
      cambiarReserva({ estado, canceladaPor });
      const respuesta = await consultar().expect(200);
      expect(respuesta.body.motivo).toBe(motivo);
    },
  );

  it('C3: otra cuenta y reserva inexistente responden el mismo 404 literal', async () => {
    const ajena = await consultar('r1', 'c2').expect(404);
    const inexistente = await consultar('no-existe').expect(404);
    expect(ajena.body).toEqual(inexistente.body);
    expect(ajena.body.message).toBe('Reserva no encontrada.');
    expect(db.lecturas).toEqual(['reservas/r1', 'reservas/no-existe']);
  });

  it('C4: Pendiente vencida da rechazada_vencimiento y motivo null con reloj fijo', async () => {
    cambiarReserva({ venceEn: Timestamp.fromMillis(AHORA.getTime() - 1) });
    const respuesta = await consultar().expect(200);
    expect(respuesta.body.estado).toBe('rechazada_vencimiento');
    expect(respuesta.body.motivo).toBeNull();
    expect(db.almacen.get('reservas/r1')?.estado).toBe('pendiente');
  });

  it('C5: id con diagonal codificada responde 400 literal', async () => {
    const respuesta = await consultar('a%2Fb').expect(400);
    expect(respuesta.body.message).toBe('La reserva no es válida.');
    expect(db.lecturas).toEqual([]);
  });

  it('C5: sin token o con token inválido responde 401', async () => {
    await request(app.getHttpServer()).get('/reservas/mias/r1').expect(401);
    await consultar('r1', 'invalido').expect(401);
    expect(db.lecturas).toEqual([]);
  });

  it('C5: cuenta de negocio responde 403 aun si figura como dueña de la reserva', async () => {
    cambiarReserva({ clienteUid: 'negocio-1' });
    await consultar('r1', 'negocio-1').expect(403);
    expect(db.lecturas).toEqual([]);
  });

  it('C5: Swagger publica ruta, seguridad, respuestas y esquema completo', () => {
    const documento = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    const operacion = documento.paths['/reservas/mias/{id}'].get!;
    expect(Object.keys(operacion.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
    ]);
    expect(operacion.security).toEqual([{ bearer: [] }]);
    expect(operacion.parameters).toContainEqual(
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
    );
    expect(operacion.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            $ref: '#/components/schemas/RespuestaDetalleReservaClienteDto',
          },
        },
      },
    });
    const esquema =
      documento.components!.schemas!.RespuestaDetalleReservaClienteDto;
    expect(esquema).toHaveProperty('properties');
    if (!('properties' in esquema))
      throw new Error('Falta el esquema del detalle');
    expect(Object.keys(esquema.properties!).sort()).toEqual(
      [
        'id',
        'folio',
        'estado',
        'inicio',
        'fin',
        'venceEn',
        'servicio',
        'negocio',
        'observaciones',
        'motivo',
        'cancelable',
        'cancelableHasta',
        'reprogramable',
        'reprogramableHasta',
        'motivoNoReprogramable',
      ].sort(),
    );
    expect(esquema.required?.sort()).toEqual(
      Object.keys(esquema.properties!).sort(),
    );
    expect(
      documento.components!.schemas!.NegocioDetalleReservaClienteDto,
    ).toMatchObject({
      properties: {
        id: expect.any(Object),
        nombre: expect.any(Object),
        direccionTexto: expect.any(Object),
        telefono: expect.any(Object),
      },
    });
  });
});
