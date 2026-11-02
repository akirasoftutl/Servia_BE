import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { RespuestaPerfilClienteDto } from './dto/respuesta-perfil-cliente.dto.js';
import { UsuariosService } from './usuarios.service.js';

// Perfil del cliente con sesión iniciada (MVP-05). Solo cuentas de cliente (RN-09);
// el uid sale siempre del token, nunca de la URL ni del cuerpo (RN-04).
@ApiTags('usuarios')
@ApiBearerAuth()
@SoloCliente()
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuariosService: UsuariosService) {}

  @Get('yo')
  @ApiOperation({
    summary: 'Consultar mi perfil de cliente',
    description:
      'Devuelve nombre, correo y teléfono del documento usuarios/{uid} del token (MVP-05, RN-04, RN-09).',
  })
  @ApiOkResponse({
    description: 'Perfil del cliente.',
    type: RespuestaPerfilClienteDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta el token, o no es válido o ya venció.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta es de negocio (RN-09) o está desactivada (RN-08).',
  })
  @ApiNotFoundResponse({
    description: '404: La cuenta no tiene un perfil registrado.',
  })
  async obtenerPerfil(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaPerfilClienteDto> {
    return this.usuariosService.obtenerPerfil(usuario.uid);
  }
}
