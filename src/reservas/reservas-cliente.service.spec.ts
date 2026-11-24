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
  // Toda cuenta de cliente tiene su perfil en usuarios/{uid} (HU-C14: sin él,
  // o en eliminación, no se pueden crear reservas).
  for (const uid of ['c1', 'c2', 'c3']) {
    db.sembrar(`usuarios/${uid}`, {
      tipo: 'cliente',
      nombre: uid,
      activo: true,
    });
  }
  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const disponibilidad = new DisponibilidadService(firebase);
  const avisarSolicitudRegistrada = vi.fn().mockResolvedValue(undefined);
  const avisarNuevaSolicitud = vi.fn().mockResolvedValue(undefined);
  const avisarReservaReprogramada = vi.fn().mockResolvedValue(undefined);
  const notificaciones = {
    avisarSolicitudRegistrada,
    avisarNuevaSolicitud,
    avisarReservaReprogramada,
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
    avisarReservaReprogramada,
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

  it('HU-C14: rechaza con 403 la reserva de una cuenta que se está eliminando y no crea nada', async () => {
    const { db, servicio, reservas, avisarNuevaSolicitud } = preparar();
    db.sembrar('usuarios/c1', {
      tipo: 'cliente',
      nombre: 'Ana',
      eliminandoEn: new Date(),
    });

    await expect(servicio.crear(cliente(), solicitud())).rejects.toMatchObject({
      status: 403,
      message: 'Tu cuenta se está eliminando y ya no puede crear reservas.',
    });
    expect(reservas()).toEqual([]);
    expect(avisarNuevaSolicitud).not.toHaveBeenCalled();
  });

  it('HU-C14: rechaza con 403 si el perfil ya no existe (cuenta eliminada con token aún vigente)', async () => {
    const { db, servicio, reservas } = preparar();
    db.almacen.delete('usuarios/c1');

    await expect(servicio.crear(cliente(), solicitud())).rejects.toMatchObject({
      status: 403,
    });
    expect(reservas()).toEqual([]);
  });

  it('HU-C14: la marca de eliminación se escribe en una transacción que ya leyó la reserva: la creación concurrente no se cuela', async () => {
    const { db, servicio, reservas } = preparar();
    // Otra petición marca la cuenta justo después de que crear() leyó el perfil:
    // la transacción detecta el cambio, reintenta y entonces rechaza.
    const original = db.runTransaction.bind(db);
    let marcada = false;
    vi.spyOn(db, 'runTransaction').mockImplementation((operacion) =>
      original(async (tx) => {
        const resultado = await operacion(tx);
        if (!marcada) {
          marcada = true;
          db.escribir('usuarios/c1', {
            ...db.almacen.get('usuarios/c1'),
            eliminandoEn: new Date(),
          });
        }
        return resultado;
      }),
    );

    await expect(servicio.crear(cliente(), solicitud())).rejects.toMatchObject({
      status: 403,
    });
    expect(reservas()).toEqual([]);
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
    const { db, servicio, reservas } = preparar();
    db.sembrar('usuarios/token-uid', { tipo: 'cliente', nombre: 'Token' });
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

const NUEVO_INICIO_TEXTO = '2026-11-11T10:00:00-06:00';
const NUEVO_INICIO_UTC = new Date('2026-11-11T16:00:00.000Z');
const NUEVO_FIN_UTC = new Date('2026-11-11T17:00:00.000Z');

function prepararConfirmada(cambios: Record<string, unknown> = {}) {
  const contexto = preparar();
  contexto.db.sembrar('reservas/r1', {
    clienteUid: 'c1',
    negocioId: 'n1',
    folio: 'SRV-7KQ2MX',
    estado: 'confirmada',
    servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
    inicio: INICIO_UTC,
    fin: new Date('2026-11-10T17:00:00.000Z'),
    venceEn: new Date(AHORA.getTime() + 2 * 60 * 60 * 1000),
    observaciones: 'Sin tijera',
    ...cambios,
  });
  return contexto;
}

describe('ReservasClienteService.reprogramar (HU-C71 a HU-C73)', () => {
  it('BE#112: reinicia la marca de recordatorio enviado al volver a Pendiente', async () => {
    const { db, servicio } = prepararConfirmada({
      recordatorioEnviadoEn: new Date(AHORA.getTime() - 60_000),
    });

    await servicio.reprogramar(cliente(), 'r1', {
      inicio: NUEVO_INICIO_TEXTO,
    });

    expect(db.almacen.get('reservas/r1')).toMatchObject({
      estado: 'pendiente',
    });
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty(
      'recordatorioEnviadoEn',
    );
  });

  it('mueve la reserva, la devuelve pendiente y avisa al negocio', async () => {
    const { db, servicio, avisarReservaReprogramada, reservas } =
      prepararConfirmada();

    const respuesta = await servicio.reprogramar(cliente(), 'r1', {
      inicio: NUEVO_INICIO_TEXTO,
    });

    expect(respuesta).toEqual({
      id: 'r1',
      folio: 'SRV-7KQ2MX',
      estado: 'pendiente',
      inicio: NUEVO_INICIO_UTC.toISOString(),
      fin: NUEVO_FIN_UTC.toISOString(),
      precio: 150,
      duracionMin: 60,
      venceEn: '2026-11-09T17:00:00.000Z',
      reprogramadaEn: AHORA.toISOString(),
    });
    expect(db.almacen.get('reservas/r1')).toMatchObject({
      folio: 'SRV-7KQ2MX',
      clienteUid: 'c1',
      inicio: NUEVO_INICIO_UTC,
      fin: NUEVO_FIN_UTC,
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      estado: 'pendiente',
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
      actualizadaEn: AHORA,
      reprogramadaEn: AHORA,
      observaciones: 'Sin tijera',
    });
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('motivo');
    expect(db.almacen.get('reservas/r1')).not.toHaveProperty('canceladaPor');
    expect(db.almacen.get('negocios/n1')?.actualizadoEn).toBeDefined();
    expect(avisarReservaReprogramada).toHaveBeenCalledExactlyOnceWith({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicioAnterior: INICIO_UTC,
      inicioNuevo: NUEVO_INICIO_UTC,
    });
    expect(reservas()).toHaveLength(1);
  });

  describe('reserva Pendiente (decisión T18)', () => {
    const PENDIENTE = {
      estado: 'pendiente',
      // Plazo original a 30 min: reprogramar no puede alargarlo (RN-57, T18).
      venceEn: new Date(AHORA.getTime() + 30 * 60 * 1000),
    };
    const VENCE_ORIGINAL = new Date('2026-11-09T15:30:00.000Z');

    it('Pendiente a nuevo horario: sigue Pendiente, conserva el venceEn original y libera el horario anterior', async () => {
      const { db, servicio, disponibilidad, avisarReservaReprogramada } =
        prepararConfirmada(PENDIENTE);

      const respuesta = await servicio.reprogramar(cliente(), 'r1', {
        inicio: NUEVO_INICIO_TEXTO,
      });

      expect(respuesta).toMatchObject({
        estado: 'pendiente',
        inicio: NUEVO_INICIO_UTC.toISOString(),
        venceEn: VENCE_ORIGINAL.toISOString(),
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        inicio: NUEVO_INICIO_UTC,
        venceEn: VENCE_ORIGINAL,
        reprogramadaEn: AHORA,
      });
      expect(avisarReservaReprogramada).toHaveBeenCalledOnce();
      // RN-41, D2: el horario anterior (10:00 del martes) queda libre.
      const horas = (await disponibilidad.consultar(
        'n1',
        's1',
        '2026-11-10',
      )) as HoraDisponibilidadDto[];
      expect(horas.find((hora) => hora.hora === '10:00')?.disponible).toBe(
        true,
      );
    });

    it('Pendiente: venceEn = min(venceEn original, nuevo inicio) si la cita nueva llega antes del plazo', async () => {
      const { db, servicio } = prepararConfirmada({
        ...PENDIENTE,
        venceEn: new Date(AHORA.getTime() + 100 * 60 * 1000),
      });
      // 10:30 en México = 16:30 UTC; el plazo original vence a las 16:40 UTC.
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: '2026-11-09T10:30:00-06:00',
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        venceEn: new Date('2026-11-09T16:30:00.000Z'),
      });
    });

    it('Pendiente: reprogramaciones repetidas nunca extienden venceEn', async () => {
      const { db, servicio } = prepararConfirmada(PENDIENTE);
      const textos = [
        '2026-11-11T10:00:00-06:00',
        '2026-11-12T10:00:00-06:00',
        '2026-11-10T11:00:00-06:00',
      ];
      for (const [i, inicio] of textos.entries()) {
        // Pasa el tiempo, pero siempre dentro del plazo original (15:30 UTC).
        vi.setSystemTime(new Date(AHORA.getTime() + i * 5 * 60 * 1000));
        await servicio.reprogramar(cliente(), 'r1', { inicio });
        expect(db.almacen.get('reservas/r1')).toMatchObject({
          estado: 'pendiente',
          venceEn: VENCE_ORIGINAL,
        });
      }
    });

    it('Pendiente ya vencida no es reprogramable: no hay venceEn en el pasado que acotar', async () => {
      const { db, servicio } = prepararConfirmada({
        estado: 'pendiente',
        venceEn: new Date(AHORA.getTime() - 1),
      });
      const original = { ...db.almacen.get('reservas/r1') };
      await expect(
        servicio.reprogramar(cliente(), 'r1', {
          inicio: NUEVO_INICIO_TEXTO,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(db.almacen.get('reservas/r1')).toEqual(original);
    });

    it('Confirmada a Pendiente: venceEn = min(ahora + 2 h, nuevo inicio), es solicitud nueva', async () => {
      const { db, servicio } = prepararConfirmada({
        venceEn: new Date(AHORA.getTime() - 60 * 60 * 1000),
      });
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: NUEVO_INICIO_TEXTO,
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        venceEn: new Date('2026-11-09T17:00:00.000Z'),
      });
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: '2026-11-11T10:30:00-06:00',
      });
      // Ahora es Pendiente: ya no se alarga aunque pase por «ahora + 2 h».
      vi.setSystemTime(new Date(AHORA.getTime() + 60 * 60 * 1000));
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: '2026-11-12T10:00:00-06:00',
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        venceEn: new Date('2026-11-09T17:00:00.000Z'),
      });
    });

    it('Confirmada a Pendiente: venceEn no pasa del nuevo inicio si la cita queda a menos de 2 horas', async () => {
      const { db, servicio } = prepararConfirmada({
        inicio: new Date(AHORA.getTime() + 25 * 60 * 60 * 1000),
      });
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: '2026-11-09T10:30:00-06:00',
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        venceEn: new Date('2026-11-09T16:30:00.000Z'),
      });
    });

    it('Pendiente: puede moverse 30 minutos sin chocar consigo misma (RN-30, RN-41)', async () => {
      const { db, servicio } = prepararConfirmada(PENDIENTE);
      await expect(
        servicio.reprogramar(cliente(), 'r1', {
          inicio: '2026-11-10T10:30:00-06:00',
        }),
      ).resolves.toHaveProperty('estado', 'pendiente');
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        inicio: new Date('2026-11-10T16:30:00.000Z'),
      });
    });

    it('Pendiente: puede cambiar de servicio en el mismo horario', async () => {
      const { db, servicio } = prepararConfirmada(PENDIENTE);
      db.sembrar('negocios/n1/servicios/s2', {
        nombre: 'Tinte',
        precio: 300,
        duracionMin: 90,
        activo: true,
      });
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: INICIO,
        servicioId: 's2',
      });
      expect(db.almacen.get('reservas/r1')).toMatchObject({
        estado: 'pendiente',
        servicio: { id: 's2', nombre: 'Tinte', precio: 300, duracionMin: 90 },
      });
    });

    it('Pendiente sin cambios responde 400 (no 409) y no escribe', async () => {
      const { db, servicio } = prepararConfirmada(PENDIENTE);
      const original = { ...db.almacen.get('reservas/r1') };
      await expect(
        servicio.reprogramar(cliente(), 'r1', { inicio: INICIO }),
      ).rejects.toMatchObject({ status: 400 });
      expect(db.almacen.get('reservas/r1')).toEqual(original);
    });

    it('reintentar el mismo cuerpo tras reprogramar responde 400 de «sin cambios», no un 409 engañoso', async () => {
      const { servicio } = prepararConfirmada();
      await servicio.reprogramar(cliente(), 'r1', {
        inicio: NUEVO_INICIO_TEXTO,
      });
      await expect(
        servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
      ).rejects.toMatchObject({
        status: 400,
        message: 'No hay cambios: elige otra fecha, otra hora u otro servicio.',
      });
    });
  });

  it('no cuenta la propia reserva: permite moverla 30 minutos aunque traslape su intervalo anterior (HU-C72)', async () => {
    const { servicio, disponibilidad } = prepararConfirmada();
    await servicio.reprogramar(cliente(), 'r1', {
      inicio: '2026-11-10T10:30:00-06:00',
    });

    const horas = (await disponibilidad.consultar(
      'n1',
      's1',
      '2026-11-10',
    )) as HoraDisponibilidadDto[];
    // El servicio dura 60 min: desde 10:30 sigue ocupando la rejilla de 10:00.
    expect(horas.find((hora) => hora.hora === '09:30')?.disponible).toBe(true);
    expect(horas.find((hora) => hora.hora === '10:00')?.disponible).toBe(false);
    expect(horas.find((hora) => hora.hora === '10:30')?.disponible).toBe(false);
    expect(horas.find((hora) => hora.hora === '11:30')?.disponible).toBe(true);
  });

  it('copia el servicio nuevo y marca tuvoReservas cuando cambia de servicio (MVP-09, D6)', async () => {
    const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
      activo: true,
      tuvoReservas: false,
    });

    await servicio.reprogramar(cliente(), 'r1', {
      inicio: INICIO,
      servicioId: 's2',
    });

    expect(db.almacen.get('reservas/r1')).toMatchObject({
      servicio: { id: 's2', nombre: 'Tinte', precio: 300, duracionMin: 90 },
      fin: new Date('2026-11-10T17:30:00.000Z'),
    });
    expect(db.almacen.get('negocios/n1/servicios/s2')?.tuvoReservas).toBe(true);
    expect(avisarReservaReprogramada).toHaveBeenCalledWith(
      expect.objectContaining({ servicioNombre: 'Tinte' }),
    );
  });

  it('responde 400 y no escribe si no hay cambios', async () => {
    const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
    const original = { ...db.almacen.get('reservas/r1') };

    await expect(
      servicio.reprogramar(cliente(), 'r1', { inicio: INICIO }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'No hay cambios: elige otra fecha, otra hora u otro servicio.',
    });
    expect(db.almacen.get('reservas/r1')).toEqual(original);
    expect(avisarReservaReprogramada).not.toHaveBeenCalled();
  });

  it.each([
    [
      'cancelada',
      { estado: 'cancelada' },
      'Esta reserva ya no se puede cambiar porque está cancelada.',
    ],
    [
      'rechazada',
      { estado: 'rechazada' },
      'Esta reserva ya no se puede cambiar porque está rechazada.',
    ],
    [
      'completada',
      { estado: 'completada' },
      'Esta reserva ya no se puede cambiar porque está completada.',
    ],
    [
      'pendiente vencida',
      { estado: 'pendiente', venceEn: new Date(AHORA.getTime() - 1) },
      'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.',
    ],
    [
      'rechazada por vencimiento',
      { estado: 'rechazada_vencimiento' },
      'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.',
    ],
    [
      'pendiente con la cita pasada',
      {
        estado: 'pendiente',
        inicio: new Date(AHORA.getTime() - 60 * 60 * 1000),
      },
      'La cita ya pasó; esta reserva ya no se puede cambiar.',
    ],
    [
      'pendiente con la cita justo ahora',
      { estado: 'pendiente', inicio: AHORA },
      'La cita ya pasó; esta reserva ya no se puede cambiar.',
    ],
    [
      'con la cita pasada',
      { inicio: new Date(AHORA.getTime() - 60 * 60 * 1000) },
      'La cita ya pasó; esta reserva ya no se puede cambiar.',
    ],
    [
      'a menos de 24 horas',
      { inicio: new Date(AHORA.getTime() + 23 * 60 * 60 * 1000) },
      'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
    ],
  ])(
    'responde 409 y no mueve nada si está %s',
    async (_caso, cambios, mensaje) => {
      const { db, servicio, avisarReservaReprogramada } =
        prepararConfirmada(cambios);
      const original = { ...db.almacen.get('reservas/r1') };

      await expect(
        servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
      ).rejects.toMatchObject({ status: 409, message: mensaje });
      expect(db.almacen.get('reservas/r1')).toEqual(original);
      expect(avisarReservaReprogramada).not.toHaveBeenCalled();
    },
  );

  it('acepta el borde de 24 horas exactas', async () => {
    const { servicio } = prepararConfirmada({
      inicio: new Date(AHORA.getTime() + 24 * 60 * 60 * 1000),
    });
    await expect(
      servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
    ).resolves.toHaveProperty('estado', 'pendiente');
  });

  it('responde 409 si el nuevo horario ya está ocupado', async () => {
    const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
    db.sembrar('reservas/r0', {
      negocioId: 'n1',
      estado: 'confirmada',
      inicio: NUEVO_INICIO_UTC,
      fin: NUEVO_FIN_UTC,
    });

    await expect(
      servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'El horario elegido ya no está disponible. Elige otro horario.',
    });
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'estado',
      'confirmada',
    );
    expect(avisarReservaReprogramada).not.toHaveBeenCalled();
  });

  it.each([
    [
      'no existe',
      (db: FirestoreEnMemoria) => db.almacen.delete('negocios/n1/servicios/s2'),
    ],
    [
      'está inactivo',
      (db: FirestoreEnMemoria) =>
        db.sembrar('negocios/n1/servicios/s2', {
          nombre: 'Tinte',
          precio: 300,
          duracionMin: 90,
          activo: false,
        }),
    ],
  ])('responde 404 si el servicio %s', async (_caso, cambiar) => {
    const { db, servicio } = prepararConfirmada();
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
      activo: true,
    });
    cambiar(db);

    await expect(
      servicio.reprogramar(cliente(), 'r1', {
        inicio: INICIO,
        servicioId: 's2',
      }),
    ).rejects.toMatchObject({
      status: 404,
      message: 'Servicio no encontrado o no está disponible.',
    });
  });

  it.each(['no-existe', 'r1'])(
    'responde el mismo 404 para %s si la reserva es ajena o inexistente',
    async (id) => {
      const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
      db.sembrar('reservas/r1', {
        ...db.almacen.get('reservas/r1'),
        clienteUid: 'c2',
      });
      const original = [...db.almacen.entries()];

      await expect(
        servicio.reprogramar(cliente(), id, { inicio: NUEVO_INICIO_TEXTO }),
      ).rejects.toMatchObject({
        status: 404,
        message: 'La reserva no existe.',
      });
      expect([...db.almacen.entries()]).toEqual(original);
      expect(avisarReservaReprogramada).not.toHaveBeenCalled();
    },
  );

  it('responde 401 sin token y 400 con un id inválido sin escribir', async () => {
    const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
    await expect(
      servicio.reprogramar(undefined, 'r1', { inicio: NUEVO_INICIO_TEXTO }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    for (const id of ['a/b', '', '   ']) {
      await expect(
        servicio.reprogramar(cliente(), id, { inicio: NUEVO_INICIO_TEXTO }),
      ).rejects.toMatchObject({
        status: 400,
        message: 'La reserva no es válida.',
      });
    }
    expect(avisarReservaReprogramada).not.toHaveBeenCalled();
    expect(db.almacen.get('reservas/r1')).toHaveProperty(
      'estado',
      'confirmada',
    );
  });

  it('responde 409 si Firestore agota los reintentos (ABORTED)', async () => {
    const { db, servicio, avisarReservaReprogramada } = prepararConfirmada();
    vi.spyOn(db, 'runTransaction').mockRejectedValue(
      new ErrorTransaccionAbortada(),
    );
    await expect(
      servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'El horario elegido ya no está disponible. Elige otro horario.',
    });
    expect(avisarReservaReprogramada).not.toHaveBeenCalled();
  });

  it('la reserva se mueve igual si falla el aviso al negocio', async () => {
    const { servicio, avisarReservaReprogramada } = prepararConfirmada();
    avisarReservaReprogramada.mockRejectedValueOnce(new Error('FCM caído'));
    await expect(
      servicio.reprogramar(cliente(), 'r1', { inicio: NUEVO_INICIO_TEXTO }),
    ).resolves.toHaveProperty('folio', 'SRV-7KQ2MX');
  });
});

