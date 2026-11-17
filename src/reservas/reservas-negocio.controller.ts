import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { CancelarReservaNegocioDto } from './dto/cancelar-reserva-negocio.dto.js';
import { ListarReservasNegocioDto } from './dto/listar-reservas-negocio.dto.js';
import { RespuestaReservasNegocioDto, ReservaNegocioDto } from './dto/respuesta-reserva-negocio.dto.js';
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
    description: 'Devuelve las reservas del negocio...',
  })
  @ApiOkResponse({
    description: 'Reservas del negocio obtenidas exitosamente.',
    type: RespuestaReservasNegocioDto,
  })
  async listarNegocio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: ListarReservasNegocioDto,
  ): Promise<RespuestaReservasNegocioDto> {
    return this.reservasNegocioService.listar(usuario, filtro);
  }

  // --- ESTA ES LA RUTA QUE FALTA ---
  @Get('negocio/:id')
  @ApiOperation({
    summary: 'Ver el detalle de una reserva (MVP-23)',
    description: 'Devuelve los datos completos de una reserva específica del negocio del token.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID de la reserva',
  })
  @ApiOkResponse({
    description: 'Detalle de la reserva obtenido exitosamente.',
    type: ReservaNegocioDto,
  })
  @ApiNotFoundResponse({
    description: '404: La reserva no existe o no pertenece al negocio.',
  })
  async obtenerDetalle(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<ReservaNegocioDto> {
    return this.reservasNegocioService.obtenerDetalle(usuario, id);
  }
    @Patch('negocio/:id/cancelar')
  @ApiOperation({
    summary: 'Cancelar una reserva confirmada (MVP-26)',
    description: 'Permite al negocio cancelar una reserva confirmada antes de la cita, indicando un motivo (D4, RN-50).',
  })
  @ApiParam({ name: 'id', description: 'ID de la reserva' })
  @ApiOkResponse({ description: 'Reserva cancelada exitosamente.' })
  @ApiNotFoundResponse({ description: '404: La reserva no existe o no pertenece al negocio.' })
  async cancelar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: CancelarReservaNegocioDto,
  ) {
    return this.reservasNegocioService.cancelar(usuario, id, dto);
  }
}