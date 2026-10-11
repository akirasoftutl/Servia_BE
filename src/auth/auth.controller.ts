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
import { RegistroClienteDto } from './dto/registro-cliente.dto.js';
import { RespuestaRegistroClienteDto } from './dto/respuesta-registro-cliente.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Publico()
  @Post('registro/cliente')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Registrar una nueva cuenta de cliente',
    description:
      'Crea la cuenta de usuario en Firebase Authentication con reclamo personalizado tipo: cliente y guarda su documento en Firestore usuarios/{uid} (MVP-01, RN-01, RN-02, RN-09).',
  })
  @ApiCreatedResponse({
    description: 'Cuenta de cliente creada exitosamente.',
    type: RespuestaRegistroClienteDto,
  })
  @ApiConflictResponse({
    description:
      '409: El correo electrónico ya está registrado en otra cuenta (RN-02).',
  })
  @ApiBadRequestResponse({
    description:
      '400: Datos del formulario incompletos o con formato inválido.',
  })
  async registrarCliente(
    @Body() dto: RegistroClienteDto,
  ): Promise<RespuestaRegistroClienteDto> {
    return this.authService.registrarCliente(dto);
  }
}
