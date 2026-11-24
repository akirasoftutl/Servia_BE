import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloCliente, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FiltroFotoDemasiadoGrande } from '../comun/imagenes/foto-demasiado-grande.filter.js';
import {
  MAX_FOTO_BYTES,
  type ArchivoSubido,
} from '../comun/imagenes/fotos-imagen.util.js';
import { FotoDto } from '../negocios/dto/fotos.dto.js';
import { ActualizarPerfilClienteDto } from './dto/actualizar-perfil-cliente.dto.js';
import { RespuestaPerfilClienteDto } from './dto/respuesta-perfil-cliente.dto.js';
import { FotoPerfilService } from './foto-perfil.service.js';
import { UsuariosService } from './usuarios.service.js';

// Perfil del cliente con sesión iniciada (MVP-05). Solo cuentas de cliente (RN-09);
// el uid sale siempre del token, nunca de la URL ni del cuerpo (RN-04).
@ApiTags('usuarios')
@ApiBearerAuth()
@SoloCliente()
@Controller('usuarios')
export class UsuariosController {
  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly fotoPerfilService: FotoPerfilService,
  ) {}

  @Get('yo')
  @ApiOperation({
    summary: 'Consultar mi perfil de cliente',
    description:
      'Devuelve nombre, correo, teléfono y foto (o null) del documento usuarios/{uid} del token (MVP-05, HU-C11, RN-04, RN-09).',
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

  @Post('yo/foto')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: MAX_FOTO_BYTES, files: 1 },
    }),
  )
  @UseFilters(FiltroFotoDemasiadoGrande)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Foto de perfil. Un solo campo: archivo.',
    schema: {
      type: 'object',
      required: ['archivo'],
      properties: {
        archivo: {
          type: 'string',
          format: 'binary',
          description: 'Imagen JPEG, PNG o WebP de hasta 5 MB.',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Subir o cambiar mi foto de perfil',
    description:
      'Sube la foto de perfil del cliente autenticado (HU-C11, T18). Valida el contenido real (JPEG, PNG o WebP; no basta el nombre ni el Content-Type), quita el EXIF y el tamaño máximo es de 5 MB (límites por confirmar con el PO). Guarda el archivo en Supabase Storage en clientes/{uid}/{fotoId}.{ext} y anota { id, url } en usuarios/{uid}.foto. Si ya tenía foto, la reemplaza y borra el archivo anterior. El uid sale del token (RN-04).',
  })
  @ApiCreatedResponse({
    description: 'Foto guardada: id y URL pública y estable.',
    type: FotoDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Falta el archivo (campo "archivo") o no es una imagen JPEG, PNG o WebP válida.',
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
  @ApiPayloadTooLargeResponse({
    description: '413: La foto supera el tamaño máximo de 5 MB.',
  })
  @ApiServiceUnavailableResponse({
    description:
      '503: Supabase Storage no está configurado o no se pudo guardar la foto.',
  })
  async subirFoto(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @UploadedFile() archivo?: ArchivoSubido,
  ): Promise<FotoDto> {
    return this.fotoPerfilService.subir(usuario.uid, archivo);
  }

  @Delete('yo/foto')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Quitar mi foto de perfil',
    description:
      'Borra la foto del cliente autenticado: elimina el archivo de Supabase Storage y el campo foto de usuarios/{uid}. Es idempotente: si no tenía foto también responde 204 (HU-C11, T18, RN-04).',
  })
  @ApiNoContentResponse({
    description: '204: El cliente quedó sin foto (la tuviera o no).',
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
  @ApiServiceUnavailableResponse({
    description: '503: Supabase Storage no está configurado en el servidor.',
  })
  async eliminarFoto(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    return this.fotoPerfilService.eliminar(usuario.uid);
  }
}
