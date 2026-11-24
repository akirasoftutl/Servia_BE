import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import { ANTICIPACION_RECORDATORIO_MIN } from './recordatorios-cita.constantes.js';
import { RecordatoriosCitaService } from './recordatorios-cita.service.js';

// Martes 24 de noviembre de 2026, 08:00 en Ciudad de México.
const AHORA = new Date('2026-11-24T14:00:00.000Z');
const MIN = 60_000;
const en = (minutos: number) => new Date(AHORA.getTime() + minutos * MIN);

function reserva(extra: Record<string, unknown> = {}) {
  return {
    clienteUid: 'c1',
    negocioId: 'n1',
    folio: 'SRV-7KQ2MX',
    estado: 'confirmada',
    servicio: { id: 's1', nombre: 'Corte de cabello', duracionMin: 60 },
    inicio: en(60),
    fin: en(120),
    ...extra,
  };
}

function preparar(habilitado = true) {
  const db = new FirestoreEnMemoria();
  db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });
  db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });
  for (const uid of ['c1', 'n1']) {
    db.sembrar(`usuarios/${uid}/tokens/t1`, {
      token: `tok-${uid}`,
      activo: true,
      plataforma: 'android',
    });
  }
  const enviar = vi.fn().mockResolvedValue({ responses: [] });
  const firebase = {
    firestore: () => db,
    messaging: () => ({ sendEachForMulticast: enviar }),
  } as unknown as FirebaseService;
  const config = { get: () => habilitado } as unknown as ConfigService;
  const servicio = new RecordatoriosCitaService(
    firebase,
    config,
    new NotificacionesService(firebase),
  );
  return { db, enviar, servicio };
}

const avisos = (db: FirestoreEnMemoria) =>
  db.documentos('notificaciones').map(({ datos }) => datos);

