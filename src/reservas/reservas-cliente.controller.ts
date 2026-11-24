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
  getSchemaPath,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from '../negocios/dto/respuesta-disponibilidad.dto.js';
import { CrearReservaDto } from './dto/crear-reserva.dto.js';
import { DisponibilidadReprogramacionQueryDto } from './dto/disponibilidad-reprogramacion-query.dto.js';
import { ListarReservasClienteDto } from './dto/listar-reservas-cliente.dto.js';
import { ReprogramarReservaDto } from './dto/reprogramar-reserva.dto.js';
import { RespuestaCancelacionClienteDto } from './dto/respuesta-cancelacion-cliente.dto.js';
import { RespuestaDetalleReservaClienteDto } from './dto/respuesta-detalle-reserva-cliente.dto.js';
import { RespuestaReprogramacionDto } from './dto/respuesta-reprogramacion.dto.js';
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
      'Solo permite consultar reservas del cliente del token (RN-45). Devuelve la copia guardada del servicio, fechas en UTC y datos de contacto del negocio; si el negocio ya no existe, sus textos vienen vacíos. Una Pendiente vencida se devuelve como rechazada_vencimiento (RN-58, D5). El motivo solo se muestra para Rechazada o Cancelada por el negocio; en cualquier otro caso es null. Además informa reprogramable, reprogramableHasta y motivoNoReprogramable (HU-C74), con la misma regla (T18) que aplica PATCH /reservas/mias/:id/reprogramar: Pendiente no vencida antes de la cita o Confirmada hasta 24 horas antes de la cita.',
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

  @Get('mias/:id/disponibilidad')
  @SoloCliente()
  @ApiOperation({
    summary: 'Disponibilidad para reprogramar una reserva propia (HU-C72)',
    description:
      'Solo para el dueño de la reserva (RN-45; 404 si es ajena o inexistente). Devuelve la misma forma que la disponibilidad pública del negocio: sin `fecha`, los próximos 30 días como { fecha, disponible }; con `fecha` (AAAA-MM-DD), los inicios de ese día cada 30 minutos como { hora, disponible }. No cuenta la propia reserva como ocupada, para que se pueda ver el horario al que se quiere mover. `servicioId` es opcional: por omisión se usa el servicio guardado en la reserva y siempre debe ser un servicio activo del mismo negocio (RN-16, RN-21). La ruta pública no cambia.',
  })
  @ApiParam({ name: 'id', description: 'Id de la reserva, sin diagonales.' })
  @ApiOkResponse({
    description:
      'Disponibilidad obtenida. La forma depende de si se envió `fecha`: lista de días o lista de horas.',
    schema: {
      oneOf: [
        {
          type: 'array',
          items: { $ref: getSchemaPath(DiaDisponibilidadDto) },
        },
        {
          type: 'array',
          items: { $ref: getSchemaPath(HoraDisponibilidadDto) },
        },
      ],
    },
  })
  @ApiBadRequestResponse({
    description: '400: La reserva o la fecha no son válidas.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  @ApiNotFoundResponse({
    description:
      '404: La reserva no existe o es de otro cliente (RN-45), o el servicio no existe o está inactivo (RN-16, RN-21).',
  })
  async consultarDisponibilidad(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Query() query: DisponibilidadReprogramacionQueryDto,
  ): Promise<DiaDisponibilidadDto[] | HoraDisponibilidadDto[]> {
    return this.reservasClienteService.consultarDisponibilidad(
      usuario,
      id,
      query,
    );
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

  @Patch('mias/:id/reprogramar')
  @SoloCliente()
  @ApiOperation({
    summary: 'Reprogramar una reserva propia (HU-C71 a HU-C73)',
    description:
      'Mueve una reserva del cliente del token a otra fecha/hora (y, opcionalmente, a otro servicio activo del mismo negocio) en vez de cancelarla y pedir otra. El cliente y el negocio salen de la reserva guardada, nunca del cuerpo (RN-03, RN-35, RN-45, RN-46). Regla T18 (confirmada por el PO): se puede cambiar una reserva Pendiente no vencida antes de la cita o una Confirmada hasta 24 horas antes de la cita (borde incluido); Cancelada, Rechazada, vencida, Completada o con la cita ya empezada responden 409. Si la petición no cambia fecha, hora ni servicio responde 400. La reserva queda Pendiente (una Confirmada vuelve a Pendiente) y su horario anterior se libera (D2, RN-41). Relee la reserva y vuelve a comprobar la disponibilidad dentro de una transacción de Firestore (RN-31, RN-40): horario, bloqueos y traslapes, sin contar la propia reserva para permitir moverla 30 minutos. Guarda nueva copia del servicio si cambió (MVP-09, D6), inicio, fin, estado pendiente, venceEn (una Confirmada que pasa a Pendiente: min(ahora + 2 h, nuevo inicio); una Pendiente conserva su venceEn original, acotado al nuevo inicio, y nunca se alarga; D5, RN-57, confirmado por el PO), actualizadaEn y reprogramadaEn; no toca motivo, canceladaPor ni folio. Después avisa al negocio (HU-N69) sin que un fallo del aviso cambie la respuesta.',
  })
  @ApiParam({ name: 'id', description: 'Id de la reserva, sin diagonales.' })
  @ApiOkResponse({
    description: 'Reserva reprogramada; vuelve a estar pendiente de respuesta.',
    type: RespuestaReprogramacionDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Datos inválidos, inicio en el pasado o fuera de los próximos 30 días, o inicio y servicio sin cambios.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo cliente (RN-09).',
  })
  @ApiNotFoundResponse({
    description:
      '404: La reserva no existe o es de otro cliente (RN-45, devuelve "La reserva no existe."), o el servicio no existe, está inactivo o es de otro negocio (RN-16, RN-21).',
  })
  @ApiConflictResponse({
    description:
      '409: La regla de reprogramación no lo permite por estado o tiempo, o el nuevo horario ya no está libre.',
  })
  async reprogramar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: ReprogramarReservaDto,
  ): Promise<RespuestaReprogramacionDto> {
    return this.reservasClienteService.reprogramar(usuario, id, dto);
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
