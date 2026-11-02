import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { CrearReservaDto } from './dto/crear-reserva.dto.js';
import { RespuestaReservaCreadaDto } from './dto/respuesta-reserva-creada.dto.js';
import { ReservasClienteService } from './reservas-cliente.service.js';

@ApiTags('reservas')
@ApiBearerAuth()
@Controller('reservas')
export class ReservasClienteController {
  constructor(
    private readonly reservasClienteService: ReservasClienteService,
  ) {}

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
