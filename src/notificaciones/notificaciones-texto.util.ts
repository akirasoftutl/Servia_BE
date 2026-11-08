/**
 * Textos de los avisos al cliente (MVP-28).
 *
 * Las fechas y horas se muestran en la zona horaria del negocio, con el
 * formato dd/mm/aaaa y HH:mm, no en UTC ni en la zona del servidor.
 */

import { partesFechaLocalConSegundos } from '../negocios/disponibilidad-tiempo.util.js';
import { normalizarZonaHoraria } from '../reservas/fechas-reserva.util.js';

export interface FechaHoraLocal {
  fecha: string;
  hora: string;
}

const dosDigitos = (valor: number): string => String(valor).padStart(2, '0');

/** Formatea un instante en la fecha y hora locales del negocio. */
export function formatearFechaHoraLocal(
  fecha: Date,
  zonaHoraria: string,
): FechaHoraLocal {
  const partes = partesFechaLocalConSegundos(
    fecha,
    normalizarZonaHoraria(zonaHoraria),
  );
  return {
    fecha: `${dosDigitos(partes.dia)}/${dosDigitos(partes.mes)}/${String(partes.anio).padStart(4, '0')}`,
    hora: `${dosDigitos(partes.hora)}:${dosDigitos(partes.minuto)}`,
  };
}

/** Formatea solo la hora local del negocio, con el formato HH:mm. */
export function formatearHoraLocal(
  fecha: Date,
  zonaHoraria: string,
): string {
  return formatearFechaHoraLocal(fecha, zonaHoraria).hora;
}

interface DatosCita {
  folio: string;
  servicio: string;
  inicio: Date;
  zonaHoraria: string;
}

/** Texto del aviso cuando el cliente registra una solicitud. */
export function cuerpoSolicitudRegistrada(
  datos: DatosCita & { venceEn: Date },
): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  const vence = formatearHoraLocal(datos.venceEn, datos.zonaHoraria);
  return `Tu solicitud ${datos.folio} de ${datos.servicio} para el ${cita.fecha} a las ${cita.hora} quedó registrada. El negocio tiene hasta las ${vence} para responder.`;
}

/** Texto del aviso cuando el negocio confirma la reserva. */
export function cuerpoReservaConfirmada(datos: DatosCita): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  return `Tu reserva ${datos.folio} de ${datos.servicio} para el ${cita.fecha} a las ${cita.hora} fue confirmada.`;
}

/** Texto del aviso cuando el negocio rechaza la solicitud. */
export function cuerpoReservaRechazada(datos: {
  folio: string;
  servicio: string;
  motivo: string;
}): string {
  return `Tu solicitud ${datos.folio} de ${datos.servicio} fue rechazada. Motivo: ${datos.motivo}`;
}

/** Texto del aviso cuando la solicitud vence sin respuesta del negocio. */
export function cuerpoReservaVencida(datos: {
  folio: string;
  servicio: string;
}): string {
  return `El negocio no respondió a tiempo tu solicitud ${datos.folio} de ${datos.servicio}. Puedes elegir otro horario.`;
}

/** Texto del aviso cuando el negocio cancela una reserva confirmada. */
export function cuerpoReservaCanceladaPorNegocio(
  datos: DatosCita & { motivo: string },
): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  return `Tu reserva ${datos.folio} de ${datos.servicio} para el ${cita.fecha} a las ${cita.hora} fue cancelada. Motivo: ${datos.motivo}`;
}
