import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getFirestore } from 'firebase-admin/firestore';
import { AppModule } from '../src/app.module.js';
import { RecordatoriosCitaService } from '../src/reservas/recordatorios-cita.service.js';
import { hayEmulador, limpiarEmulador } from './emulador.js';

// Firestore real (emulador): la consulta por estado e inicio, la transacción
// que marca la reserva y la carrera entre ejecuciones simultáneas de la tarea.
// Sin emuladores se omite.
const describirConEmulador = hayEmulador ? describe : describe.skip;

describirConEmulador('Recordatorio de la cita con el emulador BE#112', () => {
  let app: INestApplication;
  let servicio: RecordatoriosCitaService;
  const db = () => getFirestore();
  const en = (minutos: number) => new Date(Date.now() + minutos * 60_000);
  const avisos = async () =>
    (await db().collection('notificaciones').get()).docs.map((d) => d.data());

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    await app.init();
    servicio = app.get(RecordatoriosCitaService);
  });
  beforeEach(async () => {
    await limpiarEmulador();
    await db().doc('negocios/n1').set({ zonaHoraria: 'America/Mexico_City' });
    await db().doc('usuarios/c1').set({ nombre: 'Juan Pérez' });
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const reserva = (id: string, extra: Record<string, unknown> = {}) =>
    db()
      .doc(`reservas/${id}`)
      .set({
        clienteUid: 'c1',
        negocioId: 'n1',
        folio: `SRV-${id}`,
        estado: 'confirmada',
        servicio: { id: 's1', nombre: 'Corte', duracionMin: 60 },
        inicio: en(60),
        fin: en(120),
        ...extra,
      });

  it('solo recuerda las Confirmadas dentro de la ventana y las marca', async () => {
    await reserva('dentro');
    await reserva('lejos', { inicio: en(180) });
    await reserva('pasada', { inicio: en(-10) });
    await reserva('pendiente', { estado: 'pendiente' });
    await reserva('cancelada', { estado: 'cancelada' });

    expect(await servicio.recordarCitas(new Date())).toBe(1);

    expect((await avisos()).map((a) => a.reservaId)).toEqual([
      'dentro',
      'dentro',
    ]);
    expect(
      (await db().doc('reservas/dentro').get()).data()?.recordatorioEnviadoEn,
    ).toBeDefined();
    expect(
      (await db().doc('reservas/lejos').get()).data()?.recordatorioEnviadoEn,
    ).toBeUndefined();
  });

  it('varias ejecuciones simultáneas mandan un solo recordatorio por reserva', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => reserva(`r${i}`)));

    const resultados = await Promise.all(
      Array.from({ length: 5 }, () => servicio.recordarCitas(new Date())),
    );

    expect(resultados.reduce((a, b) => a + b, 0)).toBe(20);
    const lista = await avisos();
    expect(lista).toHaveLength(40);
    for (let i = 0; i < 20; i++) {
      expect(lista.filter((a) => a.reservaId === `r${i}`)).toHaveLength(2);
    }
  });

  it('un cliente con la baja en curso no recibe recordatorio y no rompe la tarea', async () => {
    await db().doc('usuarios/c1').set({
      nombre: 'Juan Pérez',
      eliminandoEn: new Date(),
    });
    await reserva('r1');
    await reserva('r2', { clienteUid: 'c2' });
    await db().doc('usuarios/c2').set({ nombre: 'Ana' });

    expect(await servicio.recordarCitas(new Date())).toBe(1);
    expect((await avisos()).every((a) => a.reservaId === 'r2')).toBe(true);
  });
});
