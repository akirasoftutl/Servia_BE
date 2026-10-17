import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { FiltroServiciosDto } from './dto/filtro-servicios.dto.js';
import { RespuestaPerfilDto } from './dto/respuesta-perfil.dto.js';
import { RespuestaServicioDto } from './dto/respuesta-servicio.dto.js';
import { NegociosService } from './negocios.service.js';

@ApiTags('negocios')
@ApiBearerAuth()
@Controller('negocios')
export class NegociosController {
  constructor(private readonly negociosService: NegociosService) {}

  @Get('mio')
  @ApiOperation({
    summary: 'Consultar el perfil del negocio propio',
    description:
      'Devuelve el perfil del negocio de la cuenta autenticada con su estado de perfilCompleto y la lista de campos que faltan (RN-06, RN-07, RN-10).',
  })
  @ApiOkResponse({
    description: 'Perfil del negocio obtenido exitosamente.',
    type: RespuestaPerfilDto,
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio o intenta acceder a otro negocio.',
  })
  async obtenerPerfilMio(
    @UsuarioActual() usuario?: UsuarioAutenticado,
  ): Promise<RespuestaPerfilDto> {
    return this.negociosService.obtenerPerfilMio(usuario);
  }

  @Put('mio')
  @ApiOperation({
    summary: 'Actualizar el perfil del negocio propio',
    description:
      'Actualiza campos del perfil, valida que la categoría exista, normaliza palabras clave y recalcula perfilCompleto (RN-06, RN-07, RN-10).',
  })
  @ApiOkResponse({
    description: 'Perfil del negocio actualizado exitosamente.',
    type: RespuestaPerfilDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Campos con formato inválido o la categoría indicada no existe en el catálogo.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio o intenta modificar otro negocio.',
  })
  async actualizarPerfilMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: ActualizarPerfilDto,
  ): Promise<RespuestaPerfilDto> {
    return this.negociosService.actualizarPerfilMio(usuario, dto);
  }

  @Get('mio/servicios')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Listar los servicios del negocio propio',
    description:
      'Devuelve la lista de servicios del negocio de la cuenta actual ordenados por nombre alfabéticamente (RN-06, RN-07). Permite filtrar por estado (activos o inactivos).',
  })
  @ApiOkResponse({
    description: 'Lista de servicios obtenida exitosamente.',
    type: [RespuestaServicioDto],
  })
  @ApiBadRequestResponse({
    description:
      '400: Filtro de estado inválido (solo se permite "activos" o "inactivos").',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async listarMisServicios(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: FiltroServiciosDto,
  ): Promise<RespuestaServicioDto[]> {
    return this.negociosService.listarMisServicios(usuario, filtro);
  }
}
