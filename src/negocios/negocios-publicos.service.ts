import { BadRequestException, Injectable } from '@nestjs/common';
import { FieldPath } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { ListarNegociosDto } from './dto/listar-negocios.dto.js';
import type { RespuestaNegociosDto } from './dto/respuesta-negocios.dto.js';

@Injectable()
export class NegociosPublicosService {
  constructor(private readonly firebase: FirebaseService) {}

  async listar(filtro: ListarNegociosDto): Promise<RespuestaNegociosDto> {
    const negocios = this.firebase.firestore().collection('negocios');
    // RN-10, RN-11 y T10: visible es la fuente de verdad del listado.
    let consulta = negocios
      .where('visible', '==', true)
      .orderBy('nombre')
      .orderBy(FieldPath.documentId());

    if (filtro.cursor !== undefined) {
      const cursor = await negocios.doc(filtro.cursor).get();
      if (
        !cursor.exists ||
        cursor.data()?.visible !== true ||
        typeof cursor.data()?.nombre !== 'string'
      ) {
        throw new BadRequestException(
          'El cursor no corresponde a un negocio visible existente.',
        );
      }
      consulta = consulta.startAfter(cursor);
    }

    const snapshot = await consulta.limit(filtro.limite + 1).get();
    const pagina = snapshot.docs.slice(0, filtro.limite);
    return {
      items: pagina.map((doc) => {
        const datos = doc.data();
        return {
          id: doc.id,
          nombre: datos.nombre,
          categoriaId: datos.categoriaId ?? null,
          // RN-13, RN-14, RN-25: sin horario o con reservas pausadas no se reserva.
          aceptaReservas:
            datos.tieneHorario === true && datos.aceptaReservas === true,
        };
      }),
      siguiente:
        snapshot.docs.length > filtro.limite
          ? pagina[pagina.length - 1].id
          : null,
    };
  }
}
