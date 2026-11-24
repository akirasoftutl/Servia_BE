import { ServiceUnavailableException } from '@nestjs/common';
import {
  construirUrlFoto,
  rutaDesdeUrlFoto,
} from '../src/comun/supabase/supabase-url.util.js';

export const URL_SUPABASE = 'https://proyecto.supabase.co';
export const BUCKET = 'fotos-negocios';

/** Doble de SupabaseService: guarda los archivos en memoria. */
export class StorageFalso {
  readonly archivos = new Map<
    string,
    { contenido: Buffer; contentType: string }
  >();
  readonly eliminados: string[] = [];

  /** false simula Supabase sin variables de entorno (responde 503). */
  configurado = true;

  verificarConfigurado(): void {
    if (!this.configurado) {
      throw new ServiceUnavailableException(
        'Supabase Storage no está configurado en el servidor.',
      );
    }
  }

  async subir(
    ruta: string,
    contenido: Buffer,
    contentType: string,
  ): Promise<string> {
    await new Promise<void>((resolver) => setImmediate(resolver));
    this.archivos.set(ruta, {
      contenido: Buffer.from(contenido),
      contentType,
    });
    return construirUrlFoto(URL_SUPABASE, BUCKET, ruta);
  }

  async borrar(ruta: string | null): Promise<void> {
    if (!ruta) return;
    await new Promise<void>((resolver) => setImmediate(resolver));
    this.eliminados.push(ruta);
    this.archivos.delete(ruta);
  }

  rutaDesdeUrl(url: string): string | null {
    return rutaDesdeUrlFoto(url, BUCKET);
  }
}

export function jpegValido(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9,
  ]);
}

export function pngValido(): Buffer {
  const firma = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const iend = Buffer.alloc(12);
  iend.write('IEND', 4, 'ascii');
  return Buffer.concat([firma, iend]);
}

export function webpValido(): Buffer {
  const encabezado = Buffer.alloc(12);
  encabezado.write('RIFF', 0, 'ascii');
  encabezado.writeUInt32LE(4, 4);
  encabezado.write('WEBP', 8, 'ascii');
  return encabezado;
}
