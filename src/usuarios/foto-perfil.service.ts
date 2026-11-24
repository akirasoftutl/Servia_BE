import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { FieldValue } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  extensionImagen,
  mimeImagen,
  validarFoto,
  type ArchivoSubido,
} from '../comun/imagenes/fotos-imagen.util.js';
import { SupabaseService } from '../comun/supabase/supabase.service.js';
import type { FotoDto } from '../negocios/dto/fotos.dto.js';
import { normalizarFoto } from '../negocios/fotos.util.js';
import { validarPerfilCliente } from './perfil-cliente.util.js';

/** Carpeta del bucket para las fotos de perfil: `clientes/{uid}/{fotoId}.{ext}`. */
export const CARPETA_FOTOS_CLIENTE = 'clientes';

/**
 * Foto de perfil del cliente (HU-C11, T18). Una sola foto por cliente en
 * `usuarios/{uid}.foto` (`{ id, url }`); el archivo vive en Supabase Storage,
 * igual que las fotos del negocio (T13). Solo la API escribe en ambos (T3).
 *
 * Los límites (una foto, JPEG/PNG/WebP, 5 MB) son los de T13 y están por
 * confirmar con el PO (ver `fotos-imagen.util.ts`). El uid siempre llega del
 * token (RN-04): este servicio nunca lo toma de la URL ni del cuerpo.
 */
@Injectable()
export class FotoPerfilService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly supabase: SupabaseService,
  ) {}

  /**
   * POST /usuarios/yo/foto. Mismo orden que `NegociosService.subirFoto`: valida,
   * sube, guarda en Firestore y borra la anterior. Si Firestore falla, borra la
   * recién subida para no dejar archivos huérfanos.
   */
  async subir(uid: string, archivo?: ArchivoSubido): Promise<FotoDto> {
    // Sin Supabase configurado responde 503 antes de validar o escribir nada.
    this.supabase.verificarConfigurado();
    const { tipo, contenido } = validarFoto(archivo);

    const id = randomUUID();
    const ruta = `${CARPETA_FOTOS_CLIENTE}/${uid}/${id}.${extensionImagen(tipo)}`;
    const url = await this.supabase.subir(ruta, contenido, mimeImagen(tipo));

    let fotoAnterior: unknown;
    try {
      await this.transaccion(uid, (datos) => {
        fotoAnterior = datos.foto;
        return { foto: { id, url } };
      });
    } catch (error) {
      await this.supabase.borrar(ruta);
      throw error;
    }

    await this.borrarArchivo(uid, fotoAnterior);
    return { id, url };
  }

  /**
   * DELETE /usuarios/yo/foto. Idempotente: sin foto no cambia nada y termina
   * bien. Quita el campo `foto` y después borra el archivo.
   */
  async eliminar(uid: string): Promise<void> {
    this.supabase.verificarConfigurado();

    let fotoAnterior: unknown;
    await this.transaccion(uid, (datos) => {
      fotoAnterior = datos.foto;
      return datos.foto !== undefined ? { foto: FieldValue.delete() } : null;
    });

    await this.borrarArchivo(uid, fotoAnterior);
  }

  /**
   * Borra de Supabase el archivo de una foto de perfil. NO toca Firestore.
   *
   * Contrato para quien elimine la cuenta del cliente (BE#116):
   * - `foto` es el valor del campo `usuarios/{uid}.foto` leído ANTES de borrar
   *   el documento (`{ id, url }`); cualquier otro valor se ignora.
   * - Solo borra rutas dentro de `clientes/{uid}/`; una URL de otro cliente o de
   *   otra carpeta se ignora, así que nunca se borra el archivo de otra cuenta.
   * - Si Storage falla al borrar solo se registra, no lanza (el documento ya no
   *   apunta al archivo). Lanza 503 únicamente si Supabase no está configurado:
   *   llamar a `SupabaseService.verificarConfigurado()` antes de borrar la cuenta
   *   evita dejarla borrada con el archivo vivo.
   */
  async borrarArchivo(uid: string, foto: unknown): Promise<void> {
    const url = normalizarFoto(foto)?.url;
    if (!url) return;
    const ruta = this.supabase.rutaDesdeUrl(url);
    if (!ruta || !esRutaDeCliente(ruta, uid)) return;
    await this.supabase.borrar(ruta);
  }

  // Lee usuarios/{uid} (cliente activo) y aplica los cambios en una transacción,
  // para que dos subidas simultáneas no dejen archivos sin referencia.
  private async transaccion(
    uid: string,
    aplicar: (datos: Record<string, unknown>) => Record<string, unknown> | null,
  ): Promise<void> {
    const db = this.firebase.firestore();
    const ref = db.collection('usuarios').doc(uid);

    await db.runTransaction(async (transaccion) => {
      const documento = await transaccion.get(ref);
      const datos = validarPerfilCliente(
        documento.exists ? documento.data() : undefined,
      );
      const cambios = aplicar(datos);
      if (cambios) {
        transaccion.update(ref, {
          ...cambios,
          actualizadoEn: FieldValue.serverTimestamp(),
        });
      }
    });
  }
}

/**
 * La ruta ya viene decodificada de la URL, así que `..%2f` llega como `../`.
 * Se rechaza cualquier truco de recorrido (segmentos `.`/`..`, `//`, `\\`,
 * caracteres de control o `%2e`/`%2f`/`%5c` sobrevivientes de una doble
 * codificación) y se exige que la ruta ya esté normalizada y dentro de
 * `clientes/{uid}/`.
 */
function esRutaDeCliente(ruta: string, uid: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]|\/\/|%(2e|2f|5c)/i.test(ruta)) return false;
  if (ruta.split('/').some((s) => s === '.' || s === '..')) return false;
  if (posix.normalize(ruta) !== ruta) return false;
  return ruta.startsWith(`${CARPETA_FOTOS_CLIENTE}/${uid}/`);
}
