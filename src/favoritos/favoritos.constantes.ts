/**
 * Tope técnico de negocios favoritos por cliente (Servia_BE#111, HU-C81 a C83, T17).
 * PROPUESTA DE LA ISSUE, POR CONFIRMAR CON EL PO: es el único lugar donde vive
 * el número. Acota la lectura de `GET /favoritos/negocios`. Cambiarlo aquí
 * cambia el límite, el mensaje y la documentación de Swagger.
 */
export const MAX_FAVORITOS_NEGOCIOS = 100;

export const MENSAJE_FAVORITOS_LLENOS = `Llegaste al máximo de ${MAX_FAVORITOS_NEGOCIOS} favoritos. Quita alguno para agregar otro.`;

// Mismo mensaje que obtenerNegocioPublico (src/negocios/negocios.service.ts).
export const MENSAJE_NEGOCIO_NO_DISPONIBLE =
  'Negocio no encontrado o no está disponible.';

/**
 * Tope técnico de servicios favoritos por cliente (Servia_BE#122, HU-C84, T18),
 * aparte del de negocios.
 * PROPUESTA DE LA ISSUE, POR CONFIRMAR CON EL PO: es el único lugar donde vive
 * el número. Acota la lectura de `GET /favoritos/servicios`. Cambiarlo aquí
 * cambia el límite, el mensaje y la documentación de Swagger.
 */
export const MAX_FAVORITOS_SERVICIOS = 100;

export const MENSAJE_FAVORITOS_SERVICIOS_LLENOS = `Llegaste al máximo de ${MAX_FAVORITOS_SERVICIOS} servicios favoritos. Quita alguno para agregar otro.`;

// Mismo mensaje que obtenerDetalleServicioPublico (src/negocios/negocios.service.ts).
export const MENSAJE_SERVICIO_NO_DISPONIBLE =
  'Servicio no encontrado o no está disponible.';
