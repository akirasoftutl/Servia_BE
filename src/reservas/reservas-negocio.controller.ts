import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ListarReservasNegocioDto } from './dto/listar-reservas-negocio.dto.js';
import { RespuestaReservasNegocioDto } from './dto/respuesta-reserva-negocio.dto.js';
import { RespuestaDetalleReservaNegocioDto } from './dto/respuesta-detalle-reserva-negocio.dto.js';
import { ReservasNegocioService } from './reservas-negocio.service.js';

@ApiTags('reservas')
@ApiBearerAuth()
@SoloNegocio()
@Controller('reservas')
export class ReservasNegocioController {
  constructor(
    private readonly reservasNegocioService: ReservasNegocioService,
  ) {}

  @Get('negocio')
  @ApiOperation({
    summary: 'Ver las reservas de mi negocio (MVP-22)',
    description:
      'Devuelve las reservas de los servicios del negocio del token (RN-46). Sin estado, las Pendientes aparecen primero, cada una con venceEn y los segundos que quedan; una Pendiente con venceEn pasado se devuelve como rechazada_vencimiento (RN-57, RN-58). Permite filtrar por estado, desde y hasta (fechas AAAA-MM-DD en la zona horaria del negocio) y vista=proximas para ver solo las Confirmadas por fecha y hora, de la más cercana a la más lejana. Cada reserva incluye cliente, servicio, fecha, hora y estado. Paginación por cursor con limite (20 por defecto, máximo 50).',
  })
  @ApiOkResponse({
    description: 'Reservas del negocio obtenidas exitosamente.',
    type: RespuestaReservasNegocioDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Estado, fecha o cursor inválido, o una combinación de filtros no permitida (por ejemplo, vista=proximas con un estado distinto de confirmada).',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async listarNegocio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: ListarReservasNegocioDto,
  ): Promise<RespuestaReservasNegocioDto> {
    return this.reservasNegocioService.listar(usuario, filtro);
  }

  @Get('negocio/:id')
  @ApiOperation({
    summary: 'Ver el detalle de una reserva del negocio (MVP-23)',
    description:
      'Devuelve todos los datos de una reserva del negocio y de quien la pidió (nombre, teléfono y correo) para preparar el servicio (RN-46). Si la reserva no existe o pertenece a otro negocio, responde 404 «Reserva no encontrada.» sin revelar si existe.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único de la reserva en Firestore',
    example: 'res_123abc',
  })
  @ApiOkResponse({
    description: 'Detalle de la reserva obtenido exitosamente.',
    type: RespuestaDetalleReservaNegocioDto,
  })
  @ApiBadRequestResponse({
    description: '400: La reserva no es válida.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  @ApiNotFoundResponse({
    description: '404: Reserva no encontrada.',
  })
  async obtenerDetalle(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    return this.reservasNegocioService.obtenerDetalle(usuario, id);
  }
}
