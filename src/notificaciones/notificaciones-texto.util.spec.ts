import { describe, expect, it } from 'vitest';
import {
  cuerpoNuevaSolicitud,
  cuerpoRecordatorioCita,
  cuerpoRecordatorioCitaNegocio,
  cuerpoReservaCanceladaPorCliente,
  cuerpoReservaCanceladaPorNegocio,
  cuerpoReservaConfirmada,
  cuerpoReservaRechazada,
  cuerpoReservaVencida,
  cuerpoSolicitudRegistrada,
  formatearFechaHoraLocal,
  formatearHoraLocal,
} from './notificaciones-texto.util.js';

const ZONA = 'America/Mexico_City';
// Martes 10 de noviembre de 2026, 10:00 en Ciudad de México (UTC-6).
const INICIO = new Date('2026-11-10T16:00:00.000Z');

describe('notificaciones-texto.util (MVP-28)', () => {
  it('formatea la fecha y la hora en la zona horaria del negocio', () => {
    expect(formatearFechaHoraLocal(INICIO, ZONA)).toEqual({
      fecha: '10/11/2026',
      hora: '10:00',
    });
  });

  it('no usa UTC: un instante de madrugada UTC cae el día anterior local', () => {
    expect(
      formatearFechaHoraLocal(new Date('2026-11-10T02:30:00.000Z'), ZONA),
    ).toEqual({ fecha: '09/11/2026', hora: '20:30' });
  });

  it('usa la zona predeterminada si la zona no es válida', () => {
    expect(formatearFechaHoraLocal(INICIO, 'No/Existe')).toEqual({
      fecha: '10/11/2026',
      hora: '10:00',
    });
  });

  it('formatea solo la hora', () => {
    expect(formatearHoraLocal(new Date('2026-11-09T17:00:00.000Z'), ZONA)).toBe(
      '11:00',
    );
  });

  it('compone el aviso de solicitud registrada', () => {
    expect(
      cuerpoSolicitudRegistrada({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
        inicio: INICIO,
        venceEn: new Date('2026-11-09T17:00:00.000Z'),
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Tu solicitud SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 quedó registrada. El negocio tiene hasta las 11:00 para responder.',
    );
  });

  it('compone el aviso de reserva confirmada', () => {
    expect(
      cuerpoReservaConfirmada({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
        inicio: INICIO,
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Tu reserva SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 fue confirmada.',
    );
  });

  it('compone el aviso de reserva rechazada con el motivo', () => {
    expect(
      cuerpoReservaRechazada({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
        motivo: 'No hay disponibilidad',
      }),
    ).toBe(
      'Tu solicitud SRV-7KQ2MX de Corte fue rechazada. Motivo: No hay disponibilidad',
    );
  });

  it('compone el aviso de solicitud vencida', () => {
    expect(
      cuerpoReservaVencida({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
      }),
    ).toBe(
      'El negocio no respondió a tiempo tu solicitud SRV-7KQ2MX de Corte. Puedes elegir otro horario.',
    );
  });

  it('compone el aviso de reserva cancelada por el negocio con el motivo', () => {
    expect(
      cuerpoReservaCanceladaPorNegocio({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
        inicio: INICIO,
        motivo: 'Emergencia',
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Tu reserva SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 fue cancelada. Motivo: Emergencia',
    );
  });

  it('compone el aviso de solicitud nueva para el negocio', () => {
    expect(
      cuerpoNuevaSolicitud({
        cliente: 'Juan Pérez',
        servicio: 'Corte',
        inicio: INICIO,
        venceEn: new Date('2026-11-09T17:00:00.000Z'),
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Juan Pérez pidió Corte para el 10/11/2026 a las 10:00. Tienes hasta las 11:00 para responder.',
    );
  });

  it('compone el aviso de reserva cancelada por el cliente', () => {
    expect(
      cuerpoReservaCanceladaPorCliente({
        cliente: 'Juan Pérez',
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte',
        inicio: INICIO,
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Juan Pérez canceló su reserva SRV-7KQ2MX de Corte del 10/11/2026 a las 10:00. El horario quedó libre.',
    );
  });

  it('compone el recordatorio al cliente (HU-C79)', () => {
    expect(
      cuerpoRecordatorioCita({
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte de cabello',
        inicio: new Date('2026-11-25T16:00:00.000Z'),
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Recuerda tu cita SRV-7KQ2MX de Corte de cabello el 25/11/2026 a las 10:00.',
    );
  });

  it('compone el recordatorio al negocio con el nombre del cliente (HU-N72)', () => {
    expect(
      cuerpoRecordatorioCitaNegocio({
        cliente: 'Juan Pérez',
        folio: 'SRV-7KQ2MX',
        servicio: 'Corte de cabello',
        inicio: new Date('2026-11-25T16:00:00.000Z'),
        zonaHoraria: ZONA,
      }),
    ).toBe(
      'Recuerda la cita SRV-7KQ2MX de Juan Pérez: Corte de cabello el 25/11/2026 a las 10:00.',
    );
  });
});
