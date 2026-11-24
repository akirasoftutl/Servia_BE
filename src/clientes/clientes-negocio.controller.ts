import { Controller, Get, Param, Query } from '@nestjs/common';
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
import { ClientesNegocioService } from './clientes-negocio.service.js';
import {
  ListarClientesNegocioDto,
  ListarHistorialClienteDto,
} from './dto/listar-clientes-negocio.dto.js';
import {
  RespuestaClientesNegocioDto,
  RespuestaHistorialClienteDto,
} from './dto/respuesta-clientes-negocio.dto.js';

@ApiTags('clientes del negocio')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: '401: Falta el token de sesión o es inválido.',
})
@ApiForbiddenResponse({
  description: '403: La cuenta debe ser de negocio (RN-07).',
})
@SoloNegocio()
@Controller('negocios')
export class ClientesNegocioController {
  constructor(private readonly clientes: ClientesNegocioService) {}

  @Get('mio/clientes')
  @ApiOperation({
    summary: 'Listar los clientes de mi negocio (HU-N62, T14)',
    description:
      'Solo clientes que reservaron con el negocio del token (RN-46). Orden por ultimaReserva descendente y clienteUid ascendente. Contacto actual aun si la cuenta está desactivada; documento borrado (el cliente eliminó su cuenta, HU-C14): nombre «Cliente eliminado» y contacto null. Consulta proyectada y contactos en lote, máximo 5000 reservas. Completadas vale 0 hasta BE#88; canceladas solo cuenta Canceladas y ultimaReserva puede ser futura.',
  })
  @ApiOkResponse({ type: RespuestaClientesNegocioDto })
  @ApiBadRequestResponse({
    description:
      '400: Límite, búsqueda o cursor inválido, cursor de otro negocio o más de 5000 reservas.',
  })
  listar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: ListarClientesNegocioDto,
  ): Promise<RespuestaClientesNegocioDto> {
    return this.clientes.listar(usuario, filtro);
  }

  @Get('mio/clientes/:clienteUid/reservas')
  @ApiOperation({
    summary: 'Consultar el historial del cliente con mi negocio (HU-N64)',
    description:
      'Incluye contacto y totales del cliente sin aplicar el filtro de estado a los totales. Reservas por inicio descendente, desempate por id descendente. Estado efectivo (RN-48, RN-58), sin esperar a la tarea de vencimiento. Cliente válido sin reservas en el estado pedido devuelve items vacío.',
  })
  @ApiParam({
    name: 'clienteUid',
    description: 'UID del cliente que reservó con este negocio.',
  })
  @ApiOkResponse({ type: RespuestaHistorialClienteDto })
  @ApiNotFoundResponse({
    description:
      '404: El cliente no existe en tu negocio. Misma respuesta para UID inválido, inexistente o ajeno (RN-46).',
  })
  @ApiBadRequestResponse({
    description:
      '400: Límite, estado o cursor inválido; cursor de otro negocio o cliente, o más de 5000 reservas del cliente.',
  })
  historial(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('clienteUid') clienteUid: string,
    @Query() filtro: ListarHistorialClienteDto,
  ): Promise<RespuestaHistorialClienteDto> {
    return this.clientes.historial(usuario, clienteUid, filtro);
  }
}
