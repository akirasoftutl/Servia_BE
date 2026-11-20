import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { CrearReporteDto } from './crear-reporte.dto.js';
import { ReporteDto } from './reporte.dto.js';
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
  crear(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: CrearReporteDto,
  ) {
    return this.soporte.crear(usuario, dto);
  }

  @Get('mios')
  @ApiOperation({
    summary: 'Consultar mis reportes, más recientes primero (HU-N118, RN-46).',
  })
  @ApiOkResponse({ type: ReporteDto, isArray: true })
  mios(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.soporte.mios(usuario);
  }
}
