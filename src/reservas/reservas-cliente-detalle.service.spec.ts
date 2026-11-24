import { Timestamp } from 'firebase-admin/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { DisponibilidadService } from '../negocios/disponibilidad.service.js';
import type { NotificacionesService } from '../notificaciones/notificaciones.service.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

const AHORA = new Date('2026-11-09T15:00:00.000Z');
const INICIO = new Date('2026-11-10T16:00:00.000Z');
const FIN = new Date('2026-11-10T17:00:00.000Z');
const VENCE = new Date('2026-11-09T17:00:00.000Z');
const CLIENTE = { uid: 'c1', tipo: 'cliente' as const };
const COPIA = {
  id: 's1',
  nombre: 'Corte original',
  precio: 150,
  duracionMin: 60,
};
const DIRECCION = {
  calle: 'Juárez',
  numeroExterior: '10',
  numeroInterior: '2',
  colonia: 'Centro',
  codigoPostal: '37000',
  municipio: 'León',
  estado: 'Guanajuato',
};

function preparar(cambios: Record<string, unknown> = {}) {
  const db = new FirestoreEnMemoria();
  db.sembrar('reservas/r1', {
    clienteUid: 'c1',
    negocioId: 'n1',
    folio: 'SRV-7KQ2MX',
    estado: 'pendiente',
    inicio: INICIO,
    fin: FIN,
    venceEn: VENCE,
    servicio: COPIA,
    observaciones: 'Con tijera',
    motivo: 'Motivo guardado',
    ...cambios,
  });
  db.sembrar('negocios/n1', {
    nombre: 'Salón',
    telefono: '4771234567',
    direccion: DIRECCION,
  });
  db.sembrar('negocios/n1/servicios/s1', {
    nombre: 'Nuevo',
    precio: 999,
    duracionMin: 90,
  });
  const firebase = { firestore: () => db } as unknown as FirebaseService;
  const notificaciones = {
    avisarReservaReprogramada: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificacionesService;
  const servicio = new ReservasClienteService(
    firebase,
    new DisponibilidadService(firebase),
    notificaciones,
  );
  return { db, servicio };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AHORA);
});
afterEach(() => vi.useRealTimers());

describe('ReservasClienteService.obtenerDetalle (MVP-20)', () => {
  it.each(['Date', 'Timestamp'])(
    'C1: devuelve el detalle exacto con fechas %s y la copia guardada',
    async (tipo) => {
      const fecha = (valor: Date) =>
        tipo === 'Timestamp' ? Timestamp.fromDate(valor) : valor;
      const { db, servicio } = preparar({
        inicio: fecha(INICIO),
        fin: fecha(FIN),
        venceEn: fecha(VENCE),
      });
      expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toEqual({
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
          direccionTexto:
            'Juárez 10 Int. 2, Col. Centro, 37000, León, Guanajuato',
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

  it.each([
    [{ direccion: 'Dirección anterior' }, 'Dirección anterior'],
    [{ direccionTexto: 'Texto anterior' }, 'Texto anterior'],
    [{ direccion: {}, telefono: 123 }, ''],
  ])(
    'C1: admite dirección anterior y teléfono solo de texto (%j)',
    async (datos, direccionTexto) => {
      const { db, servicio } = preparar();
      db.sembrar('negocios/n1', datos);
      expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).negocio).toEqual({
        id: 'n1',
        nombre: '',
        direccionTexto,
        telefono: '',
      });
    },
  );

  it('C1: conserva el detalle si el negocio ya no existe', async () => {
    const { db, servicio } = preparar();
    db.almacen.delete('negocios/n1');
    expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).negocio).toEqual({
      id: 'n1',
      nombre: '',
      direccionTexto: '',
      telefono: '',
    });
  });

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
    'C2: filtra motivo para %s canceladaPor=%s',
    async (estado, canceladaPor, motivo) => {
      const { servicio } = preparar({ estado, canceladaPor });
      expect((await servicio.obtenerDetalle(CLIENTE, 'r1')).motivo).toBe(
        motivo,
      );
    },
  );

  it('C2: motivo y observaciones ausentes o sin texto devuelven null', async () => {
    const { servicio } = preparar({
      estado: 'rechazada',
      motivo: 5,
      observaciones: undefined,
      venceEn: undefined,
    });
    expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toMatchObject({
      motivo: null,
      observaciones: null,
      venceEn: null,
    });
  });

  it.each(['no-existe', 'r1'])(
    'C3: inexistente o de otro cliente responde el mismo 404 (%s)',
    async (id) => {
      const { db, servicio } = preparar();
      await expect(
        servicio.obtenerDetalle({ uid: 'c2', tipo: 'cliente' }, id),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Reserva no encontrada.',
      });
      expect(db.lecturas).toEqual([`reservas/${id}`]);
    },
  );

  it.each([-1, 0])(
    'C4: aplica vencimiento efectivo con reloj fijo (venceEn ahora %s ms)',
    async (desfase) => {
      const { db, servicio } = preparar({
        venceEn: Timestamp.fromMillis(AHORA.getTime() + desfase),
      });
      expect(await servicio.obtenerDetalle(CLIENTE, 'r1')).toMatchObject({
        estado: 'rechazada_vencimiento',
        motivo: null,
      });
      expect(db.almacen.get('reservas/r1')?.estado).toBe('pendiente');
    },
  );

  it.each(['a/b', '', '   '])(
    'C5: id inválido responde 400 literal sin leer (%j)',
    async (id) => {
      const { db, servicio } = preparar();
      await expect(servicio.obtenerDetalle(CLIENTE, id)).rejects.toMatchObject({
        status: 400,
        message: 'La reserva no es válida.',
      });
      expect(db.lecturas).toEqual([]);
    },
  );

  it('C5: sin usuario responde 401 sin leer', async () => {
    const { db, servicio } = preparar();
    await expect(
      servicio.obtenerDetalle(undefined, 'r1'),
    ).rejects.toMatchObject({ status: 401 });
    expect(db.lecturas).toEqual([]);
  });
});

