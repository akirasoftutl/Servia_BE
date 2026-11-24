import { MapaEstaticoService } from './mapa-estatico.service.js';
import { MapaQueryDto } from './dto/mapa-query.dto.js';
import { esCoordenadas } from './geohash.util.js';
import {
  NegociosCercanosDto,
  RespuestaNegociosCercanosDto,
} from './dto/negocios-cercanos.dto.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  NotFoundException,
  Patch,
  Put,
  Res,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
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
  ApiParam,
  ApiProduces,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  Publico,
  SoloNegocio,
  UsuarioActual,
} from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { ActualizarServicioDto } from './dto/actualizar-servicio.dto.js';
import { CambiarEstadoServicioDto } from './dto/cambiar-estado-servicio.dto.js';
import { RespuestaEstadoServicioDto } from './dto/respuesta-estado-servicio.dto.js';
import { ActualizarHorarioDto } from './dto/actualizar-horario.dto.js';
import { ConfirmarHorarioQueryDto } from './dto/confirmar-horario-query.dto.js';
import { CrearServicioDto } from './dto/crear-servicio.dto.js';
import { DisponibilidadQueryDto } from './dto/disponibilidad-query.dto.js';
import { FiltroServiciosDto } from './dto/filtro-servicios.dto.js';
import { FotoDto } from './dto/fotos.dto.js';
import { SubirFotoDto } from './dto/subir-foto.dto.js';
import {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from './dto/respuesta-disponibilidad.dto.js';
import { RespuestaHorarioDto } from './dto/respuesta-horario.dto.js';
import { RespuestaPerfilDto } from './dto/respuesta-perfil.dto.js';
import { RespuestaResumenNegocioDto } from './dto/respuesta-resumen-negocio.dto.js';
import { RespuestaServicioCreadoDto } from './dto/respuesta-servicio-creado.dto.js';
import { RespuestaServicioDto } from './dto/respuesta-servicio.dto.js';
import { RespuestaNegocioPublicoDto } from './dto/respuesta-negocio-publico.dto.js';
import {
  RespuestaDetalleServicioPublicoDto,
  RespuestaServicioPublicoDto,
} from './dto/respuesta-servicio-publico.dto.js';
import { DisponibilidadService } from './disponibilidad.service.js';
import { ActualizarRecepcionReservasDto } from './dto/actualizar-recepcion-reservas.dto.js';
import { RespuestaRecepcionReservasDto } from './dto/respuesta-recepcion-reservas.dto.js';
import { CrearBloqueoDto } from './dto/crear-bloqueo.dto.js';
import { RespuestaBloqueoDto } from './dto/respuesta-bloqueo.dto.js';
import { RespuestaConflictoBloqueoDto } from './dto/respuesta-conflicto-bloqueo.dto.js';
import { RespuestaConflictoHorarioDto } from './dto/respuesta-conflicto-horario.dto.js';
import { FiltroFotoDemasiadoGrande } from '../comun/imagenes/foto-demasiado-grande.filter.js';
import {
  MAX_FOTO_BYTES,
  type ArchivoSubido,
} from '../comun/imagenes/fotos-imagen.util.js';
import { ImagenesServicioService } from './imagenes-servicio.service.js';
import { MAX_IMAGENES_SERVICIO } from './imagenes-servicio.util.js';
import { NegociosService } from './negocios.service.js';
import { ResumenNegocioService } from './resumen-negocio.service.js';

@ApiTags('negocios')
@ApiBearerAuth()
@SoloNegocio()
@Controller('negocios')
export class NegociosController {
  constructor(
    private readonly negociosService: NegociosService,
    private readonly disponibilidadService: DisponibilidadService,
    private readonly resumenNegocioService: ResumenNegocioService,
    private readonly mapaEstaticoService: MapaEstaticoService,
    private readonly imagenesServicioService: ImagenesServicioService,
  ) {}

  @Get('mio')
  @ApiOperation({
    summary: 'Consultar el perfil del negocio propio',
    description:
      'Devuelve el perfil del negocio de la cuenta autenticada con ubicacion {lat,lng} o null (HU-N104), su estado de perfilCompleto y la lista de campos que faltan (RN-06, RN-07, RN-10).',
  })
  @ApiOkResponse({
    description: 'Perfil del negocio obtenido exitosamente.',
    type: RespuestaPerfilDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async obtenerPerfilMio(
    @UsuarioActual() usuario?: UsuarioAutenticado,
  ): Promise<RespuestaPerfilDto> {
    return this.negociosService.obtenerPerfilMio(usuario);
  }

  @Get('mio/resumen')
  @ApiOperation({
    summary: 'Consultar el resumen de actividad del negocio propio',
    description:
      'Devuelve en una sola llamada las solicitudes pendientes vigentes, las reservas de hoy y de los próximos 7 días, los servicios publicados, los clientes atendidos y las próximas 5 reservas confirmadas. Usa la hora del negocio (America/Mexico_City por omisión) y conteos agregados; solo incluye datos del negocio del token (RN-46, RN-48, RN-51).',
  })
  @ApiOkResponse({
    description: 'Resumen de actividad obtenido exitosamente.',
    type: RespuestaResumenNegocioDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async obtenerResumenMio(
    @UsuarioActual() usuario?: UsuarioAutenticado,
  ): Promise<RespuestaResumenNegocioDto> {
    return this.resumenNegocioService.obtener(usuario);
  }

  @Put('mio')
  @ApiOperation({
    summary: 'Actualizar el perfil del negocio propio',
    description:
      'Actualiza campos del perfil; la dirección se envía como objeto con calle, numeroExterior, numeroInterior opcional, colonia, codigoPostal, municipio y estado. Acepta ubicacion {lat,lng} en México, redondeada a 6 decimales: omitida conserva y null borra; dirección distinta sin ubicación borra el pin anterior. No consulta Google al guardar (HU-N104). Valida que la categoría exista, normaliza palabras clave y recalcula perfilCompleto y visible preservando los servicios activos (RN-06, RN-07, RN-10).',
  })
  @ApiOkResponse({
    description: 'Perfil del negocio actualizado exitosamente.',
    type: RespuestaPerfilDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Campos con formato inválido o la categoría indicada no existe en el catálogo.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  async actualizarPerfilMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: ActualizarPerfilDto,
  ): Promise<RespuestaPerfilDto> {
    return this.negociosService.actualizarPerfilMio(usuario, dto);
  }

  @Post('mio/fotos')
  @SoloNegocio()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: MAX_FOTO_BYTES, files: 1 },
    }),
  )
  @UseFilters(FiltroFotoDemasiadoGrande)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'Foto de portada o galería. El campo archivo es obligatorio y tipo debe ser portada o galeria.',
    schema: {
      type: 'object',
      required: ['archivo', 'tipo'],
      properties: {
        archivo: {
          type: 'string',
          format: 'binary',
          description: 'Imagen JPEG, PNG o WebP de hasta 5 MB.',
        },
        tipo: {
          type: 'string',
          enum: ['portada', 'galeria'],
          description:
            'portada reemplaza la portada anterior; galeria agrega una foto (máximo 5).',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Subir una foto del negocio propio',
    description:
      'Sube una portada o una foto de galería del negocio autenticado. Valida el contenido real (JPEG, PNG o WebP) y el tamaño máximo de 5 MB, guarda el archivo en Supabase Storage en negocios/{uid}/{fotoId}.{ext} y anota { id, url } en fotos del negocio. Una portada nueva reemplaza y borra la anterior. La galería admite hasta 5 fotos; la sexta responde 409. Solo la API escribe en Storage (RN-15 por analogía con servicios).',
  })
  @ApiCreatedResponse({
    description: 'Foto subida exitosamente.',
    type: FotoDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Falta el archivo, el tipo no es portada ni galeria o el archivo no es una imagen JPEG, PNG o WebP válida.',
  })
  @ApiPayloadTooLargeResponse({
    description: '413: La foto supera el tamaño máximo de 5 MB.',
  })
  @ApiConflictResponse({
    description:
      '409: La galería ya tiene 5 fotos. Elimina una antes de subir otra.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiServiceUnavailableResponse({
    description: '503: Supabase Storage no está configurado en el servidor.',
  })
  async subirFoto(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: SubirFotoDto,
    @UploadedFile() archivo?: ArchivoSubido,
  ): Promise<FotoDto> {
    return this.negociosService.subirFoto(usuario, dto, archivo);
  }

  @Delete('mio/fotos/:fotoId')
  @SoloNegocio()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Eliminar una foto del negocio propio',
    description:
      'Elimina la foto indicada (portada o galería) del negocio autenticado y borra el archivo de Supabase Storage. Si el fotoId no existe en el propio negocio responde 404; nunca se puede borrar una foto de otro negocio.',
  })
  @ApiParam({
    name: 'fotoId',
    description: 'Identificador de la foto devuelto al subirla',
    example: '9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f',
  })
  @ApiNoContentResponse({
    description: '204: Foto eliminada exitosamente.',
  })
  @ApiNotFoundResponse({
    description: '404: La foto no existe en el negocio autenticado.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiServiceUnavailableResponse({
    description: '503: Supabase Storage no está configurado en el servidor.',
  })
  async eliminarFoto(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('fotoId') fotoId: string,
  ): Promise<void> {
    return this.negociosService.eliminarFoto(usuario, fotoId);
  }

  @Post('mio/servicios/:servicioId/imagenes')
  @SoloNegocio()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: MAX_FOTO_BYTES, files: 1 },
    }),
  )
  @UseFilters(FiltroFotoDemasiadoGrande)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Imagen del servicio. El campo archivo es obligatorio.',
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
    summary: 'Subir una imagen a un servicio del negocio propio',
    description: `Agrega una imagen al servicio indicado (HU-N27). Valida el contenido real (JPEG, PNG o WebP), el tamaño máximo de 5 MB y quita los metadatos EXIF; guarda el archivo en Supabase Storage en negocios/{uid}/servicios/{servicioId}/{imagenId}.{ext} y anota { id, url } en imagenes del servicio. Cada servicio admite hasta ${MAX_IMAGENES_SERVICIO} imágenes (tope por confirmar con el PO); la siguiente responde 409 sin escribir nada. Un servicio inactivo también admite imágenes. El servicio se busca solo entre los del negocio del token: uno de otro negocio responde 404 (RN-15). Solo la API escribe en Storage (T3).`,
  })
  @ApiParam({
    name: 'servicioId',
    description: 'ID del servicio del negocio propio',
    example: 'srv_123abc',
  })
  @ApiCreatedResponse({
    description: 'Imagen subida exitosamente.',
    type: FotoDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Falta el archivo o no es una imagen JPEG, PNG o WebP válida.',
  })
  @ApiPayloadTooLargeResponse({
    description: '413: La foto supera el tamaño máximo de 5 MB.',
  })
  @ApiNotFoundResponse({
    description: '404: El servicio no existe en el negocio autenticado.',
  })
  @ApiConflictResponse({
    description: `409: El servicio ya tiene ${MAX_IMAGENES_SERVICIO} imágenes. Elimina una antes de subir otra.`,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiServiceUnavailableResponse({
    description: '503: Supabase Storage no está configurado en el servidor.',
  })
  async subirImagenServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('servicioId') servicioId: string,
    @UploadedFile() archivo?: ArchivoSubido,
  ): Promise<FotoDto> {
    return this.imagenesServicioService.subir(usuario, servicioId, archivo);
  }

  @Delete('mio/servicios/:servicioId/imagenes/:imagenId')
  @SoloNegocio()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Quitar una imagen de un servicio del negocio propio',
    description:
      'Quita la imagen del servicio y borra el archivo de Supabase Storage (HU-N27). Si el servicio o la imagen no existen en el negocio del token responde 404; nunca se toca el servicio de otro negocio (RN-15).',
  })
  @ApiParam({
    name: 'servicioId',
    description: 'ID del servicio del negocio propio',
    example: 'srv_123abc',
  })
  @ApiParam({
    name: 'imagenId',
    description: 'Identificador de la imagen devuelto al subirla',
    example: '9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f',
  })
  @ApiNoContentResponse({ description: '204: Imagen eliminada.' })
  @ApiNotFoundResponse({
    description:
      '404: El servicio o la imagen no existen en el negocio autenticado.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiServiceUnavailableResponse({
    description: '503: Supabase Storage no está configurado en el servidor.',
  })
  async eliminarImagenServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('servicioId') servicioId: string,
    @Param('imagenId') imagenId: string,
  ): Promise<void> {
    return this.imagenesServicioService.eliminar(usuario, servicioId, imagenId);
  }

  @Get('mio/servicios/:id')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Consultar un servicio del negocio propio',
    description:
      'Devuelve los datos de un servicio específico del negocio del token para llenar el formulario de edición (RN-06, RN-07, RN-15).',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio en la subcolección',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Servicio obtenido exitosamente.',
    type: RespuestaServicioDto,
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async obtenerServicioMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<RespuestaServicioDto> {
    return this.negociosService.obtenerServicioMio(usuario, id);
  }

  @Put('mio/servicios/:id')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Editar un servicio del negocio propio',
    description:
      'Edita nombre, descripción (RN-18), precio (RN-19) y duracionMin (RN-20). Si el servicio está activo y cambia el nombre, recalcula palabrasClave del negocio. No modifica reservas existentes (RN-22).',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Servicio actualizado exitosamente.',
    type: RespuestaServicioDto,
  })
  @ApiBadRequestResponse({
    description: '400: Datos del servicio inválidos.',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async actualizarServicioMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: ActualizarServicioDto,
  ): Promise<RespuestaServicioDto> {
    return this.negociosService.actualizarServicioMio(usuario, id, dto);
  }

  @Patch('mio/servicios/:id/estado')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Activar o desactivar un servicio del negocio propio',
    description:
      'Activa o desactiva el servicio (RN-16, RN-21, RN-24). En la misma transacción actualiza serviciosActivos, visible y palabrasClave del negocio (RN-11). La respuesta incluye serviciosActivos y visible.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiOkResponse({
    description: 'Estado del servicio actualizado exitosamente.',
    type: RespuestaEstadoServicioDto,
  })
  @ApiBadRequestResponse({
    description: '400: El campo activo debe ser booleano.',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async cambiarEstadoServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Body() dto: CambiarEstadoServicioDto,
  ): Promise<RespuestaEstadoServicioDto> {
    return this.negociosService.cambiarEstadoServicio(usuario, id, dto);
  }

  @Delete('mio/servicios/:id')
  @SoloNegocio()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Eliminar un servicio del negocio propio',
    description:
      'Elimina un servicio si nunca tuvo reservas (tuvoReservas: false, RN-23, D6). Si tuvo reservas, responde 409 y no borra nada. En la misma transacción actualiza serviciosActivos, visible y palabrasClave del negocio (RN-11). Incluye encabezados X-Servicios-Activos y X-Visible.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del documento del servicio',
    example: 'srv_123abc',
  })
  @ApiNoContentResponse({
    description: '204: Servicio eliminado exitosamente.',
  })
  @ApiConflictResponse({
    description:
      '409: Este servicio ya tuvo reservas. Desactívalo en lugar de eliminarlo (RN-23, D6).',
  })
  @ApiNotFoundResponse({
    description:
      '404: El servicio no existe o pertenece a otro negocio (RN-15).',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async eliminarServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { serviciosActivos, visible } =
      await this.negociosService.eliminarServicio(usuario, id);
    res.setHeader('X-Servicios-Activos', String(serviciosActivos));
    res.setHeader('X-Visible', String(visible));
  }

  @Post('mio/servicios')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Publicar un nuevo servicio para el negocio propio',
    description:
      'Crea un servicio activo si el perfil del negocio está completo (RN-10) y el negocio está activo. Valida nombre, descripción, precio y duración, y actualiza serviciosActivos (+1), visible y palabrasClave (RN-12, RN-17, RN-18, RN-19, RN-20).',
  })
  @ApiCreatedResponse({
    description: 'Servicio creado exitosamente.',
    type: RespuestaServicioCreadoDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Campos obligatorios faltantes o valores inválidos (precio negativo, duración <= 0, campos adicionales no permitidos).',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado y no puede registrar servicios.',
  })
  @ApiConflictResponse({
    description:
      '409: El perfil del negocio está incompleto (RN-10). Devuelve la lista camposFaltantes.',
  })
  async crearServicio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: CrearServicioDto,
  ): Promise<RespuestaServicioCreadoDto> {
    return this.negociosService.crearServicio(usuario, dto);
  }

  @Get('mio/servicios')
  @ApiOperation({
    summary: 'Listar los servicios del negocio propio',
    description:
      'Devuelve la lista de servicios del negocio de la cuenta actual ordenados por nombre alfabéticamente (RN-06, RN-07). Permite filtrar por estado (activos o inactivos).',
  })
  @ApiOkResponse({
    description: 'Lista de servicios obtenida exitosamente.',
    type: [RespuestaServicioDto],
  })
  @ApiBadRequestResponse({
    description:
      '400: Filtro de estado inválido (solo se permite "activos" o "inactivos").',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async listarMisServicios(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() filtro: FiltroServiciosDto,
  ): Promise<RespuestaServicioDto[]> {
    return this.negociosService.listarMisServicios(usuario, filtro);
  }

  @Patch('mio/recepcion-reservas')
  @ApiOperation({
    summary: 'Pausar o reanudar la recepción de reservas (MVP-12)',
    description:
      'Actualiza el campo aceptaReservas del negocio para pausar o reanudar nuevas solicitudes de reserva sin afectar su visibilidad en el catálogo (RN-13, RN-14).',
  })
  @ApiOkResponse({
    description: 'Estado de recepción de reservas actualizado exitosamente.',
    type: RespuestaRecepcionReservasDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: El campo aceptaReservas es obligatorio y debe ser un valor booleano.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  async actualizarRecepcionReservas(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: ActualizarRecepcionReservasDto,
  ): Promise<RespuestaRecepcionReservasDto> {
    return this.negociosService.actualizarRecepcionReservas(usuario, dto);
  }

  @Get('mio/horario')
  @ApiOperation({
    summary:
      'Consultar el horario de atención semanal del negocio propio (MVP-10)',
    description:
      'Devuelve { configurado, dias }. Si el negocio todavía no ha guardado su horario, configurado es false y dias es null. Cada día es { abre, cierra } en hora local del negocio o null si es de descanso (RN-25, RN-26, RN-27).',
  })
  @ApiOkResponse({
    description: 'Horario semanal consultado exitosamente.',
    type: RespuestaHorarioDto,
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async obtenerHorarioMio(
    @UsuarioActual() usuario?: UsuarioAutenticado,
  ): Promise<RespuestaHorarioDto> {
    return this.negociosService.obtenerHorarioMio(usuario);
  }

  @Put('mio/horario')
  @ApiOperation({
    summary:
      'Guardar el horario de atención semanal del negocio propio (MVP-10)',
    description:
      'Recibe los 7 días (lunes a domingo). Cada día es { abre, cierra } en formato HH:mm o null si es de descanso. Valida que cierre sea posterior a abre y responde 400 indicando el día que falla. Si el nuevo horario deja fuera reservas pendientes o confirmadas futuras, responde 409 sin guardar; con ?confirmar=true guarda el horario y no modifica las reservas. Actualiza tieneHorario en negocios/{uid} (RN-25, RN-26, RN-27, RN-28, RN-34).',
  })
  @ApiOkResponse({
    description: 'Horario semanal guardado exitosamente.',
    type: RespuestaHorarioDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Falta alguno de los 7 días, una hora no tiene formato HH:mm o el cierre no es posterior a la apertura. La respuesta incluye el día que falla.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta autenticada no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiConflictResponse({
    description:
      '409: Hay reservas pendientes o confirmadas que quedarían fuera del nuevo horario. Devuelve la lista de reservas y no guarda nada.',
    type: RespuestaConflictoHorarioDto,
  })
  async actualizarHorarioMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: ActualizarHorarioDto,
    @Query() query: ConfirmarHorarioQueryDto,
  ): Promise<RespuestaHorarioDto> {
    return this.negociosService.actualizarHorarioMio(
      usuario,
      dto,
      query.confirmar === true,
    );
  }

  @Post('mio/bloqueos')
  @ApiOperation({
    summary: 'Crear un bloqueo de fecha u horario (MVP-11)',
    description:
      'Bloquea una fecha completa, un rango de fechas o un intervalo de horas dentro de un día para no recibir reservas (RN-32, RN-33, RN-34). Convierte el horario local (zonaHoraria) a UTC. Si hay reservas pendientes o confirmadas que se traslapen, responde 409 y no crea el bloqueo.',
  })
  @ApiCreatedResponse({
    description: 'Bloqueo creado exitosamente.',
    type: RespuestaBloqueoDto,
  })
  @ApiBadRequestResponse({
    description:
      '400: Parámetros inválidos, fechaFin anterior a fechaInicio, horas incompletas o invertidas, horas en más de una fecha, o el período termina en el pasado.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiConflictResponse({
    description:
      '409: El período solicitado se traslapa con reservas activas (pendientes o confirmadas).',
    type: RespuestaConflictoBloqueoDto,
  })
  async crearBloqueo(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Body() dto: CrearBloqueoDto,
  ): Promise<RespuestaBloqueoDto> {
    return this.negociosService.crearBloqueo(usuario, dto);
  }

  @Get('mio/bloqueos')
  @ApiOperation({
    summary: 'Listar bloqueos activos vigentes del negocio propio (MVP-11)',
    description:
      'Devuelve los bloqueos activos que todavía no terminan, ordenados cronológicamente por inicio.',
  })
  @ApiOkResponse({
    description: 'Lista de bloqueos activos obtenida exitosamente.',
    type: [RespuestaBloqueoDto],
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  async listarMisBloqueos(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
  ): Promise<RespuestaBloqueoDto[]> {
    return this.negociosService.listarMisBloqueos(usuario);
  }

  @Delete('mio/bloqueos/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Quitar un bloqueo del negocio propio (MVP-11)',
    description:
      'Desactiva el bloqueo indicado (activo: false, actualizadoEn: serverTimestamp). Si no existe en el negocio del token responde 404.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador del bloqueo en Firestore',
    example: 'blk_123456789',
  })
  @ApiNoContentResponse({
    description: 'Bloqueo quitado exitosamente (204 No Content).',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description:
      '403: La cuenta no es de tipo negocio (RN-07) o el negocio está desactivado (RN-08).',
  })
  @ApiNotFoundResponse({
    description: '404: El bloqueo no existe en el negocio autenticado.',
  })
  async quitarBloqueo(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Param('id') id: string,
  ): Promise<void> {
    return this.negociosService.quitarBloqueo(usuario, id);
  }

  @Publico()
  @Get('cercanos')
  @ApiOperation({
    summary: 'Consultar negocios cercanos (HU-C93)',
    description:
      'Consulta pública: solo negocios visibles y activos (RN-08, RN-10, RN-11, T10), con ubicación y geohash. Radio por omisión 5 km, máximo 20 km; hasta 50 resultados por distancia ascendente, sin cursor. Cada item incluye ubicacion ({ lat, lng }) y distanciaKm. Incluye negocios con reservas pausadas. Las coordenadas del cliente no se guardan ni se registran; el geohash es interno.',
  })
  @ApiOkResponse({ type: RespuestaNegociosCercanosDto })
  @ApiBadRequestResponse({
    description:
      'Latitud entre -90 y 90, longitud entre -180 y 180 y radio numérico mayor a 0 y hasta 20 km. Errores en español.',
  })
  async listarCercanos(
    @Query() filtro: NegociosCercanosDto,
  ): Promise<RespuestaNegociosCercanosDto> {
    return this.negociosService.listarCercanos(filtro);
  }

  // Va antes de ':id/mapa' para que Nest no tome «mio» como id.
  @Get('mio/mapa')
  @SoloNegocio()
  @ApiOperation({
    summary: 'Consultar el mapa del negocio propio (HU-N103)',
    description:
      'Devuelve el mapa de la ubicación guardada del negocio del token aunque todavía no sea visible, para verificarla al configurar el perfil (RN-06, RN-07). Sin caché compartida: refleja la ubicación recién guardada.',
  })
  @ApiProduces('image/png')
  @ApiOkResponse({
    description: 'Imagen PNG con el marcador del negocio.',
    schema: { type: 'string', format: 'binary' },
    headers: {
      'Cache-Control': {
        schema: { type: 'string', example: 'private, no-store' },
      },
    },
  })
  @ApiBadRequestResponse({
    description:
      'Ancho y alto deben ser enteros entre 100 y 640; zoom entre 10 y 19.',
  })
  @ApiUnauthorizedResponse({
    description: '401: Falta token de sesión o token inválido.',
  })
  @ApiForbiddenResponse({
    description: '403: La cuenta autenticada no es de tipo negocio (RN-07).',
  })
  @ApiNotFoundResponse({
    description: 'Este negocio no tiene ubicación en el mapa.',
  })
  @ApiServiceUnavailableResponse({ description: 'No se pudo cargar el mapa.' })
  async obtenerMapaMio(
    @UsuarioActual() usuario: UsuarioAutenticado | undefined,
    @Query() opciones: MapaQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const perfil = await this.negociosService.obtenerPerfilMio(usuario);
    await this.enviarMapa(perfil.ubicacion, opciones, res, 'private, no-store');
  }

  @Publico()
  @Get(':id/mapa')
  @ApiOperation({
    summary: 'Consultar el mapa público del negocio (HU-C92)',
    description:
      'Usa únicamente la ubicación guardada de un negocio visible y activo (RN-08). Caché pública de 24 horas; sin coordenadas del cliente.',
  })
  @ApiProduces('image/png')
  @ApiParam({ name: 'id', description: 'Identificador del negocio' })
  @ApiOkResponse({
    description: 'Imagen PNG con el marcador del negocio.',
    schema: { type: 'string', format: 'binary' },
    headers: {
      'Cache-Control': {
        schema: { type: 'string', example: 'public, max-age=86400' },
      },
    },
  })
  @ApiBadRequestResponse({
    description:
      'Ancho y alto deben ser enteros entre 100 y 640; zoom entre 10 y 19.',
  })
  @ApiNotFoundResponse({
    description:
      'Negocio no encontrado o no está disponible. / Este negocio no tiene ubicación en el mapa.',
  })
  @ApiServiceUnavailableResponse({ description: 'No se pudo cargar el mapa.' })
  async obtenerMapaPublico(
    @Param('id') id: string,
    @Query() opciones: MapaQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const perfil = await this.negociosService.obtenerNegocioPublico(id);
    await this.enviarMapa(
      perfil.ubicacion,
      opciones,
      res,
      'public, max-age=86400',
    );
  }

  // Solo usa la ubicación guardada (T18); si falta o no es válida, no llama a Google.
  private async enviarMapa(
    ubicacion: unknown,
    opciones: MapaQueryDto,
    res: Response,
    cache: string,
  ): Promise<void> {
    if (!esCoordenadas(ubicacion))
      throw new NotFoundException(
        'Este negocio no tiene ubicación en el mapa.',
      );
    const imagen = await this.mapaEstaticoService.obtener(ubicacion, opciones);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', cache);
    res.send(imagen);
  }

  @Publico()
  @Get(':id')
  @ApiOperation({
    summary: 'Consultar el perfil público de un negocio',
    description:
      'Devuelve el perfil público de un negocio visible: sus datos, ubicacion {lat,lng} o null si nunca se registró (HU-N104), su horario de la semana y si acepta reservas ahora. Solo responde para negocios visibles y activos (RN-08, RN-11, RN-14, RN-25).',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único del negocio (UID del dueño)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  @ApiOkResponse({
    description: 'Perfil público del negocio obtenido exitosamente.',
    type: RespuestaNegocioPublicoDto,
  })
  @ApiNotFoundResponse({
    description:
      '404: El negocio no existe, está desactivado o no es visible (RN-08, RN-11, RN-14).',
  })
  async obtenerNegocioPublico(
    @Param('id') id: string,
  ): Promise<RespuestaNegocioPublicoDto> {
    return this.negociosService.obtenerNegocioPublico(id);
  }

  @Publico()
  @Get(':id/servicios')
  @ApiOperation({
    summary: 'Listar los servicios activos de un negocio visible',
    description:
      'Devuelve la lista de servicios activos de un negocio visible y activo, ordenados alfabéticamente por nombre (RN-08, RN-11, RN-16, RN-21). Si el negocio no existe, está desactivado o no es visible, responde 404.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único del negocio (UID del dueño)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  @ApiOkResponse({
    description:
      'Lista de servicios activos del negocio obtenida exitosamente.',
    type: [RespuestaServicioPublicoDto],
  })
  @ApiNotFoundResponse({
    description:
      '404: El negocio no existe, está desactivado o no es visible (RN-08, RN-11).',
  })
  async listarServiciosPublicos(
    @Param('id') id: string,
  ): Promise<RespuestaServicioPublicoDto[]> {
    return this.negociosService.listarServiciosPublicos(id);
  }

  @Publico()
  @Get(':id/servicios/:servicioId')
  @ApiOperation({
    summary: 'Consultar el detalle de un servicio activo de un negocio visible',
    description:
      'Devuelve el detalle con descripción de un servicio activo de un negocio visible y activo (RN-08, RN-11, RN-16, RN-18, RN-21). Si el negocio no existe, está desactivado o no es visible, o el servicio no existe o está inactivo, responde 404.',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único del negocio (UID del dueño)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  @ApiParam({
    name: 'servicioId',
    description: 'Identificador único del servicio',
    example: 'srv_corte_clasico_123',
  })
  @ApiOkResponse({
    description: 'Detalle del servicio obtenido exitosamente.',
    type: RespuestaDetalleServicioPublicoDto,
  })
  @ApiNotFoundResponse({
    description:
      '404: El negocio no existe, está desactivado o no es visible, o el servicio no existe o está inactivo (RN-08, RN-11, RN-16, RN-21).',
  })
  async obtenerDetalleServicioPublico(
    @Param('id') id: string,
    @Param('servicioId') servicioId: string,
  ): Promise<RespuestaDetalleServicioPublicoDto> {
    return this.negociosService.obtenerDetalleServicioPublico(id, servicioId);
  }

  @Publico()
  @Get(':id/servicios/:servicioId/disponibilidad')
  @ApiOperation({
    summary: 'Consultar la disponibilidad de un servicio (MVP-17)',
    description:
      'Calcula, sin token, qué fechas y horarios están libres para un servicio de un negocio visible. Sin `fecha` devuelve los próximos 30 días como una lista de { fecha, disponible }. Con `fecha` (AAAA-MM-DD) devuelve los horarios de inicio de ese día cada 30 minutos como { hora, disponible }. Un horario solo está disponible si el servicio completo cabe en el horario de atención del día (RN-28), no choca con reservas pendientes o confirmadas (RN-30), no cae en un bloqueo activo (RN-33, RN-34) y no ha pasado según la zonaHoraria del negocio (RN-39). Un día es disponible: false si es de descanso, está bloqueado o ya no tiene horarios libres (RN-38).',
  })
  @ApiParam({
    name: 'id',
    description: 'Identificador único del negocio (UID del dueño)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  @ApiParam({
    name: 'servicioId',
    description: 'Identificador único del servicio',
    example: 'srv_corte_clasico_123',
  })
  @ApiOkResponse({
    description:
      'Disponibilidad obtenida exitosamente. La forma depende de si se envió el parámetro fecha: lista de días o lista de horas.',
    schema: {
      oneOf: [
        {
          type: 'array',
          items: { $ref: getSchemaPath(DiaDisponibilidadDto) },
        },
        {
          type: 'array',
          items: { $ref: getSchemaPath(HoraDisponibilidadDto) },
        },
      ],
    },
  })
  @ApiBadRequestResponse({
    description:
      '400: La fecha es inválida, no existe en el calendario, está en el pasado o queda fuera de los próximos 30 días.',
  })
  @ApiNotFoundResponse({
    description:
      '404: El negocio no existe, está desactivado o no es visible, o el servicio no existe o está inactivo (RN-08, RN-11, RN-16, RN-21).',
  })
  async consultarDisponibilidad(
    @Param('id') id: string,
    @Param('servicioId') servicioId: string,
    @Query() query: DisponibilidadQueryDto,
  ): Promise<DiaDisponibilidadDto[] | HoraDisponibilidadDto[]> {
    return this.disponibilidadService.consultar(id, servicioId, query.fecha);
  }
}
