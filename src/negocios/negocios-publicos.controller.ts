import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { ListarNegociosDto } from './dto/listar-negocios.dto.js';
import { RespuestaNegociosDto } from './dto/respuesta-negocios.dto.js';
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
    summary: 'Ver los negocios disponibles (MVP-13)',
    description:
      'Consulta pública sin token (RN-01). Solo negocios visibles (RN-10, RN-11, T10), ordenados por nombre y luego por id según Firestore. Aceptan reservas si tienen horario y no las han pausado (RN-13, RN-14, RN-25). Use siguiente como cursor de la próxima página.',
  })
  @ApiOkResponse({
    description:
      'Página de negocios visibles (RN-10, RN-11); siguiente es null al terminar.',
    type: RespuestaNegociosDto,
  })
  @ApiBadRequestResponse({
    description:
      'Límite inválido (entero de 1 a 50), cursor vacío o con diagonal, o negocio del cursor inexistente o no visible (RN-10, RN-11, T10).',
  })
  async listar(
    @Query() filtro: ListarNegociosDto,
  ): Promise<RespuestaNegociosDto> {
    return this.negociosPublicosService.listar(filtro);
  }
}
