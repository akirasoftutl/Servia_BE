/**
 * URL pública y estable de un archivo en un bucket público de Supabase Storage.
 * No es una URL firmada: no caduca.
 */
export function construirUrlFoto(
  urlSupabase: string,
  bucket: string,
  ruta: string,
): string {
  const base = urlSupabase.replace(/\/+$/, '');
  const rutaCodificada = ruta
    .split('/')
    .map((segmento) => encodeURIComponent(segmento))
    .join('/');
  return `${base}/storage/v1/object/public/${encodeURIComponent(
    bucket,
  )}/${rutaCodificada}`;
}

/**
 * Recupera la ruta interna del archivo a partir de su URL pública. Solo se usa
 * del lado del servidor para borrar en Storage.
 */
export function rutaDesdeUrlFoto(url: string, bucket?: string): string | null {
  try {
    const analizada = new URL(url);
    const marcadores = bucket
      ? [
          `/storage/v1/object/public/${bucket}/`,
          `/storage/v1/object/sign/${bucket}/`,
        ]
      : ['/storage/v1/object/public/', '/storage/v1/object/sign/'];

    for (const marcador of marcadores) {
      const indice = analizada.pathname.indexOf(marcador);
      if (indice >= 0) {
        const codificada = analizada.pathname.slice(indice + marcador.length);
        return codificada ? decodeURIComponent(codificada) : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}
