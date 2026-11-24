import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  extensionImagen,
  mimeImagen,
  validarFoto,
  type ArchivoSubido,
} from '../comun/imagenes/fotos-imagen.util.js';
import { SupabaseService } from '../comun/supabase/supabase.service.js';
import type { FotoDto } from './dto/fotos.dto.js';
import {
  carpetaImagenesServicio,
  MAX_IMAGENES_SERVICIO,
  MENSAJE_IMAGEN_NO_EXISTE,
  MENSAJE_SERVICIO_NO_EXISTE,
  MENSAJE_TOPE_IMAGENES_SERVICIO,
  normalizarImagenesServicio,
  rutasDeImagenesServicio,
} from './imagenes-servicio.util.js';

/**
 * Imágenes de cada servicio del negocio (HU-N27, HU-C32, T18). Se guardan como
 * `[{ id, url }]` en `negocios/{uid}/servicios/{servicioId}.imagenes` y el
 * archivo vive en Supabase Storage, igual que las fotos del negocio (T13). Solo
 * la API escribe en ambos (T3).
 *
 * El uid siempre sale del token y el documento se busca bajo `negocios/{uid}`:
 * un servicio o una imagen de otro negocio no existe para este (404, RN-15).
 */
@Injectable()
export class ImagenesServicioService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly supabase: SupabaseService,
  ) {}

  /**
   * POST /negocios/mio/servicios/{servicioId}/imagenes. Orden: Supabase
   * configurado (503) → archivo válido (400/413) → servicio y tope (404/409) →
   * subir → anotar en una transacción que vuelve a comprobar el tope. La
   * comprobación previa evita subir un archivo que se sabe rechazado; la de la
   * transacción cierra la carrera entre subidas simultáneas.
   */
  async subir(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
    archivo?: ArchivoSubido,
  ): Promise<FotoDto> {
    const uid = this.uidNegocio(usuario);
    this.supabase.verificarConfigurado();
    const { tipo, contenido } = validarFoto(archivo);

    await this.transaccion(uid, servicioId, verificarCupo);

    const id = randomUUID();
    const ruta = `${carpetaImagenesServicio(uid, servicioId)}${id}.${extensionImagen(tipo)}`;
    const url = await this.supabase.subir(ruta, contenido, mimeImagen(tipo));

    try {
      await this.transaccion(uid, servicioId, (imagenes) => {
        verificarCupo(imagenes);
        imagenes.push({ id, url });
      });
    } catch (error) {
      // Tope alcanzado, servicio eliminado o Firestore caído: sin huérfanos.
      await this.supabase.borrar(ruta);
      throw error;
    }

    return { id, url };
  }

  /**
   * DELETE /negocios/mio/servicios/{servicioId}/imagenes/{imagenId}. Quita la
   * imagen del documento y después borra el archivo de Supabase.
   */
  async eliminar(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
    imagenId: string,
  ): Promise<void> {
    const uid = this.uidNegocio(usuario);
    this.supabase.verificarConfigurado();

    let quitada: FotoDto | undefined;
    await this.transaccion(uid, servicioId, (imagenes) => {
      const indice = imagenes.findIndex((imagen) => imagen.id === imagenId);
      if (indice < 0) throw new NotFoundException(MENSAJE_IMAGEN_NO_EXISTE);
      [quitada] = imagenes.splice(indice, 1);
    });

    if (quitada) {
      const [ruta] = rutasDeImagenesServicio(
        [quitada],
        uid,
        servicioId,
        (url) => this.supabase.rutaDesdeUrl(url),
      );
      await this.supabase.borrar(ruta ?? null);
    }
  }

  private uidNegocio(usuario?: UsuarioAutenticado): string {
    if (!usuario?.uid || usuario.tipo !== 'negocio') {
      throw new ForbiddenException(
        'Acceso denegado: solo las cuentas de tipo negocio pueden modificar los servicios.',
      );
    }
    return usuario.uid;
  }

  /**
   * Lee negocio y servicio, deja que `mutar` cambie la lista de imágenes y la
   * guarda, todo en una transacción: dos subidas simultáneas no pueden dejar
   * más de MAX_IMAGENES_SERVICIO y una subida no revive un servicio eliminado.
   * Si `mutar` no cambia el largo de la lista (comprobación previa) no escribe.
   */
  private async transaccion(
    uid: string,
    servicioId: string,
    mutar: (imagenes: FotoDto[]) => void,
  ): Promise<void> {
    const db = this.firebase.firestore();
    const negocioRef = db.collection('negocios').doc(uid);
    const servicioRef = negocioRef.collection('servicios').doc(servicioId);

    await db.runTransaction(async (transaccion) => {
      const negocio = await transaccion.get(negocioRef);
      if (!negocio.exists) {
        throw new NotFoundException(MENSAJE_SERVICIO_NO_EXISTE);
      }
      if (negocio.data()?.activo === false) {
        throw new ForbiddenException(
          'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
        );
      }

      const servicio = await transaccion.get(servicioRef);
      if (!servicio.exists) {
        throw new NotFoundException(MENSAJE_SERVICIO_NO_EXISTE);
      }

      const imagenes = normalizarImagenesServicio(servicio.data()?.imagenes);
      const antes = imagenes.length;
      mutar(imagenes);
      if (imagenes.length === antes) return;
      transaccion.update(servicioRef, {
        imagenes,
        actualizadoEn: FieldValue.serverTimestamp(),
      });
    });
  }
}

/** 409 si el servicio ya tiene el máximo de imágenes. */
function verificarCupo(imagenes: FotoDto[]): void {
  if (imagenes.length >= MAX_IMAGENES_SERVICIO) {
    throw new ConflictException(MENSAJE_TOPE_IMAGENES_SERVICIO);
  }
}
