import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { Publico, SoloNegocio, UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { CrearServicioDto } from './dto/crear-servicio.dto.js';
import { DisponibilidadQueryDto } from './dto/disponibilidad-query.dto.js';
import { FiltroServiciosDto } from './dto/filtro-servicios.dto.js';
import {
  DiaDisponibilidadDto,
  HoraDisponibilidadDto,
} from './dto/respuesta-disponibilidad.dto.js';
import { RespuestaPerfilDto } from './dto/respuesta-perfil.dto.js';
import { RespuestaServicioCreadoDto } from './dto/respuesta-servicio-creado.dto.js';
import { RespuestaServicioDto } from './dto/respuesta-servicio.dto.js';
import { RespuestaNegocioPublicoDto } from './dto/respuesta-negocio-publico.dto.js';
import {
  RespuestaDetalleServicioPublicoDto,
  RespuestaServicioPublicoDto,
} from './dto/respuesta-servicio-publico.dto.js';
import { DisponibilidadService } from './disponibilidad.service.js';
import { NegociosService } from './negocios.service.js';

@ApiTags('negocios')
@ApiBearerAuth()
@SoloNegocio()
@Controller('negocios')
export class NegociosController {
  constructor(
    private readonly negociosService: NegociosService,
    private readonly disponibilidadService: DisponibilidadService,
  ) {}

  @Get('mio')
  @ApiOperation({
    summary: 'Consultar el perfil del negocio propio',
    description:
      'Devuelve el perfil del negocio de la cuenta autenticada con su estado de perfilCompleto y la lista de campos que faltan (RN-06, RN-07, RN-10).',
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

  @Put('mio')
  @ApiOperation({
    summary: 'Actualizar el perfil del negocio propio',
    description:
      'Actualiza campos del perfil, valida que la categoría exista, normaliza palabras clave y recalcula perfilCompleto y visible preservando los servicios activos (RN-06, RN-07, RN-10).',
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

  @Publico()
  @Get(':id')
  @ApiOperation({
    summary: 'Consultar el perfil público de un negocio',
    description:
      'Devuelve el perfil público de un negocio visible: sus datos, su horario de la semana y si acepta reservas ahora. Solo responde para negocios con visible == true (RN-11, RN-25).',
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
    description: '404: El negocio no existe o no es visible (RN-11).',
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
    description: 'Lista de servicios activos del negocio obtenida exitosamente.',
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
