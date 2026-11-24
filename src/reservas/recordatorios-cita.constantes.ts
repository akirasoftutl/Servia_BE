/**
 * Cuántos minutos antes de `inicio` se recuerda una cita Confirmada (HU-C79,
 * HU-N72, Servia_BE#112). Único lugar donde vive el valor.
 *
 * Valor propuesto por la issue y confirmado por el PO («lo recomendado»), a
 * falta de revisión de Codex. Si cambia, solo se edita esta constante.
 */
export const ANTICIPACION_RECORDATORIO_MIN = 120;

/** Tamaño de cada lote de la consulta de citas por recordar (paginación). */
export const TAMANO_LOTE_RECORDATORIOS = 100;
