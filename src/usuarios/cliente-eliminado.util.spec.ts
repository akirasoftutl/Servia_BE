import { describe, expect, it } from 'vitest';
import {
  anonimizarAviso,
  CLIENTE_ELIMINADO,
  contactoDeCliente,
  reservasQueImpiden,
} from './cliente-eliminado.util.js';

const AHORA = new Date('2026-11-24T12:00:00.000Z');
const hora = (h: number) => new Date(AHORA.getTime() + h * 3_600_000);

const doc = (id: string, datos: Record<string, unknown>) => ({
  id,
  data: () => datos,
});

describe('contactoDeCliente (RN-46, HU-C14)', () => {
  it('sin documento muestra «Cliente eliminado» y contacto null', () => {
    expect(contactoDeCliente(undefined)).toEqual({
      nombre: CLIENTE_ELIMINADO,
      telefono: null,
      correo: null,
    });
    expect(CLIENTE_ELIMINADO).toBe('Cliente eliminado');
  });

  it('un documento marcado como en eliminación ya no expone sus datos', () => {
    expect(
      contactoDeCliente({
        nombre: 'Ana',
        telefono: '4771234567',
        correo: 'a@example.com',
        eliminandoEn: new Date(),
      }),
    ).toEqual({ nombre: CLIENTE_ELIMINADO, telefono: null, correo: null });
  });

  it('un cliente vigente conserva sus datos, aunque esté desactivado', () => {
    expect(
      contactoDeCliente({
        nombre: 'Ana',
        telefono: '4771234567',
        correo: 'a@example.com',
        activo: false,
      }),
    ).toEqual({
      nombre: 'Ana',
      telefono: '4771234567',
      correo: 'a@example.com',
    });
  });

  it('un documento vigente incompleto sigue dando nombre vacío y null', () => {
    expect(contactoDeCliente({})).toEqual({
      nombre: '',
      telefono: null,
      correo: null,
    });
  });
});

describe('reservasQueImpiden (HU-C14, RN-41, RN-57)', () => {
  const futura = (estado: string, extra = {}) => ({
    estado,
    inicio: hora(48),
    venceEn: hora(1),
    ...extra,
  });

  it('cuenta Pendientes vigentes y Confirmadas futuras, con folio, estado e inicio', () => {
    const r = reservasQueImpiden(
      [
        doc('a', { ...futura('pendiente'), folio: 'SRV-AAAAAA' }),
        doc('b', { ...futura('confirmada'), folio: 'SRV-BBBBBB' }),
      ],
      AHORA,
    );
    expect(r).toEqual([
      {
        id: 'a',
        folio: 'SRV-AAAAAA',
        estado: 'pendiente',
        inicio: hora(48).toISOString(),
      },
      {
        id: 'b',
        folio: 'SRV-BBBBBB',
        estado: 'confirmada',
        inicio: hora(48).toISOString(),
      },
    ]);
  });

  it('una Pendiente vencida cuenta como Rechazada por vencimiento y no bloquea', () => {
    expect(
      reservasQueImpiden(
        [doc('v', futura('pendiente', { venceEn: hora(-1) }))],
        AHORA,
      ),
    ).toEqual([]);
  });

  it.each(['rechazada', 'rechazada_vencimiento', 'cancelada', 'completada'])(
    'una reserva %s no bloquea',
    (estado) => {
      expect(reservasQueImpiden([doc('x', futura(estado))], AHORA)).toEqual([]);
    },
  );

  it('una Confirmada cuya cita ya empezó no bloquea', () => {
    expect(
      reservasQueImpiden(
        [doc('p', { estado: 'confirmada', inicio: hora(-3) })],
        AHORA,
      ),
    ).toEqual([]);
  });

  it('ordena por inicio y por folio para que el mensaje sea estable', () => {
    const r = reservasQueImpiden(
      [
        doc('2', { ...futura('confirmada'), inicio: hora(72), folio: 'SRV-2' }),
        doc('1', { ...futura('confirmada'), inicio: hora(24), folio: 'SRV-1' }),
      ],
      AHORA,
    );
    expect(r.map((x) => x.id)).toEqual(['1', '2']);
  });
});

describe('anonimizarAviso (RN-46)', () => {
  it('anonimiza el recordatorio de cita del negocio (BE#112)', () => {
    expect(
      anonimizarAviso(
        'Ana Pérez tiene la cita SRV-1 de Corte el 25/11/2026 a las 10:00.',
        'Ana Pérez',
      ),
    ).toBe(
      `${CLIENTE_ELIMINADO} tiene la cita SRV-1 de Corte el 25/11/2026 a las 10:00.`,
    );
  });

  it('cambia el nombre del cliente al inicio del aviso al negocio', () => {
    expect(
      anonimizarAviso('Ana Pérez pidió Corte para el 25/11/2026.', 'Ana Pérez'),
    ).toBe('Cliente eliminado pidió Corte para el 25/11/2026.');
  });

  it('devuelve null si el aviso no empieza con el nombre (nada que cambiar)', () => {
    expect(anonimizarAviso('Ya pasó la cita de Ana', 'Ana')).toBeNull();
    expect(anonimizarAviso('Anabel pidió Corte', 'Ana Pérez')).toBeNull();
  });

  it('no cambia nada con un nombre vacío', () => {
    expect(anonimizarAviso('Un cliente pidió Corte', '')).toBeNull();
  });
});
