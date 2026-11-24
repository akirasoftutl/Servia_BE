import { BadRequestException, Injectable } from '@nestjs/common';
import {
  FieldPath,
  Timestamp,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { ListarNegociosDto } from './dto/listar-negocios.dto.js';
import type {
  NegocioPublicoDto,
  RespuestaNegociosDestacadosDto,
  RespuestaNegociosDto,
} from './dto/respuesta-negocios.dto.js';
import {
  LOTE_LECTURA_NEGOCIOS,
  MAX_DESTACADOS,
  VENTANA_DESTACADOS_DIAS,
} from './destacados.constantes.js';

import { normalizarFotos } from './fotos.util.js';
import { normalizarPalabrasClave } from './negocios.service.js';

const TAMANO_LOTE = 50;
const MAX_LOTES = 10;
type Pagina = { documentos: QueryDocumentSnapshot[]; siguiente: string | null };

function tieneTodas(palabrasClave: unknown, palabras: string[]): boolean {
  return (
    Array.isArray(palabrasClave) &&
    palabras.every((palabra) => palabrasClave.includes(palabra))
  );
}

function aNegocioPublico(id: string, datos: DocumentData): NegocioPublicoDto {
  return {
    id,
    nombre: datos.nombre,
    categoriaId: datos.categoriaId ?? null,
    fotos: normalizarFotos(datos.fotos),
    // RN-13, RN-14, RN-25: sin horario o con reservas pausadas no se reserva.
    aceptaReservas:
      datos.tieneHorario === true && datos.aceptaReservas === true,
  };
}

@Injectable()
export class NegociosPublicosService {
  constructor(private readonly firebase: FirebaseService) {}

  async listar(filtro: ListarNegociosDto): Promise<RespuestaNegociosDto> {
    const palabras = normalizarPalabrasClave(filtro.q);
    if (filtro.q?.trim() && palabras.length === 0) {
      throw new BadRequestException(
        'La búsqueda debe contener al menos una palabra o número.',
      );
    }
    if (filtro.categoriaId !== undefined)
      await this.validarCategoria(filtro.categoriaId);
    const negocios = this.firebase.firestore().collection('negocios');
    // RN-10, RN-11 y T10: visible es la fuente de verdad del listado.
    const recientes = filtro.orden === 'recientes';
    // HU-C21: el desempate por id va en el mismo sentido que el último campo.
    let consulta = negocios.where('visible', '==', true);
    consulta = recientes
      ? consulta
          .orderBy('creadoEn', 'desc')
          .orderBy(FieldPath.documentId(), 'desc')
      : consulta.orderBy('nombre').orderBy(FieldPath.documentId());

    if (filtro.categoriaId !== undefined) {
      consulta = consulta.where('categoriaId', '==', filtro.categoriaId);
    }
    if (palabras.length > 0) {
      const masLarga = palabras.reduce((a, b) =>
        a.length >= b.length ? a : b,
      );
      consulta = consulta.where('palabrasClave', 'array-contains', masLarga);
    }

    if (filtro.cursor !== undefined) {
      const cursor = await negocios.doc(filtro.cursor).get();
      if (
        !cursor.exists ||
        cursor.data()?.visible !== true ||
        (recientes
          ? cursor.data()?.creadoEn == null
          : typeof cursor.data()?.nombre !== 'string')
      ) {
        throw new BadRequestException(
          'El cursor no corresponde a un negocio visible existente.',
        );
      }
      consulta = consulta.startAfter(cursor);
    }

    const { documentos, siguiente } =
      palabras.length > 1
        ? await this.leerCoincidencias(consulta, filtro.limite, palabras)
        : await this.leerPagina(consulta, filtro.limite);
    const pagina = documentos.slice(0, filtro.limite);
    return {
      items: pagina.map((doc) => aNegocioPublico(doc.id, doc.data())),
      siguiente,
    };
  }

  /**
   * HU-C26: negocios visibles con más reservas Completadas en los últimos
   * VENTANA_DESTACADOS_DIAS (por `completadaEn`), hasta MAX_DESTACADOS.
   * Fórmula confirmada por el PO el 24/11/2026 (T19); los negocios sin horario
   * (`tieneHorario !== true`) no aparecen. Se calcula en cada
   * petición con una consulta por `estado` y `completadaEn` que solo trae
   * `negocioId` (índice en firestore.indexes.json); no hay caché (BE#118).
   */
  async destacados(
    ahora: Date = new Date(),
  ): Promise<RespuestaNegociosDestacadosDto> {
    const desde = Timestamp.fromMillis(
      ahora.getTime() - VENTANA_DESTACADOS_DIAS * 24 * 60 * 60 * 1000,
    );
    const db = this.firebase.firestore();
    const reservas = await db
      .collection('reservas')
      .where('estado', '==', 'completada')
      .where('completadaEn', '>=', desde)
      .select('negocioId')
      .get();
    // El conteo sale solo de las reservas: borrar la cuenta del cliente
    // (BE#116) no las toca ni se lee su perfil.
    const conteo = new Map<string, number>();
    for (const reserva of reservas.docs) {
      const id: unknown = reserva.data().negocioId;
      if (typeof id !== 'string' || id === '' || id.includes('/')) continue;
      conteo.set(id, (conteo.get(id) ?? 0) + 1);
    }
    if (conteo.size === 0) return { items: [] };

    const refs = [...conteo.keys()].map((id) =>
      db.collection('negocios').doc(id),
    );
    const lotes: (typeof refs)[] = [];
    for (let i = 0; i < refs.length; i += LOTE_LECTURA_NEGOCIOS) {
      lotes.push(refs.slice(i, i + LOTE_LECTURA_NEGOCIOS));
    }
    const documentos = (
      await Promise.all(lotes.map((lote) => db.getAll(...lote)))
    ).flat();
    // RN-10, RN-11 y T10: solo negocios que existen y tienen visible == true.
    // T19: sin horario (tieneHorario !== true) tampoco; se filtra antes del tope
    // de MAX_DESTACADOS para que este solo cuente negocios elegibles.
    const candidatos = documentos.flatMap((doc) => {
      const datos = doc.exists ? doc.data() : undefined;
      return datos?.visible === true &&
        datos.tieneHorario === true &&
        typeof datos.nombre === 'string'
        ? [{ doc, datos, total: conteo.get(doc.id) ?? 0 }]
        : [];
    });
    // Más Completadas primero; empate: nombre alfabético y luego id.
    candidatos.sort(
      (a, b) =>
        b.total - a.total ||
        (a.datos.nombre as string).localeCompare(
          b.datos.nombre as string,
          'es',
          {
            sensitivity: 'base',
          },
        ) ||
        (a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : 0),
    );
    return {
      items: candidatos
        .slice(0, MAX_DESTACADOS)
        .map(({ doc, datos }) => aNegocioPublico(doc.id, datos)),
    };
  }

  private async validarCategoria(id: string): Promise<void> {
    const categoria = await this.firebase
      .firestore()
      .collection('categorias')
      .doc(id)
      .get();
    if (!categoria.exists || categoria.data()?.activo !== true) {
      throw new BadRequestException(
        `La categoría '${id}' no existe en el catálogo o no está activa.`,
      );
    }
  }

  private async leerPagina(consulta: Query, limite: number): Promise<Pagina> {
    const snapshot = await consulta.limit(limite + 1).get();
    return {
      documentos: snapshot.docs,
      siguiente:
        snapshot.docs.length > limite ? snapshot.docs[limite - 1].id : null,
    };
  }

  private async leerCoincidencias(
    consulta: Query,
    limite: number,
    palabras: string[],
  ): Promise<Pagina> {
    const documentos: QueryDocumentSnapshot[] = [];
    let ultimoId: string | null = null;
    // C4, RN-10 y RN-11: Y lógico sobre candidatos visibles, hasta 500 por petición.
    for (let lote = 0; lote < MAX_LOTES; lote++) {
      const snapshot = await consulta.limit(TAMANO_LOTE).get();
      const coincidencias = snapshot.docs.filter((doc) =>
        tieneTodas(doc.data().palabrasClave, palabras),
      );
      documentos.push(
        ...coincidencias.slice(0, limite + 1 - documentos.length),
      );
      if (documentos.length > limite) {
        return { documentos, siguiente: documentos[limite - 1].id };
      }
      if (snapshot.docs.length < TAMANO_LOTE) {
        return { documentos, siguiente: null };
      }
      const ultimo = snapshot.docs[snapshot.docs.length - 1];
      ultimoId = ultimo.id;
      consulta = consulta.startAfter(ultimo);
    }
    // C4: al agotar el tope, comprobar si quedan candidatos sin releer los 500.
    // RN-10 y RN-11: count conserva todos los filtros de la consulta visible.
    const restantes = await consulta.limit(1).count().get();
    return {
      documentos,
      siguiente: restantes.data().count > 0 ? ultimoId : null,
    };
  }
}
