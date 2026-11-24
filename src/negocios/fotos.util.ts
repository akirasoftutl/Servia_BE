import { FotoDto, FotosNegocioDto } from './dto/fotos.dto.js';

export const MAX_FOTOS_GALERIA = 5;

/**
 * Normaliza el campo `fotos` del documento del negocio. Siempre devuelve la
 * forma pública `{ portada, galeria }` y descarta entradas malformadas para no
 * exponer rutas internas ni datos de otros negocios.
 */
export function normalizarFotos(valor: unknown): FotosNegocioDto {
  const datos =
    valor && typeof valor === 'object'
      ? (valor as { portada?: unknown; galeria?: unknown })
      : {};

  return {
    portada: normalizarFoto(datos.portada),
    galeria: Array.isArray(datos.galeria)
      ? datos.galeria
          .map((foto) => normalizarFoto(foto))
          .filter((foto): foto is FotoDto => foto !== null)
      : [],
  };
}

/**
 * Normaliza una foto guardada como `{ id, url }`. Devuelve null si falta o está
 * malformada. La usan el negocio (`fotos`) y el cliente (`usuarios/{uid}.foto`).
 */
export function normalizarFoto(valor: unknown): FotoDto | null {
  if (!valor || typeof valor !== 'object') return null;
  const { id, url } = valor as { id?: unknown; url?: unknown };
  if (
    typeof id !== 'string' ||
    id.trim().length === 0 ||
    typeof url !== 'string' ||
    url.trim().length === 0
  ) {
    return null;
  }
  return { id, url };
}
