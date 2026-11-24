// Negocios destacados (HU-C26, BE#118). Propuesta vigente de T18, pendiente de
// decisión del PO: no están confirmados. Si el PO los cambia, se cambian solo
// aquí y en docs/modelo-de-datos.md.

/** Días hacia atrás, desde la hora del servidor, en que cuenta una reserva Completada (por `completadaEn`). */
export const VENTANA_DESTACADOS_DIAS = 30;

/** Máximo de negocios que devuelve `GET /negocios/destacados`. */
export const MAX_DESTACADOS = 10;

/** Negocios que se leen por cada `getAll`. */
export const LOTE_LECTURA_NEGOCIOS = 100;
