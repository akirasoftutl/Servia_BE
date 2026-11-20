import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ErrorTransaccionAbortada,
  FirestoreEnMemoria,
} from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import type { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import type { HoraDisponibilidadDto } from '../negocios/dto/respuesta-disponibilidad.dto.js';
import type { CrearReservaDto } from './dto/crear-reserva.dto.js';
import { FORMATO_FOLIO } from './folio.util.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

// Lunes 9 de noviembre de 2026, 09:00 en Ciudad de México (UTC-6).
const AHORA = new Date('2026-11-09T15:00:00.000Z');
// Martes 10 de noviembre de 2026, 10:00 en Ciudad de México.
const INICIO = '2026-11-10T10:00:00-06:00';
const INICIO_UTC = new Date('2026-11-10T16:00:00.000Z');

const HORARIO = {
  lunes: { abre: '09:00', cierra: '18:00' },
  martes: { abre: '09:00', cierra: '18:00' },
  miercoles: { abre: '09:00', cierra: '18:00' },
  jueves: { abre: '09:00', cierra: '18:00' },
  viernes: { abre: '09:00', cierra: '18:00' },
  sabado: null,
  domingo: null,
};

const cliente = (uid = 'c1') => ({ uid, tipo: 'cliente' as const });

const solicitud = (
  cambios: Partial<CrearReservaDto> = {},
): CrearReservaDto => ({
  negocioId: 'n1',
  servicioId: 's1',
  inicio: INICIO,
  ...cambios,
});

function preparar() {
  const db = new FirestoreEnMemoria();
  db.sembrar('negocios/n1', {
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
    tuvoReservas: false,
  });
  db.sembrar('negocios/n1/horario/semana', HORARIO);
  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const disponibilidad = new DisponibilidadService(firebase);
  const avisarSolicitudRegistrada = vi.fn().mockResolvedValue(undefined);
  const avisarNuevaSolicitud = vi.fn().mockResolvedValue(undefined);
  const notificaciones = {
    avisarSolicitudRegistrada,
    avisarNuevaSolicitud,
  } as unknown as NotificacionesService;
  const servicio = new ReservasClienteService(
    firebase,
    disponibilidad,
    notificaciones,
  );
  const reservas = () => db.documentos('reservas').map(({ datos }) => datos);
  return {
    db,
    servicio,
    disponibilidad,
    notificaciones,
    avisarSolicitudRegistrada,
    avisarNuevaSolicitud,
    reservas,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ReservasClienteService.crear (MVP-18)', () => {
  it('liga la reserva al cliente, negocio y servicio con la copia de precio y duración', async () => {
    const { servicio, reservas } = preparar();

    const respuesta = await servicio.crear(
      cliente(),
      solicitud({ observaciones: 'Llego temprano' }),
    );

    expect(respuesta).toEqual({
      id: expect.any(String),
      folio: expect.stringMatching(FORMATO_FOLIO),
      estado: 'pendiente',
      inicio: '2026-11-10T16:00:00.000Z',
      fin: '2026-11-10T17:00:00.000Z',
      precio: 150,
      duracionMin: 60,
      venceEn: '2026-11-09T17:00:00.000Z',
    });
    expect(reservas()).toEqual([
      {
        folio: respuesta.folio,
        clienteUid: 'c1',
        negocioId: 'n1',
        servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
        inicio: INICIO_UTC,
        fin: new Date('2026-11-10T17:00:00.000Z'),
        estado: 'pendiente',
        observaciones: 'Llego temprano',
        venceEn: new Date('2026-11-09T17:00:00.000Z'),
        creadaEn: AHORA,
        actualizadaEn: AHORA,
      },
    ]);
  });

  it('la copia del servicio no cambia si después se edita el servicio', async () => {
    const { db, servicio, reservas } = preparar();
    await servicio.crear(cliente(), solicitud());
    db.sembrar('negocios/n1/servicios/s1', {
      ...db.almacen.get('negocios/n1/servicios/s1'),
      precio: 999,
      duracionMin: 90,
    });
    expect(reservas()[0].servicio).toEqual({
      id: 's1',
      nombre: 'Corte',
      precio: 150,
      duracionMin: 60,
    });
  });

  it('marca el servicio con tuvoReservas (D6)', async () => {
    const { db, servicio } = preparar();
    await servicio.crear(cliente(), solicitud());
    expect(db.almacen.get('negocios/n1/servicios/s1')?.tuvoReservas).toBe(true);
  });

  it('empieza Pendiente y vence a las 2 horas cuando la cita es después (RN-55, RN-57)', async () => {
    const { servicio, reservas } = preparar();
    const respuesta = await servicio.crear(cliente(), solicitud());
    expect(respuesta.estado).toBe('pendiente');
    expect(reservas()[0].estado).toBe('pendiente');
    expect(reservas()[0].venceEn).toEqual(
      new Date(AHORA.getTime() + 2 * 60 * 60 * 1000),
    );
  });

  it('vence a la hora de inicio cuando la cita llega antes de 2 horas (RN-57)', async () => {
    const { servicio, reservas } = preparar();
    // Hoy 10:00 local, una hora después de AHORA (09:00).
    const respuesta = await servicio.crear(
      cliente(),
      solicitud({ inicio: '2026-11-09T10:00:00-06:00' }),
    );
    expect(respuesta.venceEn).toBe('2026-11-09T16:00:00.000Z');
    expect(reservas()[0].venceEn).toEqual(new Date('2026-11-09T16:00:00.000Z'));
  });

  it('responde 409 y no crea nada si el horario ya está ocupado (RN-31, RN-40)', async () => {
    const { db, servicio, reservas } = preparar();
    db.sembrar('reservas/r0', {
      negocioId: 'n1',
      estado: 'confirmada',
      inicio: new Date('2026-11-10T15:30:00.000Z'),
      fin: new Date('2026-11-10T16:30:00.000Z'),
    });
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(reservas()).toHaveLength(1);
    expect(db.almacen.get('negocios/n1/servicios/s1')?.tuvoReservas).toBe(
      false,
    );
  });

  it('una Pendiente no vencida ocupa el horario (RN-41, D2)', async () => {
    const { db, servicio } = preparar();
    db.sembrar('reservas/r0', {
      negocioId: 'n1',
      estado: 'pendiente',
      inicio: INICIO_UTC,
      fin: new Date('2026-11-10T17:00:00.000Z'),
      venceEn: new Date('2026-11-09T16:00:00.000Z'),
    });
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('una Pendiente vencida ya no ocupa el horario aunque la tarea no haya corrido (RN-58)', async () => {
    const { db, servicio, reservas } = preparar();
    db.sembrar('reservas/r0', {
      negocioId: 'n1',
      estado: 'pendiente',
      inicio: INICIO_UTC,
      fin: new Date('2026-11-10T17:00:00.000Z'),
      venceEn: new Date('2026-11-09T14:00:00.000Z'),
    });
    await servicio.crear(cliente(), solicitud());
    expect(reservas()).toHaveLength(2);
  });

  it('una reserva rechazada o cancelada no ocupa el horario', async () => {
    const { db, servicio, reservas } = preparar();
    for (const [id, estado] of [
      ['r0', 'rechazada'],
      ['r1', 'cancelada'],
    ]) {
      db.sembrar(`reservas/${id}`, {
        negocioId: 'n1',
        estado,
        inicio: INICIO_UTC,
        fin: new Date('2026-11-10T17:00:00.000Z'),
      });
    }
    await servicio.crear(cliente(), solicitud());
    expect(reservas()).toHaveLength(3);
  });

  it('responde 409 si un bloqueo activo cubre el horario (RN-33)', async () => {
    const { db, servicio, reservas } = preparar();
    db.sembrar('negocios/n1/bloqueos/b1', {
      activo: true,
      inicio: new Date('2026-11-10T15:00:00.000Z'),
      fin: new Date('2026-11-10T18:00:00.000Z'),
    });
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(reservas()).toHaveLength(0);
  });

  it('responde 409 si el negocio pausó las reservas', async () => {
    const { db, servicio, reservas } = preparar();
    db.sembrar('negocios/n1', {
      ...db.almacen.get('negocios/n1'),
      aceptaReservas: false,
    });
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(reservas()).toHaveLength(0);
  });

  it.each([
    ['fuera del horario', '2026-11-10T19:00:00-06:00'],
    ['el servicio no cabe antes del cierre', '2026-11-10T17:30:00-06:00'],
    [
      'no es un inicio de la rejilla de 30 minutos',
      '2026-11-10T10:15:00-06:00',
    ],
    ['día sin horario', '2026-11-14T10:00:00-06:00'],
  ])('responde 409 si %s', async (_caso, inicio) => {
    const { servicio, reservas } = preparar();
    await expect(
      servicio.crear(cliente(), solicitud({ inicio })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(reservas()).toHaveLength(0);
  });

  it('usa America/Mexico_City si el negocio no tiene zona horaria', async () => {
    const { db, servicio } = preparar();
    const { zonaHoraria: _zona, ...negocio } = db.almacen.get('negocios/n1')!;
    db.sembrar('negocios/n1', negocio);
    const respuesta = await servicio.crear(cliente(), solicitud());
    expect(respuesta.inicio).toBe('2026-11-10T16:00:00.000Z');
  });

  it.each([
    ['ya pasó', '2026-11-09T08:00:00-06:00'],
    ['está fuera de los próximos 30 días', '2026-12-15T10:00:00-06:00'],
  ])('responde 400 si el inicio %s', async (_caso, inicio) => {
    const { servicio } = preparar();
    await expect(
      servicio.crear(cliente(), solicitud({ inicio })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    [
      'el negocio no existe',
      (db: FirestoreEnMemoria) => db.almacen.delete('negocios/n1'),
    ],
    [
      'el negocio no es visible',
      (db: FirestoreEnMemoria) =>
        db.sembrar('negocios/n1', {
          ...db.almacen.get('negocios/n1'),
          visible: false,
        }),
    ],
    [
      'el negocio está inactivo',
      (db: FirestoreEnMemoria) =>
        db.sembrar('negocios/n1', {
          ...db.almacen.get('negocios/n1'),
          activo: false,
        }),
    ],
    [
      'el servicio no existe',
      (db: FirestoreEnMemoria) => db.almacen.delete('negocios/n1/servicios/s1'),
    ],
    [
      'el servicio está inactivo',
      (db: FirestoreEnMemoria) =>
        db.sembrar('negocios/n1/servicios/s1', {
          ...db.almacen.get('negocios/n1/servicios/s1'),
          activo: false,
        }),
    ],
  ])('responde 404 si %s', async (_caso, cambiar) => {
    const { db, servicio, reservas } = preparar();
    cambiar(db);
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(reservas()).toHaveLength(0);
  });

  it('responde 401 sin usuario y toma el cliente del token', async () => {
    const { servicio, reservas } = preparar();
    await expect(servicio.crear(undefined, solicitud())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await servicio.crear(cliente('token-uid'), solicitud());
    expect(reservas()[0].clienteUid).toBe('token-uid');
  });

  it('si dos clientes envían el mismo horario a la vez, solo se registra una reserva', async () => {
    const { servicio, reservas } = preparar();

    const resultados = await Promise.allSettled([
      servicio.crear(cliente('c1'), solicitud()),
      servicio.crear(cliente('c2'), solicitud()),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazos = resultados.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(rechazos).toHaveLength(1);
    expect(rechazos[0].reason).toBeInstanceOf(ConflictException);
    expect(reservas()).toHaveLength(1);
  });

  it('dos solicitudes simultáneas que se traslapan (10:00 y 10:30) no se crean las dos (D3)', async () => {
    const { servicio, reservas } = preparar();
    const resultados = await Promise.allSettled([
      servicio.crear(cliente('c1'), solicitud()),
      servicio.crear(
        cliente('c2'),
        solicitud({ inicio: '2026-11-10T10:30:00-06:00' }),
      ),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(reservas()).toHaveLength(1);
  });

  it('dos solicitudes simultáneas de servicios distintos del mismo negocio que se traslapan: solo se crea una (D3, RN-40)', async () => {
    const { db, servicio, reservas } = preparar();
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
      activo: true,
      tuvoReservas: false,
    });

    const resultados = await Promise.allSettled([
      servicio.crear(cliente('c1'), solicitud()),
      servicio.crear(
        cliente('c2'),
        solicitud({ servicioId: 's2', inicio: '2026-11-10T10:30:00-06:00' }),
      ),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazos = resultados.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(rechazos[0]?.reason).toBeInstanceOf(ConflictException);
    expect(reservas()).toHaveLength(1);
  });

  it('el horario queda ocupado para los demás clientes desde ese momento (RN-41)', async () => {
    const { servicio, disponibilidad } = preparar();
    const antes = (await disponibilidad.consultar(
      'n1',
      's1',
      '2026-11-10',
    )) as HoraDisponibilidadDto[];
    expect(antes.find((h) => h.hora === '10:00')?.disponible).toBe(true);

    await servicio.crear(cliente('c1'), solicitud());

    const despues = (await disponibilidad.consultar(
      'n1',
      's1',
      '2026-11-10',
    )) as HoraDisponibilidadDto[];
    expect(despues.find((h) => h.hora === '10:00')?.disponible).toBe(false);
    expect(despues.find((h) => h.hora === '09:30')?.disponible).toBe(false);
    expect(despues.find((h) => h.hora === '11:00')?.disponible).toBe(true);
    await expect(
      servicio.crear(cliente('c2'), solicitud()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('responde 409 si Firestore agota los reintentos de la transacción (ABORTED)', async () => {
    const { db, servicio, reservas } = preparar();
    vi.spyOn(db, 'runTransaction').mockRejectedValue(
      new ErrorTransaccionAbortada(),
    );
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(reservas()).toHaveLength(0);
  });

  it('no convierte en 409 otros errores de Firestore', async () => {
    const { db, servicio } = preparar();
    const otro = Object.assign(new Error('no disponible'), { code: 14 });
    vi.spyOn(db, 'runTransaction').mockRejectedValue(otro);
    await expect(servicio.crear(cliente(), solicitud())).rejects.toBe(otro);
  });

  it('con contención en el doc del negocio reintenta y crea la reserva', async () => {
    const { db, servicio, reservas } = preparar();
    // Otra escritura sobre el negocio entre la lectura y la confirmación.
    const original = db.runTransaction.bind(db);
    let interferir = true;
    vi.spyOn(db, 'runTransaction').mockImplementation((operacion) =>
      original(async (tx) => {
        const resultado = await operacion(tx);
        if (interferir) {
          interferir = false;
          db.sembrar('negocios/n1', { ...db.almacen.get('negocios/n1') });
        }
        return resultado;
      }),
    );
    await servicio.crear(cliente(), solicitud());
    expect(db.intentos).toBe(2);
    expect(reservas()).toHaveLength(1);
  });

  it('genera un folio único: si el candidato ya existe, prueba otro', async () => {
    const { db, servicio } = preparar();
    db.sembrar('reservas/r0', { folio: 'SRV-AAAAAA', negocioId: 'otro' });
    const candidatos = ['SRV-AAAAAA', 'SRV-BBBBBB'];
    servicio.generarFolio = () => candidatos.shift()!;
    const respuesta = await servicio.crear(cliente(), solicitud());
    expect(respuesta.folio).toBe('SRV-BBBBBB');
  });

  it('avisa al cliente después de crear la reserva (MVP-28)', async () => {
    const { servicio, avisarSolicitudRegistrada } = preparar();
    const respuesta = await servicio.crear(cliente('c1'), solicitud());

    expect(avisarSolicitudRegistrada).toHaveBeenCalledWith({
      uid: 'c1',
      reservaId: respuesta.id,
      folio: respuesta.folio,
      servicioNombre: 'Corte',
      inicio: INICIO_UTC,
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
      negocioId: 'n1',
    });
  });

  it('avisa al negocio de la solicitud nueva después de crear la reserva (MVP-29)', async () => {
    const { servicio, avisarNuevaSolicitud } = preparar();
    const respuesta = await servicio.crear(cliente('c1'), solicitud());

    expect(avisarNuevaSolicitud).toHaveBeenCalledWith({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: respuesta.id,
      folio: respuesta.folio,
      servicioNombre: 'Corte',
      inicio: INICIO_UTC,
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
    });
  });

  it('si el aviso falla, la reserva se crea igual (MVP-28)', async () => {
    const { servicio, avisarSolicitudRegistrada, reservas } = preparar();
    avisarSolicitudRegistrada.mockRejectedValueOnce(
      new Error('FCM no disponible'),
    );

    const respuesta = await servicio.crear(cliente(), solicitud());

    expect(respuesta.estado).toBe('pendiente');
    expect(reservas()).toHaveLength(1);
  });

  it('si el aviso al negocio falla, la reserva se crea igual (MVP-29)', async () => {
    const { servicio, avisarNuevaSolicitud, reservas } = preparar();
    avisarNuevaSolicitud.mockRejectedValueOnce(new Error('FCM no disponible'));

    const respuesta = await servicio.crear(cliente(), solicitud());

    expect(respuesta.estado).toBe('pendiente');
    expect(reservas()).toHaveLength(1);
  });

  it('no avisa si la reserva no se pudo crear', async () => {
    const { servicio, avisarSolicitudRegistrada, avisarNuevaSolicitud } =
      preparar();
    await expect(servicio.crear(undefined, solicitud())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(avisarSolicitudRegistrada).not.toHaveBeenCalled();
    expect(avisarNuevaSolicitud).not.toHaveBeenCalled();
  });
});
