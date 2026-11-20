import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
import { CancelarReservaNegocioDto } from './dto/cancelar-reserva-negocio.dto.js';
import { ListarReservasNegocioDto } from './dto/listar-reservas-negocio.dto.js';
import { RespuestaReservasNegocioDto } from './dto/respuesta-reserva-negocio.dto.js';
import { RespuestaDetalleReservaNegocioDto } from './dto/respuesta-detalle-reserva-negocio.dto.js';
import { RechazarReservaDto } from './dto/rechazar-reserva.dto.js';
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

  @Patch('negocio/:id/aceptar')
  @ApiOperation({
    summary: 'Aceptar una solicitud de reserva del negocio (MVP-24)',
    description:
      'Acepta una solicitud de reserva en estado Pendiente si su horario sigue dentro del horario de atención del negocio (RN-61) y no colisiona con bloqueos activos ni con otra reserva confirmada (RN-56). Guarda estado=confirmada y responde 200 con el detalle actualizado de la reserva.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único de la reserva en Firestore',
    example: 'res_123abc',
  })
  @ApiOkResponse({
    description: 'Solicitud de reserva aceptada y confirmada exitosamente.',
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
  @ApiConflictResponse({
    description:
      '409: La solicitud ya venció, no está pendiente, o el horario quedó fuera del horario de atención o ya no está disponible.',
  })
  async aceptar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    return this.reservasNegocioService.aceptar(usuario, id);
  }

  @Patch('negocio/:id/rechazar')
  @ApiOperation({
    summary: 'Rechazar una solicitud de reserva del negocio (MVP-24)',
    description:
      'Rechaza una solicitud de reserva en estado Pendiente indicando un motivo obligatorio (de 20 a 500 caracteres) (RN-56). Guarda estado=rechazada y libera el horario para la disponibilidad del negocio (RN-41). Responde 200 con el detalle actualizado de la reserva.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único de la reserva en Firestore',
    example: 'res_123abc',
  })
  @ApiOkResponse({
    description: 'Solicitud de reserva rechazada exitosamente.',
    type: RespuestaDetalleReservaNegocioDto,
  })
  @ApiBadRequestResponse({
    description: '400: La reserva no es válida o el motivo es inválido.',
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
  @ApiConflictResponse({
    description: '409: La solicitud ya venció o no está en estado pendiente.',
  })
  async rechazar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: RechazarReservaDto,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    return this.reservasNegocioService.rechazar(usuario, id, dto);
  }

  @Patch('negocio/:id/cancelar')
  @ApiOperation({
    summary: 'Cancelar una reserva confirmada del negocio (MVP-26)',
    description:
      'Cancela una reserva confirmada del negocio antes de la cita indicando un motivo obligatorio (de 20 a 500 caracteres) (D4, RN-50). Una solicitud pendiente debe rechazarse y una reserva que ya comenzó o no está confirmada responde 409. Responde 200 con los datos de la reserva cancelada.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único de la reserva en Firestore',
    example: 'res_123abc',
  })
  @ApiOkResponse({
    description: 'Reserva cancelada exitosamente.',
  })
  @ApiBadRequestResponse({
    description: '400: La reserva no es válida o el motivo es inválido.',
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
  @ApiConflictResponse({
    description: '409: La reserva no está confirmada o la cita ya comenzó.',
  })
  async cancelar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: CancelarReservaNegocioDto,
  ) {
    return this.reservasNegocioService.cancelar(usuario, id, dto);
  }

  @Patch('negocio/:id/completar')
  @ApiOperation({
    summary: 'Marcar una reserva como completada (MVP-27)',
    description:
      'Sin cuerpo. Solo el negocio dueño puede completar una Confirmada con inicio <= ahora (RN-46, RN-51). En una transacción guarda estado=completada, completadaEn y actualizadaEn, sin motivo. Usa el estado efectivo: una Pendiente vencida se considera rechazada_vencimiento. Una Completada queda cerrada y no se modifica (RN-54). Devuelve el detalle actualizado.',
  })
  @ApiParam({ name: 'id', description: 'Id de la reserva, sin diagonales.' })
  @ApiOkResponse({
    description: 'Reserva completada.',
    type: RespuestaDetalleReservaNegocioDto,
  })
  @ApiBadRequestResponse({ description: '400: La reserva no es válida.' })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  @ApiNotFoundResponse({
    description:
      '404: La reserva no existe. Misma respuesta si es de otro negocio (RN-46).',
  })
  @ApiConflictResponse({
    description:
      '409: La cita todavía no empieza; solo puedes marcar como completada una reserva cuando ya comenzó. / Esta reserva no se puede marcar como completada porque está <estado>.',
  })
  async completar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaDetalleReservaNegocioDto> {
    return this.reservasNegocioService.completar(usuario, id);
  }
}
