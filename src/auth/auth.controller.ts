import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { AuthService } from './auth.service.js';
import { RegistroNegocioDto } from './dto/registro-negocio.dto.js';
import { RespuestaRegistroNegocioDto } from './dto/respuesta-registro-negocio.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Publico()
  @Post('registro/negocio')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Registrar una nueva cuenta de negocio',
    description:
      'Crea la cuenta de usuario en Firebase Authentication con reclamo personalizado tipo: negocio y sus documentos en Firestore con perfilCompleto: false (MVP-02, RN-02, RN-05, RN-09, RN-10).',
  })
  @ApiCreatedResponse({
    description: 'Cuenta de negocio creada exitosamente.',
    type: RespuestaRegistroNegocioDto,
  })
  @ApiConflictResponse({
    description:
      '409: El correo electrónico ya está registrado en otra cuenta (RN-02).',
  })
  @ApiBadRequestResponse({
    description:
      '400: Datos del formulario incompletos o con formato inválido.',
  })
  async registrarNegocio(
    @Body() dto: RegistroNegocioDto,
  ): Promise<RespuestaRegistroNegocioDto> {
    return this.authService.registrarNegocio(dto);
  }
}
