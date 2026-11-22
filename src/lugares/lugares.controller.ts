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
import { DetalleDomicilioDto } from './dto/detalle-domicilio.dto.js';
import { DetalleQueryDto } from './dto/detalle-query.dto.js';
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
      'Consulta Google Places API (New) Autocomplete con resultados solo de México (mx) y en español, y devuelve hasta 5 sugerencias con texto y lugarId opaco. La dirección se sigue guardando como texto (D8): no se devuelven tipos ni coordenadas de Google. Costo: el mismo token de sesión se reutiliza al pedir el detalle del lugar. Hay un límite compartido de 30 peticiones por minuto por negocio. La llave de Google vive solo en la API.',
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

  @Get('detalle')
  @ApiOperation({
    summary:
      'Obtener el domicilio separado por campos de una sugerencia (Servia_BE#96)',
    description:
      'Consulta Google Places Details (New) con el lugarId de una sugerencia y el mismo token de sesión del autocompletar (Google cobra la captura como una sola sesión). Pide los componentes de la dirección y location, y devuelve calle, numeroExterior, colonia, codigoPostal, municipio y estado. Lo que Google no trae sale como cadena vacía y el estado se normaliza a uno de los 32 de México o queda vacío. Devuelve también ubicacion {lat,lng}, o null si faltan coordenadas numéricas finitas (HU-N104, ampliación posterior al MVP de D8 y T13). No se devuelve numeroInterior ni datos crudos de Google. Comparte con el autocompletar el límite de 30 peticiones por minuto por negocio. La llave de Google vive solo en la API.',
  })
  @ApiOkResponse({
    description: 'Domicilio separado por campos.',
    type: DetalleDomicilioDto,
  })
  @ApiBadRequestResponse({
    description: '400: falta lugarId o sesion, o no cumplen el formato.',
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
      '503: Google falló, tardó más de 5 segundos, no encontró el lugar o falta la llave en el servidor. «No se pudo obtener el detalle. Completa la dirección a mano.»',
  })
  async detalle(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() consulta: DetalleQueryDto,
  ): Promise<DetalleDomicilioDto> {
    if (!usuario) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }
    return this.lugaresService.detalle(
      usuario.uid,
      consulta.lugarId,
      consulta.sesion,
    );
  }
}
