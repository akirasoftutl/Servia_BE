import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { servicioDe } from '../reservas/estado-efectivo.util.js';
import {
  fechaAUtc,
  inicioDiaUtc,
  normalizarZonaHoraria,
  sumarDias,
} from '../reservas/fechas-reserva.util.js';
import { fechaLocalTexto } from './disponibilidad-tiempo.util.js';
import type {
  ProximaReservaDto,
  RespuestaResumenNegocioDto,
} from './dto/respuesta-resumen-negocio.dto.js';

/** Cuántas reservas Confirmadas próximas devuelve el resumen. */
export const LIMITE_PROXIMAS = 5;
const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Resumen de actividad del negocio (T14, HU-N73 a HU-N78).
 * Usa conteos agregados (`count()`) y consultas con `limit` para no leer
 * todas las reservas del negocio. Solo consulta el negocio del token (RN-46).
 */
@Injectable()
export class ResumenNegocioService {
  constructor(private readonly firebase: FirebaseService) {}

  async obtener(
    usuario: UsuarioAutenticado | undefined,
  ): Promise<RespuestaResumenNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    const ahora = new Date();
    const db = this.firebase.firestore();
    const negocio = await db.collection('negocios').doc(negocioId).get();
    const zonaHoraria = normalizarZonaHoraria(negocio.data()?.zonaHoraria);

    // «Hoy» es el día local del negocio (hora de México por omisión).
    const hoyTexto = fechaLocalTexto(ahora, zonaHoraria);
    const inicioHoy = inicioDiaUtc(hoyTexto, zonaHoraria);
    const inicioManana = inicioDiaUtc(sumarDias(hoyTexto, 1), zonaHoraria);
    const limiteSieteDias = new Date(ahora.getTime() + SIETE_DIAS_MS);

    // RN-46: todas las consultas parten del negocio del token.
    const reservas = db
      .collection('reservas')
      .where('negocioId', '==', negocioId);

    const [
      pendientes,
      hoy,
      proximos7Dias,
      serviciosPublicados,
      clientesAtendidos,
      proximas,
    ] = await Promise.all([
      // RN-48: una Pendiente con venceEn pasado ya es rechazada_vencimiento,
      // aunque la tarea programada todavía no la haya marcado.
      this.contar(
        reservas
          .where('estado', '==', 'pendiente')
          .where('venceEn', '>', ahora),
      ),
      this.contar(
        reservas
          .where('estado', 'in', ['confirmada', 'completada'])
          .where('inicio', '>=', inicioHoy)
          .where('inicio', '<', inicioManana),
      ),
      this.contar(
        reservas
          .where('estado', '==', 'confirmada')
          .where('inicio', '>=', ahora)
          .where('inicio', '<', limiteSieteDias),
      ),
      this.contar(
        db
          .collection('negocios')
          .doc(negocioId)
          .collection('servicios')
          .where('activo', '==', true),
      ),
      this.contarClientesAtendidos(reservas),
      this.proximas(reservas, ahora),
    ]);

    return {
      pendientes,
      hoy,
      proximos7Dias,
      serviciosPublicados,
      clientesAtendidos,
      proximas,
      generadoEn: ahora.toISOString(),
    };
  }

  private async contar(consulta: Query): Promise<number> {
    const snapshot = await consulta.count().get();
    return snapshot.data().count;
  }

  /**
   * RN-51: clientes distintos con al menos una reserva Completada. `count()`
   * no cuenta distintos, así que se leen solo las Completadas y solo el campo
   * `clienteUid`.
   */
  private async contarClientesAtendidos(reservas: Query): Promise<number> {
    const snapshot = await reservas
      .where('estado', '==', 'completada')
      .select('clienteUid')
      .get();
    const clientes = new Set(
      snapshot.docs
        .map((documento) => documento.data()?.clienteUid)
        .filter(
          (uid): uid is string => typeof uid === 'string' && uid.length > 0,
        ),
    );
    return clientes.size;
  }

  private async proximas(
    reservas: Query,
    ahora: Date,
  ): Promise<ProximaReservaDto[]> {
    const snapshot = await reservas
      .where('estado', '==', 'confirmada')
      .where('inicio', '>=', ahora)
      .orderBy('inicio', 'asc')
      .limit(LIMITE_PROXIMAS)
      .get();
    const nombres = await this.nombresDeClientes(snapshot.docs);

    return snapshot.docs.map((documento) => {
      const datos = documento.data() ?? {};
      const clienteUid =
        typeof datos.clienteUid === 'string' ? datos.clienteUid : '';
      return {
        id: documento.id,
        folio: typeof datos.folio === 'string' ? datos.folio : '',
        clienteNombre: nombres.get(clienteUid) ?? '',
        servicioNombre: servicioDe(datos.servicio).nombre,
        inicio: fechaAUtc(datos.inicio)?.toISOString() ?? '',
        fin: fechaAUtc(datos.fin)?.toISOString() ?? '',
      };
    });
  }

  private async nombresDeClientes(
    documentos: QueryDocumentSnapshot[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        documentos
          .map((documento) => documento.data()?.clienteUid)
          .filter(
            (uid): uid is string => typeof uid === 'string' && uid.length > 0,
          ),
      ),
    ];
    const usuarios = this.firebase.firestore().collection('usuarios');
    const entradas = await Promise.all(
      ids.map(async (uid) => {
        const snapshot = await usuarios.doc(uid).get();
        const nombre = snapshot.exists ? snapshot.data()?.nombre : undefined;
        return [uid, typeof nombre === 'string' ? nombre : ''] as const;
      }),
    );
    return new Map(entradas);
  }
}
