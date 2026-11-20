/** Plataformas de Firebase Cloud Messaging aceptadas por la API. */
export const PLATAFORMAS = ['android', 'ios', 'web'] as const;

export type Plataforma = (typeof PLATAFORMAS)[number];

/**
 * Tipos de aviso que esta historia crea para el cliente (MVP-28).
 * MVP-29 reutiliza el módulo para agregar los avisos del negocio.
 */
export const TIPOS_NOTIFICACION = [
  'SOLICITUD_REGISTRADA',
  'RESERVA_CONFIRMADA',
  'RESERVA_RECHAZADA',
  'RESERVA_VENCIDA',
  'RESERVA_CANCELADA_NEGOCIO',
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number];

/**
 * Códigos de FCM que indican que un token ya no puede recibir avisos. El token
 * se conserva con `activo: false` para no volver a intentarlo.
 */
export const CODIGOS_TOKEN_INVALIDO = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);
