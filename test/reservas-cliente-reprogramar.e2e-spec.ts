import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// Lunes 9 de noviembre de 2026, 09:00 en Ciudad de México.
const AHORA = new Date('2026-11-09T15:00:00.000Z');
// Martes 10 a las 10:00 y miércoles 11 a las 10:00 en México.
const INICIO = new Date('2026-11-10T16:00:00.000Z');
const FIN = new Date('2026-11-10T17:00:00.000Z');
const NUEVO_INICIO_TEXTO = '2026-11-11T10:00:00-06:00';
const NUEVO_INICIO = new Date('2026-11-11T16:00:00.000Z');
const NUEVO_FIN = new Date('2026-11-11T17:00:00.000Z');
const HORA_MS = 3600000;
const DIA = { abre: '09:00', cierra: '18:00' };

// HTTP, guards, ValidationPipe, controlador y servicio reales; Firestore en memoria.
describe('Reprogramación de reservas propias por HTTP (HU-C71 a HU-C74)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const sendEachForMulticast = vi.fn();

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
        messaging: () => ({
          sendEachForMulticast,
        }),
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
    sendEachForMulticast.mockReset().mockResolvedValue({
      successCount: 0,
      failureCount: 0,
      responses: [],
    });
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
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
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
    db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });
    db.sembrar('reservas/r1', {
      clienteUid: 'c1',
      negocioId: 'n1',
      folio: 'SRV-7KQ2MX',
      estado: 'confirmada',
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      inicio: INICIO,
      fin: FIN,
      venceEn: new Date(AHORA.getTime() + 2 * HORA_MS),
      observaciones: 'Con tijera',
    });
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const reprogramar = (
    id = 'r1',
    token = 'c1',
    cuerpo: Record<string, unknown> = { inicio: NUEVO_INICIO_TEXTO },
  ) =>
    request(servidor())
      .patch(`/reservas/mias/${id}/reprogramar`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);
  const cambiarReserva = (datos: Record<string, unknown>) =>
    db.sembrar('reservas/r1', {
      ...db.almacen.get('reservas/r1'),
      ...datos,
    });
  const detalle = (token = 'c1') =>
    request(servidor())
      .get('/reservas/mias/r1')
      .set('Authorization', `Bearer ${token}`);
  const disponibilidadDeLaReserva = (query = '', id = 'r1', token = 'c1') =>
    request(servidor())
      .get(`/reservas/mias/${id}/disponibilidad${query}`)
      .set('Authorization', `Bearer ${token}`);
  const horasPublicas = () =>
    request(servidor())
      .get('/negocios/n1/servicios/s1/disponibilidad?fecha=2026-11-10')
      .expect(200);

  it('C1/C3: mueve la cita, responde el contrato y libera el horario anterior', async () => {
    const antes = await horasPublicas();
    expect(
      antes.body.find((hora: { hora: string }) => hora.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: false });

    const respuesta = await reprogramar().expect(200);
    expect(respuesta.body).toEqual({
      id: 'r1',
      folio: 'SRV-7KQ2MX',
      estado: 'pendiente',
      inicio: NUEVO_INICIO.toISOString(),
      fin: NUEVO_FIN.toISOString(),
      precio: 150,
      duracionMin: 60,
      venceEn: '2026-11-09T17:00:00.000Z',
      reprogramadaEn: AHORA.toISOString(),
    });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'pendiente',
      inicio: NUEVO_INICIO,
      fin: NUEVO_FIN,
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
      actualizadaEn: AHORA,
      reprogramadaEn: AHORA,
      observaciones: 'Con tijera',
    });
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('canceladaPor');
    expect(db.almacen.get('negocios/n1')?.actualizadoEn).toBeDefined();

    const despues = await horasPublicas();
    expect(
      despues.body.find((hora: { hora: string }) => hora.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: true });
    const nuevaFecha = await request(servidor())
      .get('/negocios/n1/servicios/s1/disponibilidad?fecha=2026-11-11')
      .expect(200);
    expect(
      nuevaFecha.body.find((hora: { hora: string }) => hora.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: false });
  });

  it('HU-N69: avisa al negocio con reservaId y sin avisar al cliente', async () => {
    await reprogramar().expect(200);
    const avisos = db.documentos('notificaciones').map(({ datos }) => datos);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      uid: 'n1',
      tipo: 'RESERVA_REPROGRAMADA',
      reservaId: 'r1',
      titulo: 'Reserva reprogramada',
      cuerpo:
        'Juan Pérez cambió su reserva SRV-7KQ2MX de Corte del 10/11/2026 a las 10:00 al 11/11/2026 a las 10:00. La solicitud espera tu respuesta.',
    });
  });

  it('C2: mueve solo la hora 30 minutos sin chocar con la reserva propia', async () => {
    const respuesta = await reprogramar('r1', 'c1', {
      inicio: '2026-11-10T10:30:00-06:00',
    }).expect(200);
    expect(respuesta.body.inicio).toBe('2026-11-10T16:30:00.000Z');
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'fin',
      new Date('2026-11-10T17:30:00.000Z'),
    );
  });

  it('C2: cambia a otro servicio activo del mismo negocio', async () => {
    const respuesta = await reprogramar('r1', 'c1', {
      inicio: INICIO.toISOString(),
      servicioId: 's2',
    }).expect(200);
    expect(respuesta.body).toMatchObject({ precio: 300, duracionMin: 90 });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      servicio: { id: 's2', nombre: 'Tinte', precio: 300, duracionMin: 90 },
      fin: new Date('2026-11-10T17:30:00.000Z'),
    });
    expect(db.almacen.get('negocios/n1/servicios/s2')?.tuvoReservas).toBe(true);
  });

  it('C3: rechaza la petición sin cambios', async () => {
    const original = { ...db.almacen.get('reservas/r1') };
    const respuesta = await reprogramar('r1', 'c1', {
      inicio: INICIO.toISOString(),
    }).expect(400);
    expect(respuesta.body.message).toContain(
      'No hay cambios: elige otra fecha, otra hora u otro servicio.',
    );
    expect(db.almacen.get('reservas/r1')).toEqual(original);
  });

  it.each([
    [
      'pendiente vencida',
      { estado: 'pendiente', venceEn: new Date(AHORA.getTime() - 1) },
      'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.',
    ],
    [
      'pendiente con la cita pasada',
      { estado: 'pendiente', inicio: new Date(AHORA.getTime() - 1) },
      'La cita ya pasó; esta reserva ya no se puede cambiar.',
    ],
    [
      'cancelada',
      { estado: 'cancelada' },
      'Esta reserva ya no se puede cambiar porque está cancelada.',
    ],
    [
      'completada',
      { estado: 'completada' },
      'Esta reserva ya no se puede cambiar porque está completada.',
    ],
    [
      'a menos de 24 horas',
      { inicio: new Date(AHORA.getTime() + 23 * HORA_MS) },
      'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
    ],
    [
      'con la cita pasada',
      { inicio: new Date(AHORA.getTime() - 1) },
      'La cita ya pasó; esta reserva ya no se puede cambiar.',
    ],
  ])('C4: no reprograma si está %s', async (_caso, cambios, mensaje) => {
    cambiarReserva(cambios);
    const original = { ...db.almacen.get('reservas/r1') };
    const respuesta = await reprogramar().expect(409);
    expect(respuesta.body.message).toBe(mensaje);
    expect(db.almacen.get('reservas/r1')).toEqual(original);
    expect(db.documentos('notificaciones')).toHaveLength(0);
  });

  it('C4: reprograma una Pendiente no vencida: sigue Pendiente y conserva venceEn, sin alargarlo (T18, RN-57)', async () => {
    const venceEn = new Date(AHORA.getTime() + 30 * 60 * 1000);
    cambiarReserva({ estado: 'pendiente', venceEn });
    const respuesta = await reprogramar().expect(200);
    expect(respuesta.body).toMatchObject({
      estado: 'pendiente',
      inicio: NUEVO_INICIO.toISOString(),
      venceEn: venceEn.toISOString(),
    });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'pendiente',
      inicio: NUEVO_INICIO,
      venceEn,
    });
    expect(db.documentos('notificaciones')).toHaveLength(1);
  });

  it('C4: reprogramar una Pendiente dos veces nunca extiende venceEn', async () => {
    const venceEn = new Date(AHORA.getTime() + 30 * 60 * 1000);
    cambiarReserva({ estado: 'pendiente', venceEn });
    await reprogramar().expect(200);
    vi.setSystemTime(new Date(AHORA.getTime() + 10 * 60 * 1000));
    const respuesta = await reprogramar('r1', 'c1', {
      inicio: '2026-11-12T10:00:00-06:00',
    }).expect(200);
    expect(respuesta.body.venceEn).toBe(venceEn.toISOString());
    expect(db.almacen.get('reservas/r1')).toMatchObject({ venceEn });
  });

  it('C4: una Confirmada que pasa a Pendiente recibe venceEn = min(ahora + 2 h, nuevo inicio)', async () => {
    const respuesta = await reprogramar().expect(200);
    expect(respuesta.body.venceEn).toBe(
      new Date(AHORA.getTime() + 2 * HORA_MS).toISOString(),
    );
  });

  it('BE#112: reprogramar reinicia la marca de recordatorio enviado y la reserva queda Pendiente', async () => {
    cambiarReserva({
      recordatorioEnviadoEn: new Date(AHORA.getTime() - HORA_MS),
    });
    await reprogramar().expect(200);
    const guardada = db.almacen.get('reservas/r1');
    expect(guardada?.estado).toBe('pendiente');
    expect(guardada).not.toHaveProperty('recordatorioEnviadoEn');
  });

  it.each([
    ['apagada', false, 0],
    ['activa', true, 1],
  ])(
    'C6: con nuevaSolicitud %s la bandeja siempre se crea y se mandan %i push (D9, T15)',
    async (_caso, nuevaSolicitud, pushes) => {
      db.sembrar('usuarios/n1/tokens/t1', {
        token: 'fcm-web',
        activo: true,
        plataforma: 'web',
      });
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud,
        reservaCancelada: true,
      });
      await reprogramar().expect(200);
      const avisos = db.documentos('notificaciones');
      expect(avisos).toHaveLength(1);
      expect(avisos[0].datos).toMatchObject({
        uid: 'n1',
        tipo: 'RESERVA_REPROGRAMADA',
      });
      expect(sendEachForMulticast).toHaveBeenCalledTimes(pushes);
    },
  );

  it('C4: una Pendiente puede moverse sobre su propio horario y cambiar de servicio', async () => {
    cambiarReserva({ estado: 'pendiente' });
    await reprogramar('r1', 'c1', {
      inicio: '2026-11-10T10:30:00-06:00',
    }).expect(200);
    await reprogramar('r1', 'c1', {
      inicio: '2026-11-10T10:30:00-06:00',
      servicioId: 's2',
    }).expect(200);
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'pendiente',
      servicio: { id: 's2', nombre: 'Tinte' },
    });
  });

  it('C4: acepta el borde de 24 horas exactas', async () => {
    cambiarReserva({ inicio: new Date(AHORA.getTime() + 24 * HORA_MS) });
    await reprogramar().expect(200);
  });

  it('C4: responde 409 si otra reserva ocupa el nuevo horario', async () => {
    db.sembrar('reservas/r0', {
      negocioId: 'n1',
      estado: 'confirmada',
      inicio: NUEVO_INICIO,
      fin: NUEVO_FIN,
    });
    const original = { ...db.almacen.get('reservas/r1') };
    const respuesta = await reprogramar().expect(409);
    expect(respuesta.body.message).toBe(
      'El horario elegido ya no está disponible. Elige otro horario.',
    );
    expect(db.almacen.get('reservas/r1')).toEqual(original);
  });

  it('C5: responde 404 si el servicio no existe, está inactivo o es de otro negocio', async () => {
    db.sembrar('negocios/n1/servicios/s2', {
      ...db.almacen.get('negocios/n1/servicios/s2'),
      activo: false,
    });
    const respuesta = await reprogramar('r1', 'c1', {
      inicio: INICIO.toISOString(),
      servicioId: 's2',
    }).expect(404);
    expect(respuesta.body.message).toBe(
      'Servicio no encontrado o no está disponible.',
    );
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'estado',
      'confirmada',
    );
  });

  it.each(['r1', 'no-existe'])(
    'C5: reserva ajena o inexistente (%s) responde el mismo 404',
    async (id) => {
      cambiarReserva({ clienteUid: 'c2' });
      const original = [...db.almacen.entries()];
      const respuesta = await reprogramar(id).expect(404);
      expect(respuesta.body.message).toBe('La reserva no existe.');
      expect([...db.almacen.entries()]).toEqual(original);
    },
  );

  it('C5: 401 sin token o con token inválido y 403 con cuenta de negocio', async () => {
    await request(servidor())
      .patch('/reservas/mias/r1/reprogramar')
      .send({ inicio: NUEVO_INICIO_TEXTO })
      .expect(401);
    await reprogramar('r1', 'invalido').expect(401);
    await reprogramar('r1', 'negocio-1').expect(403);
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'estado',
      'confirmada',
    );
  });

  it('C5: rechaza cuerpo inválido, campo extra o id con diagonal', async () => {
    await reprogramar('r1', 'c1', {}).expect(400);
    await reprogramar('r1', 'c1', { inicio: '2026-11-11 10:00' }).expect(400);
    const extra = await reprogramar('r1', 'c1', {
      inicio: NUEVO_INICIO_TEXTO,
      clienteUid: 'otro',
    }).expect(400);
    expect(extra.body.camposConError).toContain('clienteUid');
    const id = await reprogramar('a%2Fb').expect(400);
    expect(id.body.message).toBe('La reserva no es válida.');
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'estado',
      'confirmada',
    );
  });

  it('C6: la disponibilidad propia excluye la reserva; la pública no', async () => {
    const propias =
      await disponibilidadDeLaReserva('?fecha=2026-11-10').expect(200);
    expect(
      propias.body.find((hora: { hora: string }) => hora.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: true });
    const publicas = await horasPublicas();
    expect(
      publicas.body.find((hora: { hora: string }) => hora.hora === '10:00'),
    ).toEqual({ hora: '10:00', disponible: false });

    const dias = await disponibilidadDeLaReserva().expect(200);
    expect(dias.body).toHaveLength(30);
    expect(dias.body[0]).toEqual({ fecha: '2026-11-09', disponible: true });
  });

  it('C6: la disponibilidad propia responde 404 si la reserva es ajena y valida fecha y servicio', async () => {
    const ajena = await disponibilidadDeLaReserva('', 'r1', 'c2').expect(404);
    expect(ajena.body.message).toBe('La reserva no existe.');
    const fecha =
      await disponibilidadDeLaReserva('?fecha=2026-12-15').expect(400);
    expect(fecha.body.message).toContain(
      'La fecha debe estar dentro de los próximos 30 días.',
    );
    const servicio =
      await disponibilidadDeLaReserva('?servicioId=otro').expect(404);
    expect(servicio.body.message).toBe(
      'Servicio no encontrado o no está disponible.',
    );
  });

  it('C6: el detalle anuncia lo mismo que hace el PATCH', async () => {
    const vigente = await detalle().expect(200);
    expect(vigente.body).toMatchObject({
      reprogramable: true,
      reprogramableHasta: new Date(
        INICIO.getTime() - 24 * HORA_MS,
      ).toISOString(),
      motivoNoReprogramable: null,
    });
    await reprogramar().expect(200);

    // T18: tras reprogramar queda Pendiente y se puede volver a mover hasta la cita.
    const tras = await detalle().expect(200);
    expect(tras.body).toMatchObject({
      estado: 'pendiente',
      reprogramable: true,
      reprogramableHasta: NUEVO_INICIO.toISOString(),
      motivoNoReprogramable: null,
    });
    // El mismo cuerpo ya no cambia nada: 400, no un 409 engañoso.
    const repetido = await reprogramar().expect(400);
    expect(repetido.body.message).toContain('No hay cambios');
    await reprogramar('r1', 'c1', {
      inicio: '2026-11-12T10:00:00-06:00',
    }).expect(200);
  });
});
