import { esRutaDentroDeCarpeta } from '../comun/imagenes/ruta-segura.util.js';
import type { FotoDto } from './dto/fotos.dto.js';
import { normalizarFoto } from './fotos.util.js';

/**
 * Tope de imágenes por servicio (HU-N27, T18). Propuesta de la issue
 * Servia_BE#114, POR CONFIRMAR CON EL PO. Si cambia, se cambia solo aquí: el
 * mensaje 409, el tope de la transacción y Swagger lo toman de esta constante.
 * El tamaño (5 MB) y los tipos (JPEG, PNG, WebP) son los únicos de toda foto de
 * la API: `fotos-imagen.util.ts`.
 */
export const MAX_IMAGENES_SERVICIO = 3;

export const MENSAJE_TOPE_IMAGENES_SERVICIO = `El servicio ya tiene ${MAX_IMAGENES_SERVICIO} imágenes. Elimina una antes de subir otra.`;
export const MENSAJE_SERVICIO_NO_EXISTE =
  'El servicio no existe en este negocio.';
export const MENSAJE_IMAGEN_NO_EXISTE = 'La imagen no existe en este servicio.';

/**
 * Carpeta del bucket de las imágenes de un servicio:
 * `negocios/{uid}/servicios/{servicioId}/`. Cuelga de la carpeta del negocio
 * pero nunca coincide con la de sus fotos (`negocios/{uid}/{fotoId}.{ext}`).
 */
export function carpetaImagenesServicio(
  uid: string,
  servicioId: string,
): string {
  return `negocios/${uid}/servicios/${servicioId}/`;
}

/**
 * Normaliza el campo `imagenes` del documento del servicio: `[{ id, url }]`.
 * Un servicio anterior a esta función no tiene el campo y se lee como `[]`
 * (sin migración). Descarta entradas malformadas y cualquier campo extra, para
 * no exponer rutas internas.
 */
export function normalizarImagenesServicio(valor: unknown): FotoDto[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .map((imagen) => normalizarFoto(imagen))
    .filter((imagen): imagen is FotoDto => imagen !== null);
}

/**
 * Rutas de Storage de las imágenes de un servicio, solo las que están en su
 * propia carpeta: una URL guardada que apunte a otro negocio o servicio se
 * ignora, así que nunca se borra el archivo de otro.
 */
export function rutasDeImagenesServicio(
  imagenes: FotoDto[],
  uid: string,
  servicioId: string,
  rutaDesdeUrl: (url: string) => string | null,
): string[] {
  const carpeta = carpetaImagenesServicio(uid, servicioId);
  return imagenes
    .map((imagen) => rutaDesdeUrl(imagen.url))
    .filter(
      (ruta): ruta is string =>
        ruta !== null && esRutaDentroDeCarpeta(ruta, carpeta),
    );
}
