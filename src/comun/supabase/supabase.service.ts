import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Configuracion } from '../../configuracion.js';
import { construirUrlFoto, rutaDesdeUrlFoto } from './supabase-url.util.js';

// Único punto de acceso a Supabase Storage. La API usa la service role key:
// las apps cliente nunca suben ni borran archivos directamente.
@Injectable()
export class SupabaseService {
  private readonly logger = new Logger(SupabaseService.name);
  private readonly cliente?: SupabaseClient;
  private readonly urlBase?: string;
  private readonly bucket?: string;

  constructor(config: ConfigService) {
    const { url, serviceRoleKey, storageBucket } =
      config.get<Configuracion['supabase']>('supabase') ?? {};
    this.urlBase = url;
    this.bucket = storageBucket;
    if (url && serviceRoleKey) {
      this.cliente = createClient(url, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    } else {
      this.logger.warn(
        'Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY (ver .env.example): la API arranca, pero las rutas de fotos responderán 503.',
      );
    }
  }

  /**
   * Comprueba que Supabase Storage esté configurado. Se llama antes de validar
   * o modificar nada para que una configuración faltante responda 503 sin
   * dejar cambios a medias.
   */
  verificarConfigurado(): void {
    this.storage();
  }

  /**
   * Sube un archivo al bucket público y devuelve su URL pública y estable.
   * Lanza 503 si Supabase Storage no está configurado.
   */
  async subir(
    ruta: string,
    contenido: Buffer,
    contentType: string,
  ): Promise<string> {
    const { cliente, bucket } = this.storage();
    const { error } = await cliente.storage
      .from(bucket)
      .upload(ruta, contenido, {
        contentType,
        upsert: false,
        cacheControl: '31536000',
      });

    if (error) {
      this.logger.error(
        `No se pudo subir la foto ${ruta} a Supabase Storage: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'No se pudo guardar la foto en Supabase Storage.',
      );
    }

    return this.urlPublica(ruta);
  }

  /**
   * Borra un archivo del bucket. Si falla, solo se registra: la foto ya se quitó
   * del documento y no vale la pena romper la respuesta al cliente.
   */
  async borrar(ruta: string | null): Promise<void> {
    if (!ruta) return;
    const { cliente, bucket } = this.storage();
    const { error } = await cliente.storage.from(bucket).remove([ruta]);
    if (error) {
      this.logger.warn(
        `No se pudo borrar la foto ${ruta} de Supabase Storage: ${error.message}`,
      );
    }
  }

  /** URL pública y estable de un archivo del bucket (no caduca). */
  urlPublica(ruta: string): string {
    const { bucket } = this.storage();
    return construirUrlFoto(this.urlBaseRequerida(), bucket, ruta);
  }

  /** Recupera la ruta interna a partir de la URL pública guardada. */
  rutaDesdeUrl(url: string): string | null {
    return rutaDesdeUrlFoto(url, this.bucket);
  }

  private storage(): { cliente: SupabaseClient; bucket: string } {
    if (!this.cliente || !this.bucket) {
      throw new ServiceUnavailableException(
        'Supabase Storage no está configurado en el servidor.',
      );
    }
    return { cliente: this.cliente, bucket: this.bucket };
  }

  private urlBaseRequerida(): string {
    if (!this.urlBase) {
      throw new ServiceUnavailableException(
        'Supabase Storage no está configurado en el servidor.',
      );
    }
    return this.urlBase;
  }
}
