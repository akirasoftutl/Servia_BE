import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { normalizarFotos } from '../negocios/fotos.util.js';
import type { NegocioPublicoDto } from '../negocios/dto/respuesta-negocios.dto.js';
import type { RespuestaFavoritosNegociosDto } from './dto/respuesta-favoritos.dto.js';
import {
  MAX_FAVORITOS_NEGOCIOS,
  MENSAJE_FAVORITOS_LLENOS,
  MENSAJE_NEGOCIO_NO_DISPONIBLE,
} from './favoritos.constantes.js';

/** Id utilizable como documento de Firestore (sin `/`, `.`, `..` ni `__x__`). */
function idValido(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    id.length <= 200 &&
    !id.includes('/') &&
    id !== '.' &&
    id !== '..' &&
    !/^__.*__$/.test(id)
  );
}

/** RN-08, RN-10, RN-11 y T10: visible manda; activo protege datos desactualizados. */
function esNegocioVisible(datos: Record<string, any> | undefined): boolean {
  return datos?.visible === true && datos.activo !== false;
}

/**
 * Favoritos de negocios del cliente (HU-C81 a C83, T17). Cada favorito vive en
 * `usuarios/{uid}/favoritos/{negocioId}`; el uid sale siempre del token, así un
 * cliente solo lee y escribe los suyos (RN-46). Solo la API escribe (T3).
 */
@Injectable()
export class FavoritosService {
  constructor(private readonly firebase: FirebaseService) {}

  private coleccion(uid: string) {
    return this.firebase
      .firestore()
      .collection('usuarios')
      .doc(uid)
      .collection('favoritos');
  }

  async agregar(uid: string, negocioId: string): Promise<void> {
    if (!idValido(negocioId)) {
      throw new NotFoundException(MENSAJE_NEGOCIO_NO_DISPONIBLE);
    }
    const db = this.firebase.firestore();
    const favoritos = this.coleccion(uid);
    const ref = favoritos.doc(negocioId);
    const negocioRef = db.collection('negocios').doc(negocioId);

    // Una sola transacción: lee el negocio, el favorito y los guardados, y
    // escribe. Si otra petición del mismo cliente cambia lo leído, Firestore
    // reintenta, así dos altas simultáneas no superan el tope.
    await db.runTransaction(async (tx) => {
      const negocio = await tx.get(negocioRef);
      if (!negocio.exists || !esNegocioVisible(negocio.data())) {
        throw new NotFoundException(MENSAJE_NEGOCIO_NO_DISPONIBLE);
      }
      // Idempotente: si ya está guardado no se escribe, así creadoEn no cambia.
      if ((await tx.get(ref)).exists) return;

      const guardados = await tx.get(favoritos.limit(MAX_FAVORITOS_NEGOCIOS));
      if (guardados.size >= MAX_FAVORITOS_NEGOCIOS) {
        throw new ConflictException(MENSAJE_FAVORITOS_LLENOS);
      }
      tx.create(ref, { negocioId, creadoEn: Timestamp.now() });
    });
  }

  async quitar(uid: string, negocioId: string): Promise<void> {
    // Un id inválido no puede ser favorito: no hay nada que quitar ni se toca Firestore.
    if (!idValido(negocioId)) return;
    await this.coleccion(uid).doc(negocioId).delete();
  }

  async listar(uid: string): Promise<RespuestaFavoritosNegociosDto> {
    const db = this.firebase.firestore();
    const guardados = await this.coleccion(uid)
      .orderBy('creadoEn', 'desc')
      .limit(MAX_FAVORITOS_NEGOCIOS)
      .get();
    if (guardados.empty) return { items: [] };

    const negocios = await db.getAll(
      ...guardados.docs.map((doc) => db.collection('negocios').doc(doc.id)),
    );
    // getAll conserva el orden de las referencias: el más reciente primero.
    const items: NegocioPublicoDto[] = [];
    for (const negocio of negocios) {
      const datos = negocio.data();
      // No existe o ya no es visible: se omite sin borrar el favorito.
      if (!negocio.exists || !datos || !esNegocioVisible(datos)) continue;
      items.push({
        id: negocio.id,
        nombre: datos.nombre ?? '',
        categoriaId: datos.categoriaId ?? null,
        fotos: normalizarFotos(datos.fotos),
        aceptaReservas:
          datos.tieneHorario === true && datos.aceptaReservas === true,
      });
    }
    return { items };
  }
}
