import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ActualizarPerfilClienteDto } from './dto/actualizar-perfil-cliente.dto.js';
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

  @Patch('yo')
  @ApiOperation({
    summary: 'Editar mi perfil de cliente',
    description:
      'Cambia nombre, teléfono y correo (todos opcionales) con las validaciones del registro. Si el correo cambia, se cambia primero en Firebase Authentication y después en usuarios/{uid} con actualizadoEn; si falla Firestore, se revierte el correo en Authentication. Un correo que ya usa otra cuenta, de cliente o de negocio, responde 409 sin cambiar nada (MVP-05, RN-02, RN-04, RN-09, D10).',
  })
  @ApiOkResponse({
    description: 'Perfil actualizado.',
    type: RespuestaPerfilClienteDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Cuerpo vacío o datos inválidos (teléfono de 10 dígitos, correo con formato válido, nombre de 2 a 100 caracteres).',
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
  @ApiConflictResponse({
    description:
      '409: El correo ya está registrado en otra cuenta (RN-02, D10).',
  })
  async actualizarPerfil(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: ActualizarPerfilClienteDto,
  ): Promise<RespuestaPerfilClienteDto> {
    return this.usuariosService.actualizarPerfil(usuario.uid, dto);
  }
}
