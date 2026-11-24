import { estadoEfectivo } from '../reservas/estado-efectivo.util.js';
import { fechaAUtc } from '../reservas/fechas-reserva.util.js';

/** Nombre con el que el negocio ve a un cliente que eliminó su cuenta (HU-C14, T18). */
export const CLIENTE_ELIMINADO = 'Cliente eliminado';

/** Máximo de reservas que el 409 detalla; el resto solo se cuenta. */
export const MAX_RESERVAS_EN_409 = 10;

/** Datos de contacto del cliente tal como se muestran al negocio. */
export interface ContactoCliente {
  nombre: string;
  telefono: string | null;
  correo: string | null;
}

/** Reserva que impide eliminar la cuenta (cuerpo del 409). */
export interface ReservaQueImpide {
  id: string;
  folio: string;
  estado: 'pendiente' | 'confirmada';
  inicio: string;
}

/**
 * Contacto del cliente para las vistas del negocio (RN-46). `datos` es el
 * contenido de `usuarios/{uid}`, o `undefined` si el documento ya no existe:
 * en ese caso, y mientras la baja está en curso (`eliminandoEn`), el negocio
 * ve «Cliente eliminado» sin teléfono ni correo.
 */
export function contactoDeCliente(
  datos: Record<string, unknown> | undefined,
): ContactoCliente {
  if (datos === undefined || datos.eliminandoEn != null) {
    return { nombre: CLIENTE_ELIMINADO, telefono: null, correo: null };
  }
  return {
    nombre: typeof datos.nombre === 'string' ? datos.nombre : '',
    telefono: typeof datos.telefono === 'string' ? datos.telefono : null,
    correo: typeof datos.correo === 'string' ? datos.correo : null,
  };
}

/**
 * De las reservas futuras del cliente, las que impiden eliminar la cuenta:
 * Pendiente (que ocupa el horario, RN-41) o Confirmada con la cita por venir.
 * Se evalúan con el estado efectivo: una Pendiente ya vencida cuenta como
 * Rechazada por vencimiento aunque la tarea programada no haya corrido
 * (RN-57 a RN-59). Orden estable: inicio y después folio.
 */
export function reservasQueImpiden(
  documentos: Array<{ id: string; data: () => unknown }>,
  ahora: Date,
): ReservaQueImpide[] {
  const impiden: ReservaQueImpide[] = [];
  for (const documento of documentos) {
    const datos = documento.data();
    const estado = estadoEfectivo(datos, ahora);
    const inicio = fechaAUtc((datos as Record<string, unknown>)?.inicio);
    if (
      (estado !== 'pendiente' && estado !== 'confirmada') ||
      inicio === null ||
      inicio.getTime() <= ahora.getTime()
    ) {
      continue;
    }
    const folio = (datos as Record<string, unknown>).folio;
    impiden.push({
      id: documento.id,
      folio: typeof folio === 'string' ? folio : '',
      estado,
      inicio: inicio.toISOString(),
    });
  }
  return impiden.sort(
    (a, b) =>
      a.inicio.localeCompare(b.inicio) || a.folio.localeCompare(b.folio),
  );
}

/**
 * Los avisos al negocio (NUEVA_SOLICITUD, RESERVA_CANCELADA_CLIENTE,
 * RESERVA_REPROGRAMADA, RECORDATORIO_CITA_NEGOCIO) empiezan con el nombre del cliente. Devuelve el texto
 * con «Cliente eliminado» en su lugar, o `null` si no empieza con ese nombre
 * (no hay nada que cambiar). No sustituye el nombre en medio del texto para
 * no alterar palabras que solo se le parecen.
 */
export function anonimizarAviso(cuerpo: string, nombre: string): string | null {
  const limpio = nombre.trim();
  if (limpio.length === 0 || !cuerpo.startsWith(limpio)) return null;
  const resto = cuerpo.slice(limpio.length);
  if (resto.length > 0 && !resto.startsWith(' ')) return null;
  return `${CLIENTE_ELIMINADO}${resto}`;
}
