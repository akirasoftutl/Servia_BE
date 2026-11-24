import { posix } from 'node:path';

/**
 * Indica si `ruta` (la de un archivo en Supabase Storage) queda dentro de
 * `carpeta` (con barra final, p. ej. `clientes/{uid}/`). Sirve para no borrar
 * nunca el archivo de otra cuenta aunque el documento apunte a otra URL.
 *
 * La ruta ya viene decodificada de la URL, así que `..%2f` llega como `../`.
 * Se rechaza cualquier truco de recorrido (segmentos `.`/`..`, `//`, `\\`,
 * caracteres de control o `%2e`/`%2f`/`%5c` sobrevivientes de una doble
 * codificación) y se exige que la ruta ya esté normalizada.
 */
export function esRutaDentroDeCarpeta(ruta: string, carpeta: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]|\/\/|%(2e|2f|5c)/i.test(ruta)) return false;
  if (ruta.split('/').some((s) => s === '.' || s === '..')) return false;
  if (posix.normalize(ruta) !== ruta) return false;
  return ruta.startsWith(carpeta);
}
