import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type {
  RespuestaFavoritosServiciosDto,
  ServicioFavoritoDto,
} from './dto/respuesta-favoritos-servicios.dto.js';
import {
  MAX_FAVORITOS_SERVICIOS,
  MENSAJE_FAVORITOS_SERVICIOS_LLENOS,
  MENSAJE_SERVICIO_NO_DISPONIBLE,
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

/**
 * El id del favorito es `{negocioId}_{servicioId}`. Para que dos parejas
 * distintas nunca den el mismo id, el negocioId no puede llevar `_`
 * (los ids de negocio son uid de Firebase Auth y no lo llevan).
 */
function idsValidos(negocioId: string, servicioId: string): boolean {
  return (
    idValido(negocioId) && !negocioId.includes('_') && idValido(servicioId)
  );
}

/** RN-08, RN-10, RN-11 y T10: visible manda; activo protege datos desactualizados. */
function esNegocioVisible(datos: Record<string, any> | undefined): boolean {
  return datos?.visible === true && datos.activo !== false;
}

/** RN-16 y RN-21: solo un servicio con `activo == true` se muestra. */
function esServicioActivo(datos: Record<string, any> | undefined): boolean {
  return datos?.activo === true;
}

/**
 * Favoritos de servicios del cliente (HU-C84, T18, sobre los de T17). Cada uno
 * vive en `usuarios/{uid}/favoritosServicios/{negocioId}_{servicioId}`; el uid
 * sale siempre del token, así un cliente solo lee y escribe los suyos (RN-46).
 * Solo la API escribe (T3).
 */
@Injectable()
export class FavoritosServiciosService {
  constructor(private readonly firebase: FirebaseService) {}

  private coleccion(uid: string) {
    return this.firebase
      .firestore()
      .collection('usuarios')
      .doc(uid)
      .collection('favoritosServicios');
  }

  async agregar(
    uid: string,
    negocioId: string,
    servicioId: string,
  ): Promise<void> {
    if (!idsValidos(negocioId, servicioId)) {
      throw new NotFoundException(MENSAJE_SERVICIO_NO_DISPONIBLE);
    }
    const db = this.firebase.firestore();
    const favoritos = this.coleccion(uid);
    const ref = favoritos.doc(`${negocioId}_${servicioId}`);
    const negocioRef = db.collection('negocios').doc(negocioId);
    const servicioRef = negocioRef.collection('servicios').doc(servicioId);

    // Una sola transacción: lee negocio, servicio, favorito y guardados, y
    // escribe. Si otra petición del mismo cliente cambia lo leído, Firestore
    // reintenta, así dos altas simultáneas no superan el tope.
    await db.runTransaction(async (tx) => {
      const [negocio, servicio] = await Promise.all([
        tx.get(negocioRef),
        tx.get(servicioRef),
      ]);
      if (
        !negocio.exists ||
        !esNegocioVisible(negocio.data()) ||
        !servicio.exists ||
        !esServicioActivo(servicio.data())
      ) {
        throw new NotFoundException(MENSAJE_SERVICIO_NO_DISPONIBLE);
      }
      // Idempotente: si ya está guardado no se escribe, así creadoEn no cambia.
      if ((await tx.get(ref)).exists) return;

      const guardados = await tx.get(favoritos.limit(MAX_FAVORITOS_SERVICIOS));
      if (guardados.size >= MAX_FAVORITOS_SERVICIOS) {
        throw new ConflictException(MENSAJE_FAVORITOS_SERVICIOS_LLENOS);
      }
      tx.create(ref, { negocioId, servicioId, creadoEn: Timestamp.now() });
    });
  }

  async quitar(
    uid: string,
    negocioId: string,
    servicioId: string,
  ): Promise<void> {
    // Ids inválidos no pueden ser favorito: no hay nada que quitar ni se toca Firestore.
    if (!idsValidos(negocioId, servicioId)) return;
    await this.coleccion(uid).doc(`${negocioId}_${servicioId}`).delete();
  }

  async listar(uid: string): Promise<RespuestaFavoritosServiciosDto> {
    const db = this.firebase.firestore();
    const guardados = await this.coleccion(uid)
      .orderBy('creadoEn', 'desc')
      .limit(MAX_FAVORITOS_SERVICIOS)
      .get();

    const pares: Array<{ negocioId: string; servicioId: string }> = [];
    for (const doc of guardados.docs) {
      const { negocioId, servicioId } = doc.data();
      if (typeof negocioId === 'string' && typeof servicioId === 'string') {
        pares.push({ negocioId, servicioId });
      }
    }
    if (pares.length === 0) return { items: [] };

    // Una sola lectura por lotes: primero los negocios (sin repetir) y luego
    // los servicios. getAll conserva el orden de las referencias.
    const negocioIds = [...new Set(pares.map((p) => p.negocioId))];
    const docs = await db.getAll(
      ...negocioIds.map((id) => db.collection('negocios').doc(id)),
      ...pares.map((p) =>
        db
          .collection('negocios')
          .doc(p.negocioId)
          .collection('servicios')
          .doc(p.servicioId),
      ),
    );
    const negocios = new Map(
      docs.slice(0, negocioIds.length).map((d, i) => [negocioIds[i], d]),
    );
    const servicios = docs.slice(negocioIds.length);

    const items: ServicioFavoritoDto[] = [];
    pares.forEach((par, i) => {
      const negocio = negocios.get(par.negocioId);
      const datosNegocio = negocio?.data();
      const servicio = servicios[i];
      const datosServicio = servicio.data();
      // No existe, servicio inactivo o negocio no visible: se omite sin borrar
      // el favorito, así reaparece si vuelve a estar disponible.
      if (
        !negocio?.exists ||
        !datosNegocio ||
        !esNegocioVisible(datosNegocio) ||
        !servicio.exists ||
        !datosServicio ||
        !esServicioActivo(datosServicio)
      ) {
        return;
      }
      items.push({
        servicioId: par.servicioId,
        nombre: datosServicio.nombre ?? '',
        precio: Number(datosServicio.precio ?? 0),
        duracionMin: Number(datosServicio.duracionMin ?? 0),
        negocioId: par.negocioId,
        negocioNombre: datosNegocio.nombre ?? '',
        aceptaReservas:
          datosNegocio.tieneHorario === true &&
          datosNegocio.aceptaReservas === true,
      });
    });
    return { items };
  }
}
