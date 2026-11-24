import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { PreferenciasNotificacionesDto } from './dto/preferencias-notificaciones.dto.js';
import { EliminarTokenDto } from './dto/eliminar-token.dto.js';
import { ListarNotificacionesDto } from './dto/listar-notificaciones.dto.js';
import { RegistrarTokenDto } from './dto/registrar-token.dto.js';
import {
  NotificacionDto,
  RespuestaNotificacionesDto,
} from './dto/respuesta-notificacion.dto.js';
import { NotificacionesService } from './notificaciones.service.js';

@ApiTags('notificaciones')
@ApiBearerAuth()
@Controller('notificaciones')
export class NotificacionesController {
  constructor(private readonly notificacionesService: NotificacionesService) {}

  @Get('preferencias')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Consultar mis preferencias push (HU-N109)',
    description:
      'Las tres (nuevaSolicitud, reservaCancelada y recordatorioCita) están activadas por defecto. Solo afectan al push; los avisos de bandeja siempre se crean.',
  })
  @ApiOkResponse({ type: PreferenciasNotificacionesDto })
  @ApiUnauthorizedResponse({
    description: 'Falta token de sesión o es inválido.',
  })
  @ApiForbiddenResponse({ description: 'Solo cuentas de negocio.' })
  obtenerPreferencias(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
  ) {
    return this.notificacionesService.obtenerPreferencias(usuario);
  }

  @Put('preferencias')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Guardar mis preferencias push (HU-N109)',
    description:
      'Guarda las preferencias de la cuenta del token. nuevaSolicitud y reservaCancelada son obligatorias; recordatorioCita es opcional y, si no viene, se conserva lo guardado (activada si no hay nada). No admite uid ni campos adicionales.',
  })
  @ApiOkResponse({ type: PreferenciasNotificacionesDto })
  @ApiBadRequestResponse({
    description:
      'Se requieren nuevaSolicitud y reservaCancelada booleanos (recordatorioCita es opcional), sin campos adicionales.',
  })
  @ApiUnauthorizedResponse({
    description: 'Falta token de sesión o es inválido.',
  })
  @ApiForbiddenResponse({ description: 'Solo cuentas de negocio.' })
  guardarPreferencias(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: PreferenciasNotificacionesDto,
  ) {
    return this.notificacionesService.guardarPreferencias(usuario, dto);
  }

  @Post('tokens')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Registrar el token de notificaciones (MVP-28)',
    description:
      'Guarda el token de Firebase Cloud Messaging de la cuenta del token de sesión. El documento se identifica con el SHA-256 del token y guarda token, plataforma, activo, creadoEn y actualizadoEn. Es idempotente: registrar el mismo token otra vez solo refresca actualizadoEn. Si el token estaba activo en otra cuenta, se desactiva allí para que un token pertenezca a un solo usuario a la vez.',
  })
  @ApiNoContentResponse({ description: 'Token registrado.' })
  @ApiBadRequestResponse({
    description: '400: Falta el token o la plataforma no es válida.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  async registrarToken(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: RegistrarTokenDto,
  ): Promise<void> {
    await this.notificacionesService.registrarToken(usuario, dto);
  }

  @Delete('tokens')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Desactivar el token de notificaciones (MVP-28)',
    description:
      'Desactiva el token del usuario del token de sesión. Las apps lo llaman al cerrar sesión. Responde 204 aunque el token no existiera.',
  })
  @ApiNoContentResponse({ description: 'Token desactivado.' })
  @ApiBadRequestResponse({ description: '400: Falta el token.' })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  async eliminarToken(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: EliminarTokenDto,
  ): Promise<void> {
    await this.notificacionesService.eliminarToken(usuario, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Ver mis avisos (MVP-28)',
    description:
      'Devuelve los avisos del usuario del token, del más nuevo al más viejo, con el conteo de no leídos y paginación por cursor (20 por defecto, máximo 50). Cada usuario solo ve sus propios avisos. Sirve para cuentas de cliente y de negocio.',
  })
  @ApiOkResponse({
    description: 'Avisos del usuario obtenidos exitosamente.',
    type: RespuestaNotificacionesDto,
  })
  @ApiBadRequestResponse({
    description: '400: Límite o cursor inválidos.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  async listar(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: ListarNotificacionesDto,
  ): Promise<RespuestaNotificacionesDto> {
    return this.notificacionesService.listar(usuario, filtro);
  }

  @Patch(':id/leida')
  @ApiOperation({
    summary: 'Marcar un aviso como leído (MVP-28)',
    description:
      'Marca el aviso como leído y devuelve el aviso actualizado. Es idempotente. Responde 404 si el aviso no existe o es de otro usuario.',
  })
  @ApiOkResponse({
    description: 'Aviso marcado como leído.',
    type: NotificacionDto,
  })
  @ApiNotFoundResponse({
    description: '404: El aviso no existe o pertenece a otro usuario.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  async marcarLeida(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<NotificacionDto> {
    return this.notificacionesService.marcarLeida(usuario, id);
  }
}
