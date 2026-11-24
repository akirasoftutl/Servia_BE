/** Plataformas de Firebase Cloud Messaging aceptadas por la API. */
export const PLATAFORMAS = ['android', 'ios', 'web'] as const;

export type Plataforma = (typeof PLATAFORMAS)[number];

/**
 * Tipos de aviso del cliente (MVP-28) y del negocio (MVP-29).
 */
export const TIPOS_NOTIFICACION = [
  'SOLICITUD_REGISTRADA',
  'RESERVA_CONFIRMADA',
  'RESERVA_RECHAZADA',
  'RESERVA_VENCIDA',
  'RESERVA_CANCELADA_NEGOCIO',
  'NUEVA_SOLICITUD',
  'RESERVA_CANCELADA_CLIENTE',
  'RESERVA_REPROGRAMADA',
  'RECORDATORIO_CITA',
  'RECORDATORIO_CITA_NEGOCIO',
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number];

/** Icono que muestra el panel en los push web (MVP-29). */
export const ICONO_PUSH_WEB = '/pwa-192x192.png';

/**
 * Códigos de FCM que indican que un token ya no puede recibir avisos. El token
 * se conserva con `activo: false` para no volver a intentarlo.
 */
export const CODIGOS_TOKEN_INVALIDO = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);
