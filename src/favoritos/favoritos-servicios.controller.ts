import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { RespuestaFavoritosServiciosDto } from './dto/respuesta-favoritos-servicios.dto.js';
import {
  MAX_FAVORITOS_SERVICIOS,
  MENSAJE_FAVORITOS_SERVICIOS_LLENOS,
  MENSAJE_SERVICIO_NO_DISPONIBLE,
} from './favoritos.constantes.js';
import { FavoritosServiciosService } from './favoritos-servicios.service.js';

@ApiTags('favoritos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Falta el token de sesión o no es válido.',
})
@ApiForbiddenResponse({
  description: 'Solo las cuentas de cliente pueden usar los favoritos.',
})
@SoloCliente()
@Controller('favoritos/servicios')
export class FavoritosServiciosController {
  constructor(private readonly favoritos: FavoritosServiciosService) {}

  @Get()
  @ApiOperation({
    summary:
      'Consultar mis servicios favoritos, el más reciente primero (HU-C84, RN-46). Omite los inactivos y los de negocios no visibles.',
  })
  @ApiOkResponse({ type: RespuestaFavoritosServiciosDto })
  listar(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaFavoritosServiciosDto> {
    return this.favoritos.listar(usuario.uid);
  }

  @Put(':negocioId/:servicioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Guardar un servicio como favorito (HU-C84). Es idempotente: repetirlo no duplica ni cambia la fecha.',
  })
  @ApiParam({ name: 'negocioId', description: 'Id del negocio visible.' })
  @ApiParam({ name: 'servicioId', description: 'Id del servicio activo.' })
  @ApiNoContentResponse({ description: 'Favorito guardado (o ya lo estaba).' })
  @ApiNotFoundResponse({
    description: `404: «${MENSAJE_SERVICIO_NO_DISPONIBLE}» si el servicio no existe o está inactivo, su negocio no es visible o los ids son inválidos.`,
  })
  @ApiConflictResponse({
    description: `409: «${MENSAJE_FAVORITOS_SERVICIOS_LLENOS}» (tope de ${MAX_FAVORITOS_SERVICIOS}, por confirmar con el PO). Repetir uno ya guardado sigue dando 204.`,
  })
  async agregar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('negocioId') negocioId: string,
    @Param('servicioId') servicioId: string,
  ): Promise<void> {
    await this.favoritos.agregar(usuario.uid, negocioId, servicioId);
  }

  @Delete(':negocioId/:servicioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Quitar un servicio de mis favoritos (HU-C84). Responde 204 aunque no estuviera guardado.',
  })
  @ApiParam({ name: 'negocioId', description: 'Id del negocio.' })
  @ApiParam({ name: 'servicioId', description: 'Id del servicio.' })
  @ApiNoContentResponse({ description: 'El servicio ya no es favorito.' })
  async quitar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('negocioId') negocioId: string,
    @Param('servicioId') servicioId: string,
  ): Promise<void> {
    await this.favoritos.quitar(usuario.uid, negocioId, servicioId);
  }
}
