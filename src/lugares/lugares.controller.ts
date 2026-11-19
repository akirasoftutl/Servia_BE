import { Controller, Get, Query, UnauthorizedException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { AutocompletarQueryDto } from './dto/autocompletar-query.dto.js';
import { SugerenciaDomicilioDto } from './dto/sugerencia-domicilio.dto.js';
import { LugaresService } from './lugares.service.js';

@ApiTags('lugares')
@ApiBearerAuth()
@SoloNegocio()
@Controller('lugares')
export class LugaresController {
  constructor(private readonly lugaresService: LugaresService) {}

  @Get('autocompletar')
  @ApiOperation({
    summary: 'Sugerir domicilios mientras el negocio escribe (Servia_BE#61)',
    description:
      'Consulta Google Places API (New) Autocomplete con resultados solo de México (mx) y en español, y devuelve hasta 5 sugerencias en texto. La dirección se sigue guardando como texto (D8): no se devuelven IDs, tipos ni coordenadas de Google. Costo: cada petición se manda a Google y puede cobrarse por separado aunque lleve el token de sesión, porque no se pide el detalle del lugar; por eso hay un límite de 30 peticiones por minuto por negocio. La llave de Google vive solo en la API.',
  })
  @ApiOkResponse({
    description: 'Hasta 5 sugerencias de domicilio en texto.',
    type: SugerenciaDomicilioDto,
    isArray: true,
  })
  @ApiBadRequestResponse({
    description:
      '400: q tiene menos de 3 o más de 100 caracteres (sin contar espacios al inicio y al final), o falta sesion.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  @ApiTooManyRequestsResponse({
    description:
      '429: El negocio pasó el límite de 30 peticiones por minuto. Debe esperar a que termine el minuto.',
  })
  @ApiServiceUnavailableResponse({
    description:
      '503: Google falló, tardó más de 5 segundos o falta la llave en el servidor. «No se pudieron obtener sugerencias. Escribe la dirección a mano.»',
  })
  async autocompletar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() consulta: AutocompletarQueryDto,
  ): Promise<SugerenciaDomicilioDto[]> {
    if (!usuario) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    return this.lugaresService.autocompletar(
      usuario.uid,
      consulta.q,
      consulta.sesion,
    );
  }
}
