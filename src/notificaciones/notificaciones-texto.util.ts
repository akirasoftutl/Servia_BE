/**
 * Textos de los avisos de Servia (MVP-28 y MVP-29).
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

/** Texto del aviso al negocio cuando llega una solicitud nueva (MVP-29). */
export function cuerpoNuevaSolicitud(datos: {
  cliente: string;
  servicio: string;
  inicio: Date;
  venceEn: Date;
  zonaHoraria: string;
}): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  const vence = formatearHoraLocal(datos.venceEn, datos.zonaHoraria);
  return `${datos.cliente} pidió ${datos.servicio} para el ${cita.fecha} a las ${cita.hora}. Tienes hasta las ${vence} para responder.`;
}

/** Texto del aviso al negocio cuando el cliente cancela (MVP-29, MVP-21). */
export function cuerpoReservaCanceladaPorCliente(datos: DatosCita & {
  cliente: string;
}): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  return `${datos.cliente} canceló su reserva ${datos.folio} de ${datos.servicio} del ${cita.fecha} a las ${cita.hora}. El horario quedó libre.`;
}

/** Texto del aviso al negocio cuando el cliente reprograma (HU-N69). */
export function cuerpoReservaReprogramada(datos: {
  cliente: string;
  folio: string;
  servicio: string;
  inicioAnterior: Date;
  inicioNuevo: Date;
  zonaHoraria: string;
}): string {
  const anterior = formatearFechaHoraLocal(
    datos.inicioAnterior,
    datos.zonaHoraria,
  );
  const nuevo = formatearFechaHoraLocal(datos.inicioNuevo, datos.zonaHoraria);
  return `${datos.cliente} cambió su reserva ${datos.folio} de ${datos.servicio} del ${anterior.fecha} a las ${anterior.hora} al ${nuevo.fecha} a las ${nuevo.hora}. La solicitud espera tu respuesta.`;
}

/** Texto del recordatorio al cliente poco antes de su cita (HU-C79). */
export function cuerpoRecordatorioCita(datos: DatosCita): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  return `Recuerda tu cita ${datos.folio} de ${datos.servicio} el ${cita.fecha} a las ${cita.hora}.`;
}

/**
 * Texto del recordatorio al negocio poco antes de una cita (HU-N72). Empieza
 * con el nombre del cliente para que `anonimizarAviso` (BE#116) lo sustituya.
 */
export function cuerpoRecordatorioCitaNegocio(
  datos: DatosCita & { cliente: string },
): string {
  const cita = formatearFechaHoraLocal(datos.inicio, datos.zonaHoraria);
  return `${datos.cliente} tiene la cita ${datos.folio} de ${datos.servicio} el ${cita.fecha} a las ${cita.hora}.`;
}