describe('RecordatoriosCitaService (HU-C79, HU-N72, BE#112)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('la anticipación propuesta por la issue y confirmada por el PO es de 2 horas', () => {
    expect(ANTICIPACION_RECORDATORIO_MIN).toBe(120);
  });

  describe('criterio 1: Confirmada que empieza en 2 horas o menos', () => {
    it('avisa al cliente y al negocio, ambos con reservaId y texto en la zona del negocio', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());

      expect(await servicio.recordarCitas(AHORA)).toBe(1);

      expect(avisos(db)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uid: 'c1',
            tipo: 'RECORDATORIO_CITA',
            reservaId: 'r1',
            leida: false,
            cuerpo:
              'Recuerda tu cita SRV-7KQ2MX de Corte de cabello el 24/11/2026 a las 09:00.',
          }),
          expect.objectContaining({
            uid: 'n1',
            tipo: 'RECORDATORIO_CITA_NEGOCIO',
            reservaId: 'r1',
            cuerpo: expect.stringContaining('Juan Pérez'),
          }),
        ]),
      );
      expect(avisos(db)).toHaveLength(2);
      expect(enviar).toHaveBeenCalledTimes(2);
      expect(db.almacen.get('reservas/r1')?.recordatorioEnviadoEn).toEqual(
        AHORA,
      );
    });

    it('la ventana incluye exactamente 2 h y excluye lo más lejano, lo que ya empezó y el instante actual', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/borde', reserva({ inicio: en(120) }));
      db.sembrar(
        'reservas/lejos',
        reserva({ inicio: new Date(en(120).getTime() + 1) }),
      );
      db.sembrar('reservas/ahora', reserva({ inicio: AHORA }));
      db.sembrar('reservas/pasada', reserva({ inicio: en(-30) }));

      expect(await servicio.recordarCitas(AHORA)).toBe(1);
      expect(avisos(db).every((a) => a.reservaId === 'borde')).toBe(true);
      expect(db.almacen.get('reservas/lejos')).not.toHaveProperty(
        'recordatorioEnviadoEn',
      );
    });

    it('una reserva confirmada con menos de 2 h de anticipación se recuerda en la siguiente ejecución', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva({ inicio: en(20) }));
      expect(await servicio.recordarCitas(AHORA)).toBe(1);
    });

    it('si el servidor estuvo apagado, recuerda al volver mientras la cita no haya empezado', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva({ inicio: en(5) }));
      expect(await servicio.recordarCitas(AHORA)).toBe(1);
    });
  });

  describe('criterio 2: otros estados no generan recordatorio (RN-48)', () => {
    it.each([
      'pendiente',
      'rechazada',
      'rechazada_vencimiento',
      'cancelada',
      'completada',
    ])('%s no se recuerda', async (estado) => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva({ estado }));

      expect(await servicio.recordarCitas(AHORA)).toBe(0);
      expect(avisos(db)).toHaveLength(0);
      expect(enviar).not.toHaveBeenCalled();
      expect(db.almacen.get('reservas/r1')).not.toHaveProperty(
        'recordatorioEnviadoEn',
      );
    });
  });

  describe('criterio 3: una sola vez por reserva', () => {
    it('correr la tarea varias veces no repite el aviso', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());

      expect(await servicio.recordarCitas(AHORA)).toBe(1);
      expect(await servicio.recordarCitas(AHORA)).toBe(0);
      expect(await servicio.recordarCitas(en(30))).toBe(0);

      expect(avisos(db)).toHaveLength(2);
      expect(enviar).toHaveBeenCalledTimes(2);
    });

    it('dos ejecuciones simultáneas mandan un solo recordatorio por destinatario', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());

      const [a, b] = await Promise.all([
        servicio.recordarCitas(AHORA),
        servicio.recordarCitas(AHORA),
      ]);

      expect(a + b).toBe(1);
      expect(avisos(db)).toHaveLength(2);
      expect(enviar).toHaveBeenCalledTimes(2);
    });
  });

  describe('criterio 4: cancelada antes de que corra la tarea', () => {
    it('una reserva cancelada entre la consulta y la escritura no se recuerda', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());
      // La consulta ya devolvió la reserva; antes de la transacción se cancela.
      const referencia = db.collection('reservas').doc('r1');
      db.sembrar('reservas/r1', { ...reserva(), estado: 'cancelada' });

      expect(
        await (
          servicio as unknown as {
            recordarUna: (r: unknown, a: Date) => Promise<boolean>;
          }
        ).recordarUna(referencia, AHORA),
      ).toBe(false);
      expect(avisos(db)).toHaveLength(0);
      expect(enviar).not.toHaveBeenCalled();
      expect(db.almacen.get('reservas/r1')).not.toHaveProperty(
        'recordatorioEnviadoEn',
      );
    });
  });

  describe('criterio 5: preferencias (D9, T15)', () => {
    it('con recordatorioCita=false el negocio conserva el aviso y no recibe push; el cliente sí', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud: true,
        reservaCancelada: true,
        recordatorioCita: false,
      });
      db.sembrar('reservas/r1', reserva());

      await servicio.recordarCitas(AHORA);

      expect(
        avisos(db)
          .map((a) => a.tipo)
          .sort((a, b) => String(a).localeCompare(String(b))),
      ).toEqual(['RECORDATORIO_CITA', 'RECORDATORIO_CITA_NEGOCIO']);
      expect(enviar).toHaveBeenCalledTimes(1);
      expect(enviar.mock.calls[0][0].tokens).toEqual(['tok-c1']);
    });

    it('sin preferencia guardada el negocio recibe el push (activado por omisión)', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());
      await servicio.recordarCitas(AHORA);
      expect(enviar).toHaveBeenCalledTimes(2);
    });

    it('las preferencias de otros avisos no apagan el recordatorio', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud: false,
        reservaCancelada: false,
      });
      db.sembrar('reservas/r1', reserva());
      await servicio.recordarCitas(AHORA);
      expect(enviar).toHaveBeenCalledTimes(2);
    });
  });

  describe('criterio 7: interruptor RECORDATORIOS_AUTOMATICOS', () => {
    it('con la tarea apagada no corre', async () => {
      const { db, servicio } = preparar(false);
      db.sembrar('reservas/r1', reserva());
      const recordar = vi.spyOn(servicio, 'recordarCitas');

      await servicio.recordarPorTarea();

      expect(recordar).not.toHaveBeenCalled();
      expect(avisos(db)).toHaveLength(0);
    });

    it('encendida, la tarea recuerda y registra cuántas', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());
      const log = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);

      await servicio.recordarPorTarea();

      expect(avisos(db)).toHaveLength(2);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('1 cita(s)'));
    });

    it('no se encima con la ejecución anterior', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());
      const recordar = vi.spyOn(servicio, 'recordarCitas');
      await Promise.all([
        servicio.recordarPorTarea(),
        servicio.recordarPorTarea(),
      ]);
      expect(recordar).toHaveBeenCalledTimes(1);
    });

    it('registra el error y no tumba la API si Firebase falla', async () => {
      const firebase = {
        firestore: () => {
          throw new Error('Firebase no está configurado.');
        },
      } as unknown as FirebaseService;
      const servicio = new RecordatoriosCitaService(firebase, {
        get: () => true,
      } as unknown as ConfigService);
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(servicio.recordarPorTarea()).resolves.toBeUndefined();
      expect(error).toHaveBeenCalled();
    });
  });

  describe('reprogramación (BE#117): la marca se reinicia', () => {
    it('una Pendiente con marca vieja no se recuerda; al confirmarse sin marca se recuerda de nuevo', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva());
      await servicio.recordarCitas(AHORA);
      expect(avisos(db)).toHaveLength(2);

      // Reprogramar: vuelve a Pendiente y quita la marca (lo hace reprogramar()).
      db.sembrar('reservas/r1', {
        ...reserva({ inicio: en(90), estado: 'pendiente' }),
      });
      expect(await servicio.recordarCitas(AHORA)).toBe(0);

      // El negocio la confirma: sin marca, se recuerda para la nueva hora.
      db.sembrar('reservas/r1', reserva({ inicio: en(90) }));
      expect(await servicio.recordarCitas(AHORA)).toBe(1);
      expect(avisos(db)).toHaveLength(4);
    });
  });

  describe('cuentas eliminadas (BE#116)', () => {
    it.each([
      ['con eliminandoEn', { nombre: 'Juan', eliminandoEn: AHORA }],
      ['inexistente', undefined],
    ])(
      'cliente %s no recibe recordatorio y no rompe la tarea',
      async (_n, perfil) => {
        const { db, enviar, servicio } = preparar();
        db.almacen.delete('usuarios/c1');
        if (perfil) db.sembrar('usuarios/c1', perfil);
        db.sembrar('reservas/r1', reserva());
        db.sembrar(
          'reservas/r2',
          reserva({ clienteUid: 'c2', folio: 'SRV-2' }),
        );
        db.sembrar('usuarios/c2', { nombre: 'Ana' });

        await expect(servicio.recordarCitas(AHORA)).resolves.toBe(1);

        expect(avisos(db).every((a) => a.reservaId === 'r2')).toBe(true);
        expect(avisos(db)).toHaveLength(2);
        expect(enviar).toHaveBeenCalledTimes(1);
        // Queda marcada: no se vuelve a leer cada minuto.
        expect(db.almacen.get('reservas/r1')?.recordatorioEnviadoEn).toEqual(
          AHORA,
        );
      },
    );
  });

  describe('lotes y fallos', () => {
    it('procesa más de un lote (250 reservas) sin repetir', async () => {
      const { db, servicio } = preparar();
      for (let i = 0; i < 250; i++) {
        db.sembrar(
          `reservas/r${String(i).padStart(3, '0')}`,
          reserva({ inicio: en(1 + (i % 100)) }),
        );
      }
      expect(await servicio.recordarCitas(AHORA)).toBe(250);
      expect(avisos(db)).toHaveLength(500);
      expect(await servicio.recordarCitas(AHORA)).toBe(0);
    });

    it('un fallo de FCM en un cliente no impide los demás ni deja la marca sin escribir', async () => {
      const { db, enviar, servicio } = preparar();
      db.sembrar('usuarios/c2/tokens/t1', { token: 'tok-c2', activo: true });
      db.sembrar('usuarios/c2', { nombre: 'Ana' });
      db.sembrar('reservas/r1', reserva({ inicio: en(10) }));
      db.sembrar('reservas/r2', reserva({ clienteUid: 'c2', inicio: en(20) }));
      enviar.mockImplementation(async ({ tokens }: { tokens: string[] }) => {
        if (tokens.includes('tok-c1')) throw new Error('FCM caído');
        return { responses: [] };
      });
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      expect(await servicio.recordarCitas(AHORA)).toBe(2);

      expect(
        avisos(db).filter((a) => a.reservaId === 'r2' && a.uid === 'c2'),
      ).toHaveLength(1);
      // La bandeja del cliente fallido se creó aunque el push falló.
      expect(
        avisos(db).filter((a) => a.reservaId === 'r1' && a.uid === 'c1'),
      ).toHaveLength(1);
      expect(db.almacen.get('reservas/r1')?.recordatorioEnviadoEn).toEqual(
        AHORA,
      );
      expect(db.almacen.get('reservas/r2')?.recordatorioEnviadoEn).toEqual(
        AHORA,
      );
    });

    it('si el aviso de una reserva lanza, las demás siguen', async () => {
      const { db, servicio } = preparar();
      db.sembrar('reservas/r1', reserva({ inicio: en(10) }));
      db.sembrar('reservas/r2', reserva({ inicio: en(20) }));
      const original = Reflect.get(
        NotificacionesService.prototype,
        'avisarRecordatorioCita',
      ) as (this: NotificacionesService, datos: unknown) => Promise<void>;
      let primera = true;
      vi.spyOn(
        NotificacionesService.prototype,
        'avisarRecordatorioCita',
      ).mockImplementation(function (this: NotificacionesService, datos) {
        if (primera) {
          primera = false;
          return Promise.reject(new Error('boom'));
        }
        return original.call(this, datos);
      });
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      expect(await servicio.recordarCitas(AHORA)).toBe(2);
      expect(avisos(db).some((a) => a.reservaId === 'r2')).toBe(true);
    });
  });
});
