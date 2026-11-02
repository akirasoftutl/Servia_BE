import { randomInt } from 'node:crypto';

/**
 * Caracteres del folio: letras mayúsculas y dígitos sin `0`, `O`, `1` ni `I`
 * para que el cliente no los confunda al dictarlo (arquitectura: folio).
 */
export const ALFABETO_FOLIO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const LONGITUD_FOLIO = 6;

export const FORMATO_FOLIO = /^SRV-[A-HJ-NP-Z2-9]{6}$/;

/**
 * Genera un folio candidato `SRV-XXXXXX`. La unicidad se comprueba en la
 * transacción que crea la reserva.
 */
export function generarFolio(
  aleatorio: (maximo: number) => number = randomInt,
): string {
  let codigo = '';
  for (let i = 0; i < LONGITUD_FOLIO; i++) {
    codigo += ALFABETO_FOLIO[aleatorio(ALFABETO_FOLIO.length)];
  }
  return `SRV-${codigo}`;
}
