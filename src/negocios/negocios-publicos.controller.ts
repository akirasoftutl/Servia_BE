import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { ListarNegociosDto } from './dto/listar-negocios.dto.js';
import {
  RespuestaNegociosDestacadosDto,
  RespuestaNegociosDto,
} from './dto/respuesta-negocios.dto.js';
import { NegociosPublicosService } from './negocios-publicos.service.js';

@ApiTags('negocios')
@Controller('negocios')
export class NegociosPublicosController {
  constructor(
    private readonly negociosPublicosService: NegociosPublicosService,
  ) {}

  @Publico()
  @Get()
  @ApiOperation({
    summary: 'Buscar y filtrar negocios disponibles (MVP-13, MVP-14)',
    description:
      'Consulta pública sin token (RN-01). Solo negocios visibles (RN-10, RN-11, T10), con el parámetro orden opcional (HU-C21): nombre (por omisión) de la A a la Z, o recientes con los más nuevos primero; el desempate es por id. El cursor (siguiente) solo sirve con el mismo orden con el que se obtuvo, y con orden=recientes el negocio del cursor debe tener fecha de registro. Aceptan reservas si tienen horario y no las han pausado (RN-13, RN-14, RN-25). Busca por nombre del negocio o de sus servicios con q (2 a 50 caracteres, sin distinguir mayúsculas ni acentos); las palabras se combinan con Y lógico. q vacío lista todos. Permite filtrar por categoriaId activa. Use siguiente como cursor de la próxima página. La búsqueda revisa hasta 500 candidatos por petición: items puede estar vacío o corto con siguiente no nulo; continúe mientras siguiente no sea null.',
  })
  @ApiOkResponse({
    description:
      'Página de negocios visibles (RN-10, RN-11); siguiente es null al terminar.',
    type: RespuestaNegociosDto,
  })
  @ApiBadRequestResponse({
    description:
      'MVP-14, HU-C21: orden distinto de nombre o recientes; q fuera de 2 a 50 caracteres o sin palabras tras normalizar; categoriaId inválida, inexistente o inactiva; límite inválido (entero de 1 a 50), cursor vacío o con diagonal, o negocio del cursor inexistente o no visible (RN-10, RN-11, T10).',
  })
  async listar(
    @Query() filtro: ListarNegociosDto,
  ): Promise<RespuestaNegociosDto> {
    return this.negociosPublicosService.listar(filtro);
  }

  // NegociosModule registra este controlador antes que NegociosController
  // (GET :id): si no, «destacados» se tomaría como un id y respondería 404.
  @Publico()
  @Get('destacados')
  @ApiOperation({
    summary: 'Negocios destacados (HU-C26)',
    description:
      'Consulta pública sin token (RN-01). Solo negocios visibles (RN-08, RN-10, RN-11, T10) y con horario configurado (T19); uno con reservas pausadas sí aparece, con aceptaReservas false. Calcula, en cada petición, los negocios con más reservas Completadas en los últimos 30 días (por completadaEn, con la hora del servidor), del que tiene más al que tiene menos, hasta 10; el empate se rompe por nombre alfabético y luego por id. Un negocio sin Completadas en esa ventana no aparece; sin ninguno, items es []. Misma forma de cada negocio que GET /negocios (aceptaReservas incluido), sin paginación. Fórmula confirmada por el PO el 24/11/2026 (T19): 30 días, máximo 10.',
  })
  @ApiOkResponse({
    description: 'Negocios destacados; items puede estar vacío.',
    type: RespuestaNegociosDestacadosDto,
  })
  async destacados(): Promise<RespuestaNegociosDestacadosDto> {
    return this.negociosPublicosService.destacados();
  }
}
