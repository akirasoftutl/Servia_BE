import { createHash } from 'node:crypto';
import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { NotificacionesService } from './notificaciones.service.js';

const AHORA = new Date('2026-11-09T15:00:00.000Z');
const USUARIO: UsuarioAutenticado = { uid: 'u1', tipo: 'cliente' };

const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

function preparar() {
  const db = new FirestoreEnMemoria();
  const sendEachForMulticast = vi.fn().mockResolvedValue({
    successCount: 0,
    failureCount: 0,
    responses: [],
  });
  const firebase = {
    firestore: () => db,
    messaging: () => ({ sendEachForMulticast }),
  } as unknown as FirebaseService;
  const servicio = new NotificacionesService(firebase);
  return { db, servicio, sendEachForMulticast };
}

function aviso(
  uid: string,
  creadaEn: Date,
  cambios: Record<string, unknown> = {},
) {
  return {
    uid,
    tipo: 'SOLICITUD_REGISTRADA',
    reservaId: 'r1',
    titulo: 'Solicitud enviada',
    cuerpo: 'Cuerpo',
    leida: false,
    creadaEn,
    ...cambios,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('NotificacionesService.registrarToken (MVP-28)', () => {
  it('guarda el token con id SHA-256, activo y fechas', async () => {
    const { db, servicio } = preparar();

    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'android',
    });

    expect(db.almacen.get(`usuarios/u1/tokens/${hash('tok-1')}`)).toEqual({
      token: 'tok-1',
      plataforma: 'android',
      activo: true,
      creadoEn: AHORA,
      actualizadoEn: AHORA,
    });
  });

  it('es idempotente: conserva creadoEn y solo refresca actualizadoEn', async () => {
    const { db, servicio } = preparar();
    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'android',
    });

    vi.setSystemTime(new Date('2026-11-09T16:00:00.000Z'));
    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'ios',
    });

    const documentos = db.documentosDeGrupo('tokens');
    expect(documentos).toHaveLength(1);
    expect(documentos[0].datos).toMatchObject({
      plataforma: 'ios',
      activo: true,
      creadoEn: AHORA,
      actualizadoEn: new Date('2026-11-09T16:00:00.000Z'),
    });
  });

  it('desactiva el mismo token en la cuenta anterior', async () => {
    const { db, servicio } = preparar();
    db.sembrar('usuarios/u2/tokens/viejo', {
      token: 'tok-1',
      plataforma: 'android',
      activo: true,
      creadoEn: AHORA,
      actualizadoEn: AHORA,
    });

    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'ios',
    });

    expect(db.almacen.get('usuarios/u2/tokens/viejo')).toMatchObject({
      activo: false,
      actualizadoEn: AHORA,
    });
    expect(db.almacen.get(`usuarios/u1/tokens/${hash('tok-1')}`)).toMatchObject(
      { activo: true },
    );
  });

  it('reactiva un token propio desactivado sin cambiar creadoEn', async () => {
    const { db, servicio } = preparar();
    const antiguo = new Date('2026-11-01T10:00:00.000Z');
    db.sembrar(`usuarios/u1/tokens/${hash('tok-1')}`, {
      token: 'tok-1',
      plataforma: 'android',
      activo: false,
      creadoEn: antiguo,
      actualizadoEn: antiguo,
    });

    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'web',
    });

    expect(db.almacen.get(`usuarios/u1/tokens/${hash('tok-1')}`)).toMatchObject(
      {
        plataforma: 'web',
        activo: true,
        creadoEn: antiguo,
        actualizadoEn: AHORA,
      },
    );
  });

  it('exige el usuario del token de sesión', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.registrarToken(undefined, {
        token: 'tok-1',
        plataforma: 'android',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('NotificacionesService.eliminarToken (MVP-28)', () => {
  it('desactiva el token propio y no falla si no existía', async () => {
    const { db, servicio } = preparar();
    await servicio.registrarToken(USUARIO, {
      token: 'tok-1',
      plataforma: 'android',
    });

    await servicio.eliminarToken(USUARIO, { token: 'tok-1' });
    expect(db.almacen.get(`usuarios/u1/tokens/${hash('tok-1')}`)).toMatchObject(
      { activo: false },
    );

    await expect(
      servicio.eliminarToken(USUARIO, { token: 'no-existe' }),
    ).resolves.toBeUndefined();
  });

  it('no toca el token de otro usuario', async () => {
    const { db, servicio } = preparar();
    db.sembrar(`usuarios/u2/tokens/${hash('tok-1')}`, {
      token: 'tok-1',
      plataforma: 'android',
      activo: true,
      creadoEn: AHORA,
      actualizadoEn: AHORA,
    });

    await servicio.eliminarToken(USUARIO, { token: 'tok-1' });

    expect(db.almacen.get(`usuarios/u2/tokens/${hash('tok-1')}`)).toMatchObject(
      { activo: true },
    );
  });

  it('exige el usuario del token de sesión', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.eliminarToken(undefined, { token: 'tok-1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('NotificacionesService.notificar (MVP-28)', () => {
  it('crea el aviso y manda el push a los tokens activos', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: true,
    });
    db.sembrar('usuarios/u1/tokens/t2', {
      token: 'fcm-2',
      activo: true,
    });
    db.sembrar('usuarios/u1/tokens/t3', {
      token: 'fcm-3',
      activo: false,
    });
    sendEachForMulticast.mockResolvedValue({
      successCount: 2,
      failureCount: 0,
      responses: [{ success: true }, { success: true }],
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'SOLICITUD_REGISTRADA',
      reservaId: 'r1',
      titulo: 'Solicitud enviada',
      cuerpo: 'Tu solicitud quedó registrada.',
    });

    const [avisoCreado] = db.documentos('notificaciones');
    expect(avisoCreado.datos).toEqual({
      uid: 'u1',
      tipo: 'SOLICITUD_REGISTRADA',
      reservaId: 'r1',
      titulo: 'Solicitud enviada',
      cuerpo: 'Tu solicitud quedó registrada.',
      leida: false,
      creadaEn: AHORA,
    });
    expect(sendEachForMulticast).toHaveBeenCalledWith({
      tokens: ['fcm-1', 'fcm-2'],
      notification: {
        title: 'Solicitud enviada',
        body: 'Tu solicitud quedó registrada.',
      },
      data: {
        tipo: 'SOLICITUD_REGISTRADA',
        notificacionId: avisoCreado.ruta.split('/')[1],
        reservaId: 'r1',
      },
    });
  });

  it('no manda push si el usuario no tiene tokens activos', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: false,
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'RESERVA_VENCIDA',
      titulo: 'Solicitud vencida',
      cuerpo: 'Venció.',
    });

    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(db.documentos('notificaciones')).toHaveLength(1);
  });

  it('si el push falla, no lanza y el aviso queda en la lista', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: true,
    });
    sendEachForMulticast.mockRejectedValue(new Error('FCM no disponible'));

    await expect(
      servicio.notificar({
        uid: 'u1',
        tipo: 'SOLICITUD_REGISTRADA',
        reservaId: 'r1',
        titulo: 'Solicitud enviada',
        cuerpo: 'Tu solicitud quedó registrada.',
      }),
    ).resolves.toBeUndefined();

    expect(db.documentos('notificaciones')).toHaveLength(1);
    expect(db.almacen.get('usuarios/u1/tokens/t1')).toMatchObject({
      activo: true,
    });
  });

  it('desactiva el token que FCM rechaza como no registrado o inválido', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: true,
    });
    db.sembrar('usuarios/u1/tokens/t2', {
      token: 'fcm-2',
      activo: true,
    });
    sendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 1,
      responses: [
        {
          success: false,
          error: { code: 'messaging/registration-token-not-registered' },
        },
        { success: true },
      ],
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'RESERVA_CONFIRMADA',
      reservaId: 'r1',
      titulo: 'Reserva confirmada',
      cuerpo: 'Confirmada.',
    });

    expect(db.almacen.get('usuarios/u1/tokens/t1')).toMatchObject({
      activo: false,
      actualizadoEn: AHORA,
    });
    expect(db.almacen.get('usuarios/u1/tokens/t2')).toMatchObject({
      activo: true,
    });
    expect(db.documentos('notificaciones')).toHaveLength(1);
  });

  it('un error de red no desactiva los tokens', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: true,
    });
    sendEachForMulticast.mockRejectedValue(new Error('timeout'));

    await servicio.notificar({
      uid: 'u1',
      tipo: 'RESERVA_VENCIDA',
      reservaId: 'r1',
      titulo: 'Solicitud vencida',
      cuerpo: 'Venció.',
    });

    expect(db.almacen.get('usuarios/u1/tokens/t1')).toMatchObject({
      activo: true,
    });
  });

  it('incluye el icono de la PWA en el push web (MVP-29)', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-web',
      activo: true,
      plataforma: 'web',
    });
    db.sembrar('usuarios/u1/tokens/t2', {
      token: 'fcm-android',
      activo: true,
      plataforma: 'android',
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'NUEVA_SOLICITUD',
      reservaId: 'r1',
      titulo: 'Nueva solicitud',
      cuerpo: 'Llegó una solicitud.',
    });

    expect(sendEachForMulticast).toHaveBeenCalledWith(
      expect.objectContaining({
        tokens: ['fcm-web', 'fcm-android'],
        webpush: {
          notification: { icon: '/pwa-192x192.png' },
        },
      }),
    );
  });

  it('no agrega webpush si ningún token es de plataforma web', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-android',
      activo: true,
      plataforma: 'android',
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'NUEVA_SOLICITUD',
      reservaId: 'r1',
      titulo: 'Nueva solicitud',
      cuerpo: 'Llegó una solicitud.',
    });

    const [llamada] = sendEachForMulticast.mock.calls[0];
    expect(llamada).not.toHaveProperty('webpush');
  });

  it('no incluye reservaId en data cuando el aviso no tiene reserva', async () => {
    const { db, servicio, sendEachForMulticast } = preparar();
    db.sembrar('usuarios/u1/tokens/t1', {
      token: 'fcm-1',
      activo: true,
    });
    sendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    await servicio.notificar({
      uid: 'u1',
      tipo: 'RESERVA_VENCIDA',
      titulo: 'Solicitud vencida',
      cuerpo: 'Venció.',
    });

    const [avisoCreado] = db.documentos('notificaciones');
    expect(sendEachForMulticast).toHaveBeenCalledTimes(1);
    const payload = sendEachForMulticast.mock.calls[0][0];
    expect(payload).toEqual({
      tokens: ['fcm-1'],
      notification: {
        title: 'Solicitud vencida',
        body: 'Venció.',
      },
      data: {
        tipo: 'RESERVA_VENCIDA',
        notificacionId: avisoCreado.ruta.split('/')[1],
      },
    });
    expect(payload.data).not.toHaveProperty('reservaId');
  });
});

