import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { EstadisticasQueryDto } from './dto/estadisticas-query.dto.js';
import { RespuestaEstadisticasNegocioDto } from './dto/respuesta-estadisticas-negocio.dto.js';
import { EstadisticasNegocioService } from './estadisticas-negocio.service.js';

@ApiTags('negocios')
@ApiBearerAuth()
@SoloNegocio()
@Controller('negocios')
export class EstadisticasNegocioController {
  constructor(private readonly estadisticas: EstadisticasNegocioService) {}

  @Get('mio/estadisticas')
  @ApiOperation({
    summary: 'Consultar estadísticas del negocio propio',
    description:
      'T14, HU-N110 a HU-N114. Solo datos del negocio del token (RN-46, RN-07). Periodo por inicio, ambos días incluidos en la zona del negocio (America/Mexico_City por omisión); últimos 30 días si no se indican fechas. Máximo 366 días, se permiten fechas futuras. Estado efectivo con la hora actual (RN-48). porDia incluye todos los estados y días con cero. Top de hasta cinco servicios con Pendientes vigentes, Confirmadas y Completadas; nombre de la reserva más reciente, orden por cantidad y luego nombre. Descarta servicio.id vacío. Canceladas sin canceladaPor no cuentan en ningún grupo; porCliente vale 0 hasta BE#70. Clientes atendidos: distintos con Completadas (RN-51), 0 hasta MVP-27.',
  })
  @ApiOkResponse({
    description:
      'Estadísticas calculadas; sin reservas devuelve ceros y listas vacías, salvo porDia que conserva todos los días.',
    type: RespuestaEstadisticasNegocioDto,
  })
  @ApiBadRequestResponse({
    description:
      'Fechas inválidas (AAAA-MM-DD), hasta anterior a desde, más de 366 días o más de 10 000 reservas: El periodo tiene demasiadas reservas. Acórtalo e inténtalo de nuevo.',
  })
  @ApiUnauthorizedResponse({
    description: 'Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: 'La cuenta no es de tipo negocio (RN-07).',
  })
  obtener(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: EstadisticasQueryDto,
  ): Promise<RespuestaEstadisticasNegocioDto> {
    return this.estadisticas.obtener(usuario, filtro);
  }
}
