import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Publico, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { AuthService } from './auth.service.js';
import { RegistroClienteDto } from './dto/registro-cliente.dto.js';
import { RegistroNegocioDto } from './dto/registro-negocio.dto.js';
import { RespuestaRegistroClienteDto } from './dto/respuesta-registro-cliente.dto.js';
import { RespuestaRegistroNegocioDto } from './dto/respuesta-registro-negocio.dto.js';
import { RespuestaNegocioGoogleDto } from './dto/respuesta-negocio-google.dto.js';
import { RespuestaYoDto } from './dto/respuesta-yo.dto.js';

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

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Preparar el perfil de cliente de una cuenta de Google',
    description:
      'Crea usuarios/{uid} y el claim tipo: cliente la primera vez que una cuenta de Google entra a la app. El nombre y el correo se toman del ID token ya verificado, no del cuerpo de la petición.',
  })
  @ApiOkResponse({
    description: 'Perfil listo para usar.',
    type: RespuestaYoDto,
  })
  @ApiForbiddenResponse({
    description: '403: El proveedor no es Google o la cuenta no es de cliente.',
  })
  async asegurarPerfilGoogle(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaYoDto> {
    return this.authService.asegurarPerfilGoogle(usuario);
  }

  @Post('google/negocio')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registrar o iniciar sesión de un negocio con Google',
    description:
      'Sin cuerpo. La primera vez crea usuarios/{uid}, negocios/{uid} (perfilCompleto: false, visible: false) y el claim tipo: negocio, con el nombre de la cuenta de Google como nombre provisional del negocio. Las siguientes veces devuelve el mismo perfil sin tocar datos. Todo sale del ID token ya verificado (MVP-02, RN-08, RN-09, RN-10).',
  })
  @ApiOkResponse({
    description:
      'Perfil del negocio. nuevaCuenta indica si esta llamada lo creó.',
    type: RespuestaNegocioGoogleDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta el token, o no es válido o ya venció.',
  })
  @ApiForbiddenResponse({
    description:
      '403: El proveedor no es Google, falta el correo o no está verificado, la cuenta ya es de cliente o está desactivada (RN-08).',
  })
  async asegurarNegocioGoogle(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaNegocioGoogleDto> {
    return this.authService.asegurarNegocioGoogle(usuario);
  }

  @Get('yo')
  @ApiOperation({
    summary: 'Obtener los datos del usuario autenticado',
    description:
      'Devuelve uid, nombre, correo y tipo de la cuenta del token. Si la cuenta es de negocio, incluye el id de su negocio. La cuenta desactivada responde 403 (RN-08).',
  })
  @ApiOkResponse({
    description: 'Datos del usuario autenticado.',
    type: RespuestaYoDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta el token, o no es válido o ya venció.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta está desactivada (RN-08).',
  })
  async obtenerYo(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaYoDto> {
    return this.authService.obtenerYo(usuario);
  }
}
