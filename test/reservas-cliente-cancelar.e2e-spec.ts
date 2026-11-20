import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// Lunes 9 de noviembre de 2026, 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
// Martes 10 a las 10:00 en México (25 h después de AHORA).
const INICIO = new Date('2026-11-10T16:00:00.000Z');
const FIN = new Date('2026-11-10T17:00:00.000Z');
const DIA = { abre: '09:00', cierra: '18:00' };
const HORA_MS = 3600000;

// HTTP, guards, controlador y servicio reales; Firestore en memoria.
describe('PATCH /reservas/mias/:id/cancelar por HTTP (MVP-21)', () => {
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
    db.sembrar('negocios/n1', {
      nombre: 'Salón',
      visible: true,
      activo: true,
      aceptaReservas: true,
      zonaHoraria: 'America/Mexico_City',
    });
    db.sembrar('negocios/n1/servicios/s1', {
      nombre: 'Corte',
      precio: 150,
      duracionMin: 60,
      activo: true,
    });
    db.sembrar('negocios/n1/horario/semana', {
      lunes: DIA,
      martes: DIA,
      miercoles: DIA,
      jueves: DIA,
      viernes: DIA,
      sabado: null,
      domingo: null,
    });
    db.sembrar('reservas/r1', {
      clienteUid: 'c1',
      negocioId: 'n1',
      folio: 'SRV-7KQ2MX',
      estado: 'pendiente',
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      inicio: INICIO,
      fin: FIN,
      venceEn: new Date(AHORA.getTime() + 2 * HORA_MS),
    });
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const cancelar = (id = 'r1', token = 'c1') =>
    request(servidor())
      .patch(`/reservas/mias/${id}/cancelar`)
      .set('Authorization', `Bearer ${token}`);
  const cambiarReserva = (datos: Record<string, unknown>) =>
    db.sembrar('reservas/r1', { ...db.almacen.get('reservas/r1'), ...datos });
  const horaDeDisponibilidad = async () => {
    const respuesta = await request(servidor())
      .get('/negocios/n1/servicios/s1/disponibilidad?fecha=2026-11-10')
      .expect(200);
    return respuesta.body.find((h: { hora: string }) => h.hora === '10:00');
  };

  it('C1/C3: cancela una Pendiente, responde el contrato y libera el horario', async () => {
    expect(await horaDeDisponibilidad()).toEqual({
      hora: '10:00',
      disponible: false,
    });
    const respuesta = await cancelar().expect(200);
    expect(respuesta.body).toEqual({
      id: 'r1',
      folio: 'SRV-7KQ2MX',
      estado: 'cancelada',
      canceladaPor: 'cliente',
      canceladaEn: AHORA.toISOString(),
    });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'cancelada',
      canceladaPor: 'cliente',
      canceladaEn: AHORA,
      actualizadaEn: AHORA,
    });
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
    expect(await horaDeDisponibilidad()).toEqual({
      hora: '10:00',
      disponible: true,
    });
  });

  it.each([
    ['24 h exactas', 0, 200],
    ['24 h menos 1 ms', -1, 409],
    ['24 h más 1 ms', 1, 200],
  ])('C2: Confirmada con %s', async (_caso, desfase, codigo) => {
    cambiarReserva({
      estado: 'confirmada',
      inicio: new Date(AHORA.getTime() + 24 * HORA_MS + desfase),
    });
    const respuesta = await cancelar().expect(codigo);
    if (codigo === 409) {
      expect(respuesta.body.message).toBe(
        'Solo puedes cancelar una reserva confirmada hasta 24 horas antes de la cita.',
      );
      expect(db.almacen.get('reservas/r1')).toHaveProperty(
        'estado',
        'confirmada',
      );
    } else {
      expect(db.almacen.get('reservas/r1')).toHaveProperty(
        'estado',
        'cancelada',
      );
    }
  });

  it.each(['pendiente', 'confirmada'])(
    'C2: la cita que ya empezó no se cancela (%s)',
    async (estado) => {
      cambiarReserva({ estado, inicio: new Date(AHORA.getTime() - 1) });
      const respuesta = await cancelar().expect(409);
      expect(respuesta.body.message).toBe(
        'La cita ya pasó; esta reserva ya no se puede cancelar.',
      );
      expect(db.almacen.get('reservas/r1')).toHaveProperty('estado', estado);
    },
  );

  it.each([
    ['cancelada', {}, 'cancelada'],
    ['rechazada', {}, 'rechazada'],
    ['rechazada_vencimiento', {}, 'rechazada_vencimiento'],
    ['completada', {}, 'completada'],
    [
      'pendiente vencida',
      { estado: 'pendiente', venceEn: new Date(AHORA.getTime() - 1) },
      'rechazada_vencimiento',
    ],
  ])('C4: %s responde 409 y no escribe', async (nombre, extra, mostrado) => {
    cambiarReserva({ estado: nombre, ...extra });
    const original = { ...db.almacen.get('reservas/r1') };
    const respuesta = await cancelar().expect(409);
    expect(respuesta.body.message).toBe(
      `Esta reserva ya no se puede cancelar porque está ${mostrado}.`,
    );
    expect(db.almacen.get('reservas/r1')).toEqual(original);
  });

  it.each(['r1', 'no-existe'])(
    'C5: reserva ajena o inexistente (%s) responde el mismo 404 sin cambios',
    async (id) => {
      cambiarReserva({ clienteUid: 'c2' });
      const original = [...db.almacen.entries()];
      const respuesta = await cancelar(id).expect(404);
      expect(respuesta.body.message).toBe('La reserva no existe.');
      expect([...db.almacen.entries()]).toEqual(original);
    },
  );

  it('C5: 401 sin token o con token inválido y 403 con cuenta de negocio', async () => {
    await request(servidor()).patch('/reservas/mias/r1/cancelar').expect(401);
    await cancelar('r1', 'invalido').expect(401);
    cambiarReserva({ clienteUid: 'negocio-1' });
    const conDueno = [...db.almacen.entries()];
    await cancelar('r1', 'negocio-1').expect(403);
    expect([...db.almacen.entries()]).toEqual(conDueno);
  });

  it('C5: un id con diagonal responde 400 sin leer reservas', async () => {
    const respuesta = await cancelar('a%2Fb').expect(400);
    expect(respuesta.body.message).toBe('La reserva no es válida.');
    expect(db.lecturas).toEqual([]);
  });

  it('C6: el detalle anuncia lo mismo que hace el PATCH', async () => {
    cambiarReserva({
      estado: 'confirmada',
      inicio: new Date(AHORA.getTime() + 24 * HORA_MS - 1),
    });
    const detalle = await request(servidor())
      .get('/reservas/mias/r1')
      .set('Authorization', 'Bearer c1')
      .expect(200);
    expect(detalle.body).toMatchObject({
      cancelable: false,
      cancelableHasta: new Date(AHORA.getTime() - 1).toISOString(),
    });
    await cancelar().expect(409);

    cambiarReserva({ inicio: new Date(AHORA.getTime() + 24 * HORA_MS) });
    const vigente = await request(servidor())
      .get('/reservas/mias/r1')
      .set('Authorization', 'Bearer c1')
      .expect(200);
    expect(vigente.body).toMatchObject({
      cancelable: true,
      cancelableHasta: AHORA.toISOString(),
    });
    await cancelar().expect(200);

    const tras = await request(servidor())
      .get('/reservas/mias/r1')
      .set('Authorization', 'Bearer c1')
      .expect(200);
    expect(tras.body).toMatchObject({
      estado: 'cancelada',
      cancelable: false,
      cancelableHasta: null,
    });
  });
});