describe('NotificacionesService.listar (MVP-28)', () => {
  it('devuelve los avisos del usuario del más nuevo al más viejo, con noLeidas y cursor', async () => {
    const { db, servicio } = preparar();
    db.sembrar(
      'notificaciones/n1',
      aviso('u1', new Date('2026-11-08T10:00:00.000Z')),
    );
    db.sembrar(
      'notificaciones/n2',
      aviso('u1', new Date('2026-11-08T11:00:00.000Z'), { leida: true }),
    );
    db.sembrar(
      'notificaciones/n3',
      aviso('u1', new Date('2026-11-08T12:00:00.000Z')),
    );
    db.sembrar(
      'notificaciones/n4',
      aviso('u2', new Date('2026-11-08T13:00:00.000Z')),
    );

    const primera = await servicio.listar(USUARIO, { limite: 2 });
    expect(primera.items.map((item) => item.id)).toEqual(['n3', 'n2']);
    expect(primera.noLeidas).toBe(2);
    expect(primera.siguiente).toEqual(expect.any(String));

    const segunda = await servicio.listar(USUARIO, {
      limite: 2,
      cursor: primera.siguiente!,
    });
    expect(segunda.items.map((item) => item.id)).toEqual(['n1']);
    expect(segunda.noLeidas).toBe(2);
    expect(segunda.siguiente).toBeNull();
  });

  it('cada usuario solo ve sus propios avisos', async () => {
    const { db, servicio } = preparar();
    db.sembrar(
      'notificaciones/n1',
      aviso('u2', new Date('2026-11-08T10:00:00.000Z')),
    );

    const respuesta = await servicio.listar(USUARIO, { limite: 20 });

    expect(respuesta).toEqual({ items: [], noLeidas: 0, siguiente: null });
  });

  it('rechaza un cursor de otro usuario', async () => {
    const { db, servicio } = preparar();
    db.sembrar(
      'notificaciones/n1',
      aviso('u2', new Date('2026-11-08T10:00:00.000Z')),
    );
    const cursor = `v1.${Buffer.from(
      JSON.stringify({
        uid: 'u2',
        creadaEn: '2026-11-08T10:00:00.000Z',
        id: 'n1',
      }),
    ).toString('base64url')}`;

    await expect(
      servicio.listar(USUARIO, { limite: 20, cursor }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un cursor ilegible', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.listar(USUARIO, { limite: 20, cursor: 'v1.%%%' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exige el usuario del token de sesión', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.listar(undefined, { limite: 20 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('NotificacionesService.marcarLeida (MVP-28)', () => {
  it('marca el aviso propio como leído y baja el conteo de no leídas', async () => {
    const { db, servicio } = preparar();
    db.sembrar('notificaciones/n1', aviso('u1', AHORA));

    const marcado = await servicio.marcarLeida(USUARIO, 'n1');
    expect(marcado.leida).toBe(true);
    expect(db.almacen.get('notificaciones/n1')).toMatchObject({ leida: true });

    const listado = await servicio.listar(USUARIO, { limite: 20 });
    expect(listado.noLeidas).toBe(0);
  });

  it('es idempotente', async () => {
    const { db, servicio } = preparar();
    db.sembrar('notificaciones/n1', aviso('u1', AHORA, { leida: true }));

    await expect(servicio.marcarLeida(USUARIO, 'n1')).resolves.toMatchObject({
      id: 'n1',
      leida: true,
    });
    expect(db.documentos('notificaciones')).toHaveLength(1);
  });

  it('responde 404 si el aviso es de otro usuario', async () => {
    const { db, servicio } = preparar();
    db.sembrar('notificaciones/n1', aviso('u2', AHORA));

    await expect(servicio.marcarLeida(USUARIO, 'n1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.almacen.get('notificaciones/n1')).toMatchObject({ leida: false });
  });

  it('responde 404 si el aviso no existe', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.marcarLeida(USUARIO, 'no-existe'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('exige el usuario del token de sesión', async () => {
    const { servicio } = preparar();
    await expect(servicio.marcarLeida(undefined, 'n1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['con diagonal', 'a/b'],
    ['punto', '.'],
    ['doble punto', '..'],
  ])(
    'responde 404 si el id es inválido (%s) sin consultar Firestore',
    async (_caso, id) => {
      const { db, servicio } = preparar();

      await expect(servicio.marcarLeida(USUARIO, id)).rejects.toMatchObject({
        message: 'El aviso no existe.',
        status: 404,
      });
      expect(db.lecturas).toHaveLength(0);
    },
  );
});

describe('NotificacionesService avisos al cliente (MVP-28)', () => {
  it('avisa la solicitud registrada con fecha, hora y venceEn del negocio', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });

    await servicio.avisarSolicitudRegistrada({
      uid: 'u1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
      negocioId: 'n1',
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      uid: 'u1',
      tipo: 'SOLICITUD_REGISTRADA',
      reservaId: 'r1',
      titulo: 'Solicitud enviada',
      cuerpo:
        'Tu solicitud SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 quedó registrada. El negocio tiene hasta las 11:00 para responder.',
    });
  });

  it('avisa la reserva confirmada', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });

    await servicio.avisarReservaConfirmada({
      uid: 'u1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      negocioId: 'n1',
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      tipo: 'RESERVA_CONFIRMADA',
      titulo: 'Reserva confirmada',
      cuerpo:
        'Tu reserva SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 fue confirmada.',
    });
  });

  it('avisa la reserva rechazada con el motivo', async () => {
    const { db, servicio } = preparar();

    await servicio.avisarReservaRechazada({
      uid: 'u1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      motivo: 'No hay disponibilidad',
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      tipo: 'RESERVA_RECHAZADA',
      titulo: 'Reserva rechazada',
      cuerpo:
        'Tu solicitud SRV-7KQ2MX de Corte fue rechazada. Motivo: No hay disponibilidad',
    });
  });

  it('avisa la solicitud vencida', async () => {
    const { db, servicio } = preparar();

    await servicio.avisarReservaVencida({
      uid: 'u1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      tipo: 'RESERVA_VENCIDA',
      titulo: 'Solicitud vencida',
      cuerpo:
        'El negocio no respondió a tiempo tu solicitud SRV-7KQ2MX de Corte. Puedes elegir otro horario.',
    });
  });

  it('avisa la reserva cancelada por el negocio con el motivo', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });

    await servicio.avisarReservaCanceladaPorNegocio({
      uid: 'u1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      motivo: 'Emergencia',
      negocioId: 'n1',
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      tipo: 'RESERVA_CANCELADA_NEGOCIO',
      titulo: 'Reserva cancelada por el negocio',
      cuerpo:
        'Tu reserva SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 fue cancelada. Motivo: Emergencia',
    });
  });
});

describe('NotificacionesService avisos al negocio (MVP-29)', () => {
  it('avisa la solicitud nueva con el nombre del cliente y la hora límite del negocio', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });
    db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });

    await servicio.avisarNuevaSolicitud({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      uid: 'n1',
      tipo: 'NUEVA_SOLICITUD',
      reservaId: 'r1',
      titulo: 'Nueva solicitud',
      cuerpo:
        'Juan Pérez pidió Corte para el 10/11/2026 a las 10:00. Tienes hasta las 11:00 para responder.',
    });
  });

  it('usa un nombre genérico si no encuentra al cliente y el aviso no se pierde', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });

    await servicio.avisarNuevaSolicitud({
      negocioId: 'n1',
      clienteUid: 'c-desconocido',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
      venceEn: new Date('2026-11-09T17:00:00.000Z'),
    });

    expect(db.documentos('notificaciones')[0].datos).toMatchObject({
      uid: 'n1',
      tipo: 'NUEVA_SOLICITUD',
      cuerpo:
        'Un cliente pidió Corte para el 10/11/2026 a las 10:00. Tienes hasta las 11:00 para responder.',
    });
  });

  it('avisa solo al negocio cuando el cliente cancela su reserva', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });
    db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });

    await servicio.avisarReservaCanceladaPorCliente({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicio: new Date('2026-11-10T16:00:00.000Z'),
    });

    const avisos = db.documentos('notificaciones');
    expect(avisos).toHaveLength(1);
    expect(avisos[0].datos).toMatchObject({
      uid: 'n1',
      tipo: 'RESERVA_CANCELADA_CLIENTE',
      reservaId: 'r1',
      titulo: 'Reserva cancelada por el cliente',
      cuerpo:
        'Juan Pérez canceló su reserva SRV-7KQ2MX de Corte del 10/11/2026 a las 10:00. El horario quedó libre.',
    });
  });

  it('avisa solo al negocio con las fechas anterior y nueva al reprogramar (HU-N69)', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });
    db.sembrar('usuarios/c1', { nombre: 'Juan Pérez' });

    await servicio.avisarReservaReprogramada({
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicioAnterior: new Date('2026-11-10T16:00:00.000Z'),
      inicioNuevo: new Date('2026-11-11T16:00:00.000Z'),
    });

    const avisos = db.documentos('notificaciones');
    expect(avisos).toHaveLength(1);
    expect(avisos[0].datos).toMatchObject({
      uid: 'n1',
      tipo: 'RESERVA_REPROGRAMADA',
      reservaId: 'r1',
      titulo: 'Reserva reprogramada',
      cuerpo:
        'Juan Pérez cambió su reserva SRV-7KQ2MX de Corte del 10/11/2026 a las 10:00 al 11/11/2026 a las 10:00. La solicitud espera tu respuesta.',
    });
  });

  describe('push de RESERVA_REPROGRAMADA y la preferencia nuevaSolicitud (D9, T15)', () => {
    const reprogramada = {
      negocioId: 'n1',
      clienteUid: 'c1',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicioAnterior: new Date('2026-11-10T16:00:00.000Z'),
      inicioNuevo: new Date('2026-11-11T16:00:00.000Z'),
    };
    function negocioConToken() {
      const contexto = preparar();
      contexto.db.sembrar('negocios/n1', {
        zonaHoraria: 'America/Mexico_City',
      });
      contexto.db.sembrar('usuarios/n1/tokens/t1', {
        token: 'fcm-web',
        activo: true,
        plataforma: 'web',
      });
      return contexto;
    }

    it('con nuevaSolicitud apagada crea la bandeja pero no manda push', async () => {
      const { db, servicio, sendEachForMulticast } = negocioConToken();
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud: false,
        reservaCancelada: true,
      });

      await servicio.avisarReservaReprogramada(reprogramada);

      expect(db.documentos('notificaciones')).toHaveLength(1);
      expect(db.documentos('notificaciones')[0].datos).toMatchObject({
        uid: 'n1',
        tipo: 'RESERVA_REPROGRAMADA',
      });
      expect(sendEachForMulticast).not.toHaveBeenCalled();
    });

    it('con nuevaSolicitud activa (o sin preferencia) crea la bandeja y manda push', async () => {
      const { db, servicio, sendEachForMulticast } = negocioConToken();
      await servicio.avisarReservaReprogramada(reprogramada);
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud: true,
        reservaCancelada: false,
      });
      await servicio.avisarReservaReprogramada(reprogramada);

      expect(db.documentos('notificaciones')).toHaveLength(2);
      expect(sendEachForMulticast).toHaveBeenCalledTimes(2);
    });

    it('reservaCancelada apagada no afecta al push de reprogramación', async () => {
      const { db, servicio, sendEachForMulticast } = negocioConToken();
      db.sembrar('usuarios/n1/preferencias/notificaciones', {
        nuevaSolicitud: true,
        reservaCancelada: false,
      });
      await servicio.avisarReservaReprogramada(reprogramada);
      expect(sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
  });

  it('usa un nombre genérico si no encuentra al cliente y el aviso no se pierde', async () => {
    const { db, servicio } = preparar();
    db.sembrar('negocios/n1', { zonaHoraria: 'America/Mexico_City' });

    await servicio.avisarReservaReprogramada({
      negocioId: 'n1',
      clienteUid: 'c-desconocido',
      reservaId: 'r1',
      folio: 'SRV-7KQ2MX',
      servicioNombre: 'Corte',
      inicioAnterior: new Date('2026-11-10T16:00:00.000Z'),
      inicioNuevo: new Date('2026-11-11T16:00:00.000Z'),
    });

    const avisos = db.documentos('notificaciones');
    expect(avisos).toHaveLength(1);
    expect(avisos[0].datos).toMatchObject({
      uid: 'n1',
      tipo: 'RESERVA_REPROGRAMADA',
      cuerpo:
        'Un cliente cambió su reserva SRV-7KQ2MX de Corte del 10/11/2026 a las 10:00 al 11/11/2026 a las 10:00. La solicitud espera tu respuesta.',
    });
  });
});
