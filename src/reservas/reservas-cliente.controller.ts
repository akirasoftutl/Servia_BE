import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { CrearReservaDto } from './dto/crear-reserva.dto.js';
import { ListarReservasClienteDto } from './dto/listar-reservas-cliente.dto.js';
import { RespuestaCancelacionClienteDto } from './dto/respuesta-cancelacion-cliente.dto.js';
import { RespuestaDetalleReservaClienteDto } from './dto/respuesta-detalle-reserva-cliente.dto.js';
import { RespuestaReservaCreadaDto } from './dto/respuesta-reserva-creada.dto.js';
import { RespuestaReservasClienteDto } from './dto/respuesta-reserva-cliente.dto.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

@ApiTags('reservas')
@ApiBearerAuth()
@Controller('reservas')
export class ReservasClienteController {
  constructor(
    private readonly reservasClienteService: ReservasClienteService,
  ) {}

  @Get('mias')
  @SoloCliente()
  @ApiOperation({
    summary: 'Ver mis reservas (MVP-19)',
    description:
      'Devuelve únicamente las reservas del cliente del token (RN-45). Por defecto, vista=proximas muestra las Pendientes no vencidas y las Confirmadas con inicio posterior a ahora, de la más cercana a la más lejana; vista=historial muestra las demás (pasadas, Rechazadas, Rechazadas por vencimiento, Canceladas y Completadas), de la más reciente a la más antigua. Una Pendiente con venceEn en el pasado se devuelve como rechazada_vencimiento aunque la tarea de MVP-25 todavía no la haya cambiado (RN-58, D5). Cada reserva incluye folio, estado, inicio y fin en UTC, la copia del servicio guardada en la reserva y el negocio con su nombre leído de negocios/{negocioId}. Paginación por cursor con limite (20 por defecto, máximo 50); un cursor que no sea de una reserva del cliente responde 400.',
  })
  @ApiOkResponse({
    description: 'Reservas del cliente obtenidas exitosamente.',
    type: RespuestaReservasClienteDto,
  })
  @ApiBadRequestResponse({
    description: '400: Vista, límite o cursor inválidos.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  async listarMias(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: ListarReservasClienteDto,
  ): Promise<RespuestaReservasClienteDto> {
    return this.reservasClienteService.listar(usuario, filtro);
  }

  @Get('mias/:id')
  @SoloCliente()
  @ApiOperation({
    summary: 'Ver el detalle de una reserva propia (MVP-20)',
    description:
      'Solo permite consultar reservas del cliente del token (RN-45). Devuelve la copia guardada del servicio, fechas en UTC y datos de contacto del negocio; si el negocio ya no existe, sus textos vienen vacíos. Una Pendiente vencida se devuelve como rechazada_vencimiento (RN-58, D5). El motivo solo se muestra para Rechazada o Cancelada por el negocio; en cualquier otro caso es null.',
  })
  @ApiParam({ name: 'id', description: 'Id de la reserva, sin diagonales.' })
  @ApiOkResponse({
    description: 'Detalle de la reserva del cliente.',
    type: RespuestaDetalleReservaClienteDto,
  })
  @ApiBadRequestResponse({ description: 'La reserva no es válida.' })
  @ApiUnauthorizedResponse({
    description: 'Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: 'La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  @ApiNotFoundResponse({ description: 'Reserva no encontrada.' })
  async obtenerDetalle(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaDetalleReservaClienteDto> {
    return this.reservasClienteService.obtenerDetalle(usuario, id);
  }

  @Patch('mias/:id/cancelar')
  @SoloCliente()
  @ApiOperation({
    summary: 'Cancelar una reserva propia (MVP-21)',
    description:
      'Sin cuerpo. Solo cancela reservas del cliente del token (RN-45). Una Pendiente cuya cita no ha empezado se retira (RN-49); una Confirmada se cancela hasta 24 horas antes de la cita, con el borde de 24 horas exactas incluido (RN-50). Una cita que ya empezó no se cancela. Cancelada, Rechazada, Rechazada por vencimiento (también la Pendiente vencida, RN-58) y Completada responden 409 (RN-53). Guarda estado, canceladaPor=cliente, canceladaEn y actualizadaEn, sin motivo; el horario queda libre en la disponibilidad (RN-41, D2).',
  })
  @ApiParam({ name: 'id', description: 'Id de la reserva, sin diagonales.' })
  @ApiOkResponse({
    description: 'Reserva cancelada.',
    type: RespuestaCancelacionClienteDto,
  })
  @ApiBadRequestResponse({ description: '400: La reserva no es válida.' })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  @ApiNotFoundResponse({
    description: '404: La reserva no existe o es de otro cliente (RN-45).',
  })
  @ApiConflictResponse({
    description:
      '409: La reserva ya no se puede cancelar por su estado, porque la cita ya pasó o por faltar menos de 24 horas (RN-50, RN-53).',
  })
  async cancelar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaCancelacionClienteDto> {
    return this.reservasClienteService.cancelar(usuario, id);
  }

  @Post()
  @SoloCliente()
  @ApiOperation({
    summary: 'Solicitar una reserva (MVP-18)',
    description:
      'Crea la reserva del cliente del token en estado pendiente (RN-55) para el servicio y el inicio elegidos. Dentro de una transacción vuelve a verificar la disponibilidad (RN-31, RN-40): horario del negocio, bloqueos, reservas Pendientes no vencidas y Confirmadas, y que el negocio reciba reservas. Si dos clientes piden el mismo horario a la vez, solo uno lo obtiene y el otro recibe 409. Guarda el folio (SRV-XXXXXX), la copia del servicio (nombre, precio y duración) y venceEn = min(creada + 2 h, inicio) (RN-57), y marca el servicio con tuvoReservas (D6). Desde ese momento el horario sale ocupado en la disponibilidad (RN-41). Los avisos al cliente y al negocio son de MVP-28 y MVP-29.',
  })
  @ApiCreatedResponse({
    description: 'Reserva creada en estado pendiente.',
    type: RespuestaReservaCreadaDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Datos inválidos, inicio en el pasado o fuera de los próximos 30 días.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  @ApiNotFoundResponse({
    description:
      '404: El negocio o el servicio no existe, está inactivo o no está visible.',
  })
  @ApiConflictResponse({
    description:
      '409: El horario ya no está libre, no es un horario válido del negocio o el negocio pausó las reservas.',
  })
  async crear(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: CrearReservaDto,
  ): Promise<RespuestaReservaCreadaDto> {
    return this.reservasClienteService.crear(usuario, dto);
  }
}
