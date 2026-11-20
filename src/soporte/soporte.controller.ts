import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { CrearReporteDto } from './crear-reporte.dto.js';
import { ReporteDto } from './reporte.dto.js';
import {
  LIMITE_REPORTES_MIOS,
  LIMITE_REPORTES_POR_DIA,
  LIMITE_REPORTES_POR_HORA,
  MENSAJE_LIMITE_REPORTES,
} from './soporte.constantes.js';
import { SoporteService } from './soporte.service.js';

@ApiTags('soporte')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Falta el token de sesión o no es válido.',
})
@ApiForbiddenResponse({
  description: 'Cuenta desactivada o sin tipo registrado.',
})
@Controller('soporte/reportes')
export class SoporteController {
  constructor(private readonly soporte: SoporteService) {}

  @Post()
  @ApiOperation({
    summary:
      'Reportar un problema (HU-N117). El uid y tipo salen de la sesión.',
  })
  @ApiCreatedResponse({ type: ReporteDto })
  @ApiBadRequestResponse({
    description:
      'Asunto de 5 a 100 y descripción de 20 a 1000 caracteres; no admite campos adicionales.',
  })
  @ApiTooManyRequestsResponse({
    description: `429: Superado el límite de ${LIMITE_REPORTES_POR_HORA} reportes por hora o ${LIMITE_REPORTES_POR_DIA} por día. «${MENSAJE_LIMITE_REPORTES}»`,
  })
  crear(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: CrearReporteDto,
  ) {
    return this.soporte.crear(usuario, dto);
  }

  @Get('mios')
  @ApiOperation({
    summary: `Consultar mis últimos ${LIMITE_REPORTES_MIOS} reportes, más recientes primero (HU-N118, RN-46).`,
  })
  @ApiOkResponse({ type: ReporteDto, isArray: true })
  mios(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.soporte.mios(usuario);
  }
}