describe('ReservasClienteService.consultarDisponibilidad (HU-C72)', () => {
  it('no cuenta la reserva propia como ocupada, pero sí para la ruta pública', async () => {
    const { servicio, disponibilidad } = prepararConfirmada();
    const propias = (await servicio.consultarDisponibilidad(cliente(), 'r1', {
      fecha: '2026-11-10',
    })) as HoraDisponibilidadDto[];
    const publicas = (await disponibilidad.consultar(
      'n1',
      's1',
      '2026-11-10',
    )) as HoraDisponibilidadDto[];

    expect(propias.find((hora) => hora.hora === '10:00')).toEqual({
      hora: '10:00',
      disponible: true,
    });
    expect(publicas.find((hora) => hora.hora === '10:00')).toEqual({
      hora: '10:00',
      disponible: false,
    });
    expect(propias).toHaveLength(publicas.length);
  });

  it('sin fecha devuelve los 30 días y con otro servicio usa su duración', async () => {
    const { db, servicio } = prepararConfirmada();
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
      activo: true,
    });
    const dias = await servicio.consultarDisponibilidad(cliente(), 'r1', {});
    expect(dias).toHaveLength(30);
    expect(dias[0]).toEqual({ fecha: '2026-11-09', disponible: true });
    const horas = (await servicio.consultarDisponibilidad(cliente(), 'r1', {
      servicioId: 's2',
      fecha: '2026-11-10',
    })) as HoraDisponibilidadDto[];
    expect(horas.find((hora) => hora.hora === '17:30')).toBeUndefined();
  });

  it('responde 404 si la reserva es ajena o inexistente y no revela datos', async () => {
    const { db, servicio } = prepararConfirmada();
    db.sembrar('reservas/r1', {
      ...db.almacen.get('reservas/r1'),
      clienteUid: 'c2',
    });
    for (const id of ['r1', 'no-existe']) {
      await expect(
        servicio.consultarDisponibilidad(cliente(), id, {}),
      ).rejects.toMatchObject({
        status: 404,
        message: 'La reserva no existe.',
      });
    }
  });

  it('responde 400 por fecha inválida y 404 por servicio inactivo', async () => {
    const { db, servicio } = prepararConfirmada();
    db.sembrar('negocios/n1/servicios/s2', {
      nombre: 'Tinte',
      precio: 300,
      duracionMin: 90,
      activo: false,
    });
    await expect(
      servicio.consultarDisponibilidad(cliente(), 'r1', {
        fecha: '2026-12-15',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'La fecha debe estar dentro de los próximos 30 días.',
    });
    await expect(
      servicio.consultarDisponibilidad(cliente(), 'r1', { servicioId: 's2' }),
    ).rejects.toMatchObject({
      status: 404,
      message: 'Servicio no encontrado o no está disponible.',
    });
  });

  it('responde 401 sin token y 400 con un id inválido', async () => {
    const { servicio } = prepararConfirmada();
    await expect(
      servicio.consultarDisponibilidad(undefined, 'r1', {}),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      servicio.consultarDisponibilidad(cliente(), 'a/b', {}),
    ).rejects.toMatchObject({
      status: 400,
      message: 'La reserva no es válida.',
    });
  });
});