describe('ReservasClienteService.obtenerDetalle: cancelable (MVP-21 C6)', () => {
  const hora = 3600000;
  const casos: Array<{
    nombre: string;
    cambios: Record<string, unknown>;
    ahora?: Date;
    cancelable: boolean;
    hasta: string | null;
  }> = [
    {
      nombre: 'Pendiente vigente',
      cambios: {},
      cancelable: true,
      hasta: INICIO.toISOString(),
    },
    {
      nombre: 'Pendiente vencida',
      cambios: { venceEn: AHORA },
      cancelable: false,
      hasta: null,
    },
    {
      nombre: 'Confirmada con más de 24 h',
      cambios: { estado: 'confirmada' },
      cancelable: true,
      hasta: new Date(INICIO.getTime() - 24 * hora).toISOString(),
    },
    {
      nombre: 'Confirmada a 24 h exactas',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() + 24 * hora),
      },
      cancelable: true,
      hasta: AHORA.toISOString(),
    },
    {
      nombre: 'Confirmada a 24 h menos 1 ms',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() + 24 * hora - 1),
      },
      cancelable: false,
      hasta: new Date(AHORA.getTime() - 1).toISOString(),
    },
    {
      nombre: 'Confirmada con la cita ya pasada',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() - hora),
      },
      cancelable: false,
      hasta: new Date(AHORA.getTime() - 25 * hora).toISOString(),
    },
    {
      nombre: 'Confirmada entre 18:00 y 23:59 de México (UTC ya es otro día)',
      ahora: new Date('2026-11-10T04:30:00.000Z'),
      cambios: {
        estado: 'confirmada',
        inicio: new Date('2026-11-11T04:30:00.000Z'),
      },
      cancelable: true,
      hasta: '2026-11-10T04:30:00.000Z',
    },
    ...['cancelada', 'rechazada', 'completada'].map((estado) => ({
      nombre: `Estado ${estado}`,
      cambios: { estado },
      cancelable: false,
      hasta: null,
    })),
  ];

  it.each(casos)(
    'el detalle y el PATCH coinciden: $nombre',
    async ({ cambios, ahora, cancelable, hasta }) => {
      vi.setSystemTime(ahora ?? AHORA);
      const { servicio } = preparar(cambios);
      const detalle = await servicio.obtenerDetalle(CLIENTE, 'r1');
      expect(detalle.cancelable).toBe(cancelable);
      expect(detalle.cancelableHasta).toBe(hasta);
      const cancelacion = servicio.cancelar(CLIENTE, 'r1');
      if (cancelable) {
        await expect(cancelacion).resolves.toHaveProperty(
          'estado',
          'cancelada',
        );
      } else {
        await expect(cancelacion).rejects.toMatchObject({ status: 409 });
      }
    },
  );
});

