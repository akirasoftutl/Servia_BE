import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { CrearReporteDto } from './crear-reporte.dto.js';
import type { ReporteDto } from './reporte.dto.js';
import {
  LIMITE_REPORTES_MIOS,
  LIMITE_REPORTES_POR_DIA,
  LIMITE_REPORTES_POR_HORA,
  MENSAJE_LIMITE_REPORTES,
  VENTANA_DIA_MS,
  VENTANA_HORA_MS,
} from './soporte.constantes.js';

@Injectable()
export class SoporteService {
  constructor(private readonly firebase: FirebaseService) {}

  private validarCuenta(
    usuario: UsuarioAutenticado,
    datos: Record<string, unknown> | undefined,
  ): 'cliente' | 'negocio' {
    if (datos?.activo === false)
      throw new ForbiddenException('La cuenta está desactivada.');
    const tipo = usuario.tipo ?? datos?.tipo;
    if (tipo !== 'cliente' && tipo !== 'negocio')
      throw new ForbiddenException('La cuenta no tiene un tipo registrado.');
    return tipo;
  }

  async crear(
    usuario: UsuarioAutenticado,
    dto: CrearReporteDto,
  ): Promise<ReporteDto> {
    const db = this.firebase.firestore();
    const perfilRef = db.collection('usuarios').doc(usuario.uid);
    const candadoRef = perfilRef.collection('limites').doc('reportes');

    return db
      .runTransaction(async (tx) => {
        const perfil = await tx.get(perfilRef);
        const tipo = this.validarCuenta(usuario, perfil.data());

        const ahora = new Date();
        const creadaEn = Timestamp.fromDate(ahora);
        const haceUnDia = Timestamp.fromDate(
          new Date(ahora.getTime() - VENTANA_DIA_MS),
        );
        const haceUnaHoraMs = ahora.getTime() - VENTANA_HORA_MS;

        // Una sola consulta por uid y creadaEn (índice compuesto uid ASC + creadaEn DESC).
        const recientes = await tx.get(
          db
            .collection('reportes')
            .where('uid', '==', usuario.uid)
            .where('creadaEn', '>', haceUnDia)
            .orderBy('creadaEn', 'desc')
            .limit(LIMITE_REPORTES_POR_DIA),
        );

        if (recientes.size >= LIMITE_REPORTES_POR_DIA) {
          throw new HttpException(
            MENSAJE_LIMITE_REPORTES,
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        const enUltimaHora = recientes.docs.filter(
          (doc) => fechaDe(doc.data().creadaEn).getTime() > haceUnaHoraMs,
        ).length;
        if (enUltimaHora >= LIMITE_REPORTES_POR_HORA) {
          throw new HttpException(
            MENSAJE_LIMITE_REPORTES,
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        const candado = await tx.get(candadoRef);

        const ref = db.collection('reportes').doc();
        const reporte = {
          asunto: dto.asunto,
          descripcion: dto.descripcion,
          uid: usuario.uid,
          tipo,
          estado: 'abierto' as const,
          creadaEn,
        };
        tx.create(ref, reporte);
        // Candado por cuenta: serializa envíos simultáneos del mismo usuario
        // para que dos peticiones en paralelo no superen el tope.
        if (candado.exists) {
          tx.update(candadoRef, { ultimoEnvioEn: creadaEn });
        } else {
          tx.create(candadoRef, { ultimoEnvioEn: creadaEn });
        }

        return {
          id: ref.id,
          asunto: reporte.asunto,
          estado: reporte.estado,
          creadaEn: ahora.toISOString(),
        };
      })
      .catch((error: unknown) => {
        if (esTransaccionAbortada(error)) {
          throw new HttpException(
            MENSAJE_LIMITE_REPORTES,
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        throw error;
      });
  }

  async mios(usuario: UsuarioAutenticado): Promise<ReporteDto[]> {
    const db = this.firebase.firestore();
    const perfil = await db.collection('usuarios').doc(usuario.uid).get();
    this.validarCuenta(usuario, perfil.data());
    // RN-46: filtrar en Firestore por el uid del token, más recientes primero y topado.
    const resultado = await db
      .collection('reportes')
      .where('uid', '==', usuario.uid)
      .orderBy('creadaEn', 'desc')
      .limit(LIMITE_REPORTES_MIOS)
      .get();
    return resultado.docs.map((doc) => {
      const datos = doc.data();
      return {
        id: doc.id,
        asunto: datos.asunto as string,
        estado: datos.estado as 'abierto',
        creadaEn: fechaDe(datos.creadaEn).toISOString(),
      };
    });
  }
}

function fechaDe(valor: unknown): Date {
  if (valor instanceof Date) return valor;
  if (
    typeof valor === 'object' &&
    valor !== null &&
    'toDate' in valor &&
    typeof (valor as { toDate?: unknown }).toDate === 'function'
  ) {
    return (valor as { toDate: () => Date }).toDate();
  }
  return new Date(0);
}

/** Código gRPC ABORTED (10) cuando Firestore agota reintentos por contención. */
function esTransaccionAbortada(error: unknown): boolean {
  const codigo = (error as { code?: unknown } | null)?.code;
  return codigo === 10 || codigo === 'aborted' || codigo === 'ABORTED';
}
