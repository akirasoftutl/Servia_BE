import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

/**
 * Tope único de tamaño de toda foto que sube la API: 5 MB, JPEG, PNG o WebP.
 * Para las fotos del negocio es la decisión T13; para la foto de perfil del
 * cliente (HU-C11, T18) es la propuesta de la issue Servia_BE#115, por confirmar
 * con el PO. Si el PO cambia el tope, se cambia aquí y rige para ambas.
 */
export const MAX_FOTO_MB = 5;
export const MAX_FOTO_BYTES = MAX_FOTO_MB * 1024 * 1024;
export const MENSAJE_FOTO_GRANDE = `La foto supera el tamaño máximo de ${MAX_FOTO_MB} MB.`;
export const MENSAJE_IMAGEN_INVALIDA =
  'El archivo debe ser una imagen JPEG, PNG o WebP válida.';

export type TipoImagen = 'jpeg' | 'png' | 'webp';

export interface ArchivoSubido {
  buffer?: Buffer;
  size?: number;
  mimetype?: string;
  originalname?: string;
}

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Detecta el tipo real de la imagen por sus primeros bytes. No usa la
 * extensión ni el Content-Type que manda el cliente.
 */
export function detectarTipoImagen(contenido: Buffer): TipoImagen | null {
  if (
    contenido.length >= 3 &&
    contenido[0] === 0xff &&
    contenido[1] === 0xd8 &&
    contenido[2] === 0xff
  ) {
    return 'jpeg';
  }
  if (
    contenido.length >= FIRMA_PNG.length &&
    contenido.subarray(0, FIRMA_PNG.length).equals(FIRMA_PNG)
  ) {
    return 'png';
  }
  if (
    contenido.length >= 12 &&
    contenido.toString('ascii', 0, 4) === 'RIFF' &&
    contenido.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function extensionImagen(tipo: TipoImagen): string {
  return tipo === 'jpeg' ? 'jpg' : tipo;
}

export function mimeImagen(tipo: TipoImagen): string {
  return tipo === 'jpeg' ? 'image/jpeg' : `image/${tipo}`;
}

/**
 * Valida el archivo recibido y devuelve su tipo y contenido sin metadatos EXIF.
 * Lanza 400 si falta el archivo o no es una imagen soportada y 413 si supera
 * el tamaño máximo.
 */
export function validarFoto(archivo?: ArchivoSubido): {
  tipo: TipoImagen;
  contenido: Buffer;
} {
  if (!archivo?.buffer || archivo.buffer.length === 0) {
    throw new BadRequestException(
      'Falta el archivo de la foto (campo "archivo").',
    );
  }

  if (
    archivo.buffer.length > MAX_FOTO_BYTES ||
    (archivo.size ?? 0) > MAX_FOTO_BYTES
  ) {
    throw new PayloadTooLargeException(MENSAJE_FOTO_GRANDE);
  }

  const tipo = detectarTipoImagen(archivo.buffer);
  if (!tipo) {
    throw new BadRequestException(MENSAJE_IMAGEN_INVALIDA);
  }

  return { tipo, contenido: quitarExif(archivo.buffer, tipo) };
}

/**
 * Quita los metadatos EXIF (que pueden incluir GPS) sin recomprimir la imagen.
 * JPEG: elimina los segmentos APP1 (Exif/XMP).
 * PNG: elimina el chunk eXIf.
 * WebP: elimina el chunk EXIF y ajusta el tamaño del contenedor RIFF.
 */
export function quitarExif(contenido: Buffer, tipo: TipoImagen): Buffer {
  if (tipo === 'jpeg') return quitarExifJpeg(contenido);
  if (tipo === 'png') return quitarExifPng(contenido);
  return quitarExifWebp(contenido);
}

function quitarExifJpeg(contenido: Buffer): Buffer {
  if (contenido.length < 4) return contenido;

  const partes: Buffer[] = [contenido.subarray(0, 2)];
  let posicion = 2;

  while (posicion + 1 < contenido.length) {
    if (contenido[posicion] !== 0xff) break;

    const inicioMarcador = posicion;
    let marcador = contenido[posicion + 1];

    // Algunos codificadores rellenan con varios 0xFF antes del marcador.
    while (marcador === 0xff && posicion + 2 < contenido.length) {
      posicion++;
      marcador = contenido[posicion + 1];
    }

    if (marcador === 0xda || marcador === 0xd9) {
      // Inicio del escaneo o fin de imagen: se copia el resto tal cual.
      partes.push(contenido.subarray(inicioMarcador));
      return Buffer.concat(partes);
    }

    if ((marcador >= 0xd0 && marcador <= 0xd7) || marcador === 0x01) {
      partes.push(contenido.subarray(inicioMarcador, posicion + 2));
      posicion += 2;
      continue;
    }

    if (posicion + 4 > contenido.length) break;
    const longitud = contenido.readUInt16BE(posicion + 2);
    const fin = posicion + 2 + longitud;
    if (longitud < 2 || fin > contenido.length) return contenido;

    // APP1 contiene EXIF (GPS incluido) y XMP.
    if (marcador !== 0xe1) {
      partes.push(contenido.subarray(inicioMarcador, fin));
    }
    posicion = fin;
  }

  if (posicion < contenido.length) {
    partes.push(contenido.subarray(posicion));
  }
  return Buffer.concat(partes);
}

function quitarExifPng(contenido: Buffer): Buffer {
  if (contenido.length < 8) return contenido;

  const partes: Buffer[] = [contenido.subarray(0, 8)];
  let posicion = 8;

  while (posicion + 12 <= contenido.length) {
    const longitud = contenido.readUInt32BE(posicion);
    const tipo = contenido.toString('ascii', posicion + 4, posicion + 8);
    const fin = posicion + 12 + longitud;
    if (fin > contenido.length) return contenido;

    if (tipo !== 'eXIf') {
      partes.push(contenido.subarray(posicion, fin));
    }
    posicion = fin;

    if (tipo === 'IEND') break;
  }

  if (posicion < contenido.length) {
    partes.push(contenido.subarray(posicion));
  }
  return Buffer.concat(partes);
}

function quitarExifWebp(contenido: Buffer): Buffer {
  if (contenido.length < 12) return contenido;

  const partes: Buffer[] = [];
  let posicion = 12;
  let eliminoExif = false;
  let indiceVp8x = -1;

  while (posicion + 8 <= contenido.length) {
    const tipo = contenido.toString('ascii', posicion, posicion + 4);
    const longitud = contenido.readUInt32LE(posicion + 4);
    const total = 8 + longitud + (longitud % 2);
    if (posicion + total > contenido.length) return contenido;

    if (tipo === 'EXIF') {
      eliminoExif = true;
    } else {
      if (tipo === 'VP8X' && longitud >= 1) {
        indiceVp8x = partes.length;
      }
      partes.push(contenido.subarray(posicion, posicion + total));
    }
    posicion += total;
  }

  if (posicion < contenido.length) {
    partes.push(contenido.subarray(posicion));
  }

  if (eliminoExif && indiceVp8x >= 0) {
    const vp8x = Buffer.from(partes[indiceVp8x]);
    vp8x[8] &= ~0x08;
    partes[indiceVp8x] = vp8x;
  }

  const cuerpo = Buffer.concat(partes);
  const salida = Buffer.alloc(12 + cuerpo.length);
  contenido.copy(salida, 0, 0, 12);
  cuerpo.copy(salida, 12);
  // El campo de tamaño RIFF es el total del archivo menos los 8 bytes de RIFF+size.
  salida.writeUInt32LE(4 + cuerpo.length, 4);
  return salida;
}
