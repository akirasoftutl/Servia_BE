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
import { RespuestaFavoritosNegociosDto } from './dto/respuesta-favoritos.dto.js';
import {
  MAX_FAVORITOS_NEGOCIOS,
  MENSAJE_FAVORITOS_LLENOS,
  MENSAJE_NEGOCIO_NO_DISPONIBLE,
} from './favoritos.constantes.js';
import { FavoritosService } from './favoritos.service.js';

@ApiTags('favoritos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Falta el token de sesión o no es válido.',
})
@ApiForbiddenResponse({
  description: 'Solo las cuentas de cliente pueden usar los favoritos.',
})
@SoloCliente()
@Controller('favoritos/negocios')
export class FavoritosController {
  constructor(private readonly favoritos: FavoritosService) {}

  @Get()
  @ApiOperation({
    summary:
      'Consultar mis negocios favoritos, el más reciente primero (HU-C82, RN-46). Omite los que ya no están visibles.',
  })
  @ApiOkResponse({ type: RespuestaFavoritosNegociosDto })
  listar(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaFavoritosNegociosDto> {
    return this.favoritos.listar(usuario.uid);
  }

  @Put(':negocioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Guardar un negocio como favorito (HU-C81). Es idempotente: repetirlo no duplica ni cambia la fecha.',
  })
  @ApiParam({ name: 'negocioId', description: 'Id del negocio visible.' })
  @ApiNoContentResponse({ description: 'Favorito guardado (o ya lo estaba).' })
  @ApiNotFoundResponse({
    description: `404: «${MENSAJE_NEGOCIO_NO_DISPONIBLE}» si el negocio no existe, no es visible o el id es inválido.`,
  })
  @ApiConflictResponse({
    description: `409: «${MENSAJE_FAVORITOS_LLENOS}» (tope de ${MAX_FAVORITOS_NEGOCIOS}, por confirmar con el PO). Repetir uno ya guardado sigue dando 204.`,
  })
  async agregar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('negocioId') negocioId: string,
  ): Promise<void> {
    await this.favoritos.agregar(usuario.uid, negocioId);
  }

  @Delete(':negocioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Quitar un negocio de mis favoritos (HU-C83). Responde 204 aunque no estuviera guardado.',
  })
  @ApiParam({ name: 'negocioId', description: 'Id del negocio.' })
  @ApiNoContentResponse({ description: 'El negocio ya no es favorito.' })
  async quitar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('negocioId') negocioId: string,
  ): Promise<void> {
    await this.favoritos.quitar(usuario.uid, negocioId);
  }
}
