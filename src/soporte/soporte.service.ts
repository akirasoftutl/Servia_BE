import { ForbiddenException, Injectable } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { CrearReporteDto } from './crear-reporte.dto.js';
import type { ReporteDto } from './reporte.dto.js';

@Injectable()
export class SoporteService {
  constructor(private readonly firebase: FirebaseService) {}

  private async cuenta(usuario: UsuarioAutenticado) {
    const perfil = await this.firebase
      .firestore()
      .collection('usuarios')
      .doc(usuario.uid)
      .get();
    const datos = perfil.data();
    if (datos?.activo === false)
      throw new ForbiddenException('La cuenta está desactivada.');
    const tipo = usuario.tipo ?? datos?.tipo;
    if (tipo !== 'cliente' && tipo !== 'negocio')
      throw new ForbiddenException('La cuenta no tiene un tipo registrado.');
    return tipo as 'cliente' | 'negocio';
  }

  async crear(
    usuario: UsuarioAutenticado,
    dto: CrearReporteDto,
  ): Promise<ReporteDto> {
    const tipo = await this.cuenta(usuario);
    const ref = this.firebase.firestore().collection('reportes').doc();
    const creadaEn = Timestamp.now();
    const reporte = {
      asunto: dto.asunto,
      descripcion: dto.descripcion,
      uid: usuario.uid,
      tipo,
      estado: 'abierto' as const,
      creadaEn,
    };
    await ref.set(reporte);
    return {
      id: ref.id,
      asunto: reporte.asunto,
      estado: reporte.estado,
      creadaEn: creadaEn.toDate().toISOString(),
    };
  }

  async mios(usuario: UsuarioAutenticado): Promise<ReporteDto[]> {
    await this.cuenta(usuario);
    // RN-46: filtrar en Firestore por el uid del token antes de ordenar.
    // Una sola igualdad usa el índice automático; no requiere índice compuesto.
    const resultado = await this.firebase
      .firestore()
      .collection('reportes')
      .where('uid', '==', usuario.uid)
      .get();
    return resultado.docs
      .map((doc) => {
        const datos = doc.data();
        return {
          id: doc.id,
          asunto: datos.asunto as string,
          estado: datos.estado as 'abierto',
          creadaEn: (datos.creadaEn as Timestamp).toDate().toISOString(),
        };
      })
      .sort((a, b) => b.creadaEn.localeCompare(a.creadaEn));
  }
}
