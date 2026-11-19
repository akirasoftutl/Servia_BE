import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  estadoEfectivo,
  servicioDe,
} from '../reservas/estado-efectivo.util.js';
import {
  esFechaCalendario,
  fechaAUtc,
  inicioDiaUtc,
  normalizarZonaHoraria,
  sumarDias,
} from '../reservas/fechas-reserva.util.js';
import { fechaLocalTexto } from './disponibilidad-tiempo.util.js';
import type { EstadisticasQueryDto } from './dto/estadisticas-query.dto.js';
import type {
  RespuestaEstadisticasNegocioDto,
  ServicioEstadisticasDto,
} from './dto/respuesta-estadisticas-negocio.dto.js';

export const TOPE_RESERVAS_ESTADISTICAS = 10_000;

@Injectable()
export class EstadisticasNegocioService {
  constructor(private readonly firebase: FirebaseService) {}

  async obtener(
    usuario: UsuarioAutenticado | undefined,
    filtro: EstadisticasQueryDto = {},
  ): Promise<RespuestaEstadisticasNegocioDto> {
    const negocioId = usuario?.uid;
    if (!negocioId)
      throw new UnauthorizedException('Falta el token de sesión.');
    const ahora = new Date();
    const db = this.firebase.firestore();
    const negocio = await db.collection('negocios').doc(negocioId).get();
    const zona = normalizarZonaHoraria(negocio.data()?.zonaHoraria);
    const hoy = fechaLocalTexto(ahora, zona);
    const desde =
      filtro.desde === undefined ? sumarDias(hoy, -29) : filtro.desde;
    const hasta = filtro.hasta === undefined ? hoy : filtro.hasta;

    // Misma validación de calendario y mensajes que resolverRango de reservas.
    if (!esFechaCalendario(desde))
      throw new BadRequestException(
        'La fecha desde no es una fecha válida (AAAA-MM-DD).',
      );
    if (!esFechaCalendario(hasta))
      throw new BadRequestException(
        'La fecha hasta no es una fecha válida (AAAA-MM-DD).',
      );
    if (hasta < desde)
      throw new BadRequestException(
        'La fecha hasta no puede ser anterior a la fecha desde.',
      );
    const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000 + 1;
    if (dias > 366)
      throw new BadRequestException('El periodo no puede pasar de 366 días.');

    // RN-46: el negocio proviene exclusivamente del token. Índice existente negocioId/inicio.
    // El documento 10001 es el centinela que permite rechazar periodos demasiado grandes.
    const snapshot = await db
      .collection('reservas')
      .where('negocioId', '==', negocioId)
      .where('inicio', '>=', inicioDiaUtc(desde, zona))
      .where('inicio', '<', inicioDiaUtc(sumarDias(hasta, 1), zona))
      .select(
        'inicio',
        'estado',
        'venceEn',
        'canceladaPor',
        'clienteUid',
        'servicio',
      )
      .limit(TOPE_RESERVAS_ESTADISTICAS + 1)
      .get();
    if (snapshot.docs.length > TOPE_RESERVAS_ESTADISTICAS)
      throw new BadRequestException(
        'El periodo tiene demasiadas reservas. Acórtalo e inténtalo de nuevo.',
      );

    const porDia = Array.from({ length: dias }, (_, i) => ({
      fecha: sumarDias(desde, i),
      reservas: 0,
    }));
    const diasPorFecha = new Map(porDia.map((dia) => [dia.fecha, dia]));
    const porEstado = {
      pendiente: 0,
      confirmada: 0,
      rechazada: 0,
      rechazadaVencimiento: 0,
      cancelada: 0,
      completada: 0,
    };
    const cancelaciones = { porCliente: 0, porNegocio: 0 };
    const clientes = new Set<string>();
    const servicios = new Map<
      string,
      ServicioEstadisticasDto & { inicio: number }
    >();
    for (const doc of snapshot.docs) {
      const datos = doc.data();
      const inicio = fechaAUtc(datos.inicio)!;
      const estado = estadoEfectivo(datos, ahora); // RN-48, RN-58: sin esperar a la tarea.
      const clave =
        estado === 'rechazada_vencimiento' ? 'rechazadaVencimiento' : estado;
      porEstado[clave]++;
      const dia = diasPorFecha.get(fechaLocalTexto(inicio, zona));
      if (dia) dia.reservas++;
      if (estado === 'cancelada') {
        if (datos.canceladaPor === 'cliente') cancelaciones.porCliente++;
        if (datos.canceladaPor === 'negocio') cancelaciones.porNegocio++;
      }
      // RN-51: no confundir clientes que reservaron con clientes atendidos.
      if (
        estado === 'completada' &&
        typeof datos.clienteUid === 'string' &&
        datos.clienteUid
      )
        clientes.add(datos.clienteUid);
      const servicio = servicioDe(datos.servicio);
      if (!servicio.id) continue;
      const grupo = servicios.get(servicio.id) ?? {
        servicioId: servicio.id,
        nombre: servicio.nombre,
        reservas: 0,
        inicio: -Infinity,
      };
      if (inicio.getTime() > grupo.inicio) {
        grupo.nombre = servicio.nombre;
        grupo.inicio = inicio.getTime();
      }
      if (
        estado === 'pendiente' ||
        estado === 'confirmada' ||
        estado === 'completada'
      )
        grupo.reservas++;
      servicios.set(servicio.id, grupo);
    }
    const serviciosMasReservados = [...servicios.values()]
      .filter((s) => s.reservas > 0)
      .sort(
        (a, b) =>
          b.reservas - a.reservas || a.nombre.localeCompare(b.nombre, 'es'),
      )
      .slice(0, 5)
      .map(({ servicioId, nombre, reservas }) => ({
        servicioId,
        nombre,
        reservas,
      }));
    return {
      periodo: { desde, hasta },
      totalReservas: snapshot.docs.length,
      porEstado,
      cancelaciones,
      clientesAtendidos: clientes.size,
      serviciosMasReservados,
      porDia,
    };
  }
}