describe('ReservasClienteService.obtenerDetalle: reprogramable (HU-C74)', () => {
  const hora = 3600000;
  const objetivo = '2026-11-11T10:00:00-06:00';

  function prepararParaReprogramar(cambios: Record<string, unknown> = {}) {
    const contexto = preparar(cambios);
    contexto.db.sembrar('negocios/n1', {
      nombre: 'Salón',
      visible: true,
      activo: true,
      aceptaReservas: true,
      zonaHoraria: 'America/Mexico_City',
    });
    contexto.db.sembrar('negocios/n1/servicios/s1', {
      nombre: 'Corte',
      precio: 150,
      duracionMin: 60,
      activo: true,
    });
    const dia = { abre: '09:00', cierra: '18:00' };
    contexto.db.sembrar('negocios/n1/horario/semana', {
      lunes: dia,
      martes: dia,
      miercoles: dia,
      jueves: dia,
      viernes: dia,
      sabado: null,
      domingo: null,
    });
    return contexto;
  }

  const casos: Array<{
    nombre: string;
    cambios: Record<string, unknown>;
    ahora?: Date;
    reprogramable: boolean;
    hasta: string | null;
    motivo: string | null;
  }> = [
    {
      nombre: 'Confirmada con más de 24 h',
      cambios: { estado: 'confirmada' },
      reprogramable: true,
      hasta: new Date(INICIO.getTime() - 24 * hora).toISOString(),
      motivo: null,
    },
    {
      nombre: 'Confirmada a 24 h exactas',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() + 24 * hora),
      },
      reprogramable: true,
      hasta: AHORA.toISOString(),
      motivo: null,
    },
    {
      nombre: 'Confirmada a 24 h menos 1 ms',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() + 24 * hora - 1),
      },
      reprogramable: false,
      hasta: new Date(AHORA.getTime() - 1).toISOString(),
      motivo:
        'Solo puedes cambiar una reserva confirmada hasta 24 horas antes de la cita.',
    },
    {
      nombre: 'Confirmada con la cita ya pasada',
      cambios: {
        estado: 'confirmada',
        inicio: new Date(AHORA.getTime() - hora),
      },
      reprogramable: false,
      hasta: new Date(AHORA.getTime() - 25 * hora).toISOString(),
      motivo: 'La cita ya pasó; esta reserva ya no se puede cambiar.',
    },
    {
      nombre: 'Pendiente no vencida',
      cambios: {},
      reprogramable: true,
      hasta: INICIO.toISOString(),
      motivo: null,
    },
    {
      nombre: 'Pendiente con menos de 24 h para la cita',
      cambios: { inicio: new Date(AHORA.getTime() + 3 * hora) },
      reprogramable: true,
      hasta: new Date(AHORA.getTime() + 3 * hora).toISOString(),
      motivo: null,
    },
    {
      nombre: 'Pendiente vencida',
      cambios: { venceEn: AHORA },
      reprogramable: false,
      hasta: null,
      motivo:
        'Esta solicitud venció sin respuesta del negocio y ya no se puede cambiar.',
    },
    {
      nombre: 'Pendiente con la cita ya pasada',
      cambios: { inicio: new Date(AHORA.getTime() - hora) },
      reprogramable: false,
      hasta: new Date(AHORA.getTime() - hora).toISOString(),
      motivo: 'La cita ya pasó; esta reserva ya no se puede cambiar.',
    },
    {
      nombre: 'Cancelada',
      cambios: { estado: 'cancelada' },
      reprogramable: false,
      hasta: null,
      motivo: 'Esta reserva ya no se puede cambiar porque está cancelada.',
    },
    {
      nombre: 'Completada',
      cambios: { estado: 'completada' },
      reprogramable: false,
      hasta: null,
      motivo: 'Esta reserva ya no se puede cambiar porque está completada.',
    },
  ];

  it.each(casos)(
    'el detalle y el PATCH coinciden: $nombre',
    async ({ cambios, ahora, reprogramable, hasta, motivo }) => {
      vi.setSystemTime(ahora ?? AHORA);
      const { servicio } = prepararParaReprogramar(cambios);
      const detalle = await servicio.obtenerDetalle(CLIENTE, 'r1');
      expect(detalle.reprogramable).toBe(reprogramable);
      expect(detalle.reprogramableHasta).toBe(hasta);
      expect(detalle.motivoNoReprogramable).toBe(motivo);
      const reprogramacion = servicio.reprogramar(CLIENTE, 'r1', {
        inicio: objetivo,
      });
      if (reprogramable) {
        await expect(reprogramacion).resolves.toHaveProperty(
          'estado',
          'pendiente',
        );
      } else {
        await expect(reprogramacion).rejects.toMatchObject({
          status: 409,
          message: motivo,
        });
      }
    },
  );
});
