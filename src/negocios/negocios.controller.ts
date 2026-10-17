import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Put,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { ActualizarServicioDto } from './dto/actualizar-servicio.dto.js';
import { CambiarEstadoServicioDto } from './dto/cambiar-estado-servicio.dto.js';
import { RespuestaEstadoServicioDto } from './dto/respuesta-estado-servicio.dto.js';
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

  @Get('mio/servicios/:id')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Consultar un servicio del negocio propio',
    description:
      'Devuelve los datos de un servicio específico del negocio del token para llenar el formulario de edición (RN-06, RN-07, RN-15).',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio en la subcolección',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Servicio obtenido exitosamente.',
    type: RespuestaServicioDto,
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async obtenerServicioMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaServicioDto> {
    return this.negociosService.obtenerServicioMio(usuario, id);
  }

  @Put('mio/servicios/:id')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Editar un servicio del negocio propio',
    description:
      'Edita nombre, descripción (RN-18), precio (RN-19) y duracionMin (RN-20). Si el servicio está activo y cambia el nombre, recalcula palabrasClave del negocio. No modifica reservas existentes (RN-22).',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Servicio actualizado exitosamente.',
    type: RespuestaServicioDto,
  })
  @ApiBadRequestResponse({
    description: '400: Datos del servicio inválidos.',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async actualizarServicioMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: ActualizarServicioDto,
  ): Promise<RespuestaServicioDto> {
    return this.negociosService.actualizarServicioMio(usuario, id, dto);
  }

  @Patch('mio/servicios/:id/estado')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Activar o desactivar un servicio del negocio propio',
    description:
      'Activa o desactiva el servicio (RN-16, RN-21, RN-24). En la misma transacción actualiza serviciosActivos, visible y palabrasClave del negocio (RN-11). La respuesta incluye serviciosActivos y visible.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Estado del servicio actualizado exitosamente.',
    type: RespuestaEstadoServicioDto,
  })
  @ApiBadRequestResponse({
    description: '400: El campo activo debe ser booleano.',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async cambiarEstadoServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: CambiarEstadoServicioDto,
  ): Promise<RespuestaEstadoServicioDto> {
    return this.negociosService.cambiarEstadoServicio(usuario, id, dto);
  }

  @Delete('mio/servicios/:id')
  @SoloNegocio()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Eliminar un servicio del negocio propio',
    description:
      'Elimina un servicio si nunca tuvo reservas (tuvoReservas: false, RN-23, D6). Si tuvo reservas, responde 409 y no borra nada. En la misma transacción actualiza serviciosActivos, visible y palabrasClave del negocio (RN-11). Incluye encabezados X-Servicios-Activos y X-Visible.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiNoContentResponse({
    description: '204: Servicio eliminado exitosamente.',
  })
  @ApiConflictResponse({
    description:
      '409: Este servicio ya tuvo reservas. Desactívalo en lugar de eliminarlo (RN-23, D6).',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async eliminarServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { serviciosActivos, visible } =
      await this.negociosService.eliminarServicio(usuario, id);
    res.setHeader('X-Servicios-Activos', String(serviciosActivos));
    res.setHeader('X-Visible', String(visible));
  }
}
