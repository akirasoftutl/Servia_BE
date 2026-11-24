import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { CategoriaServicioDto } from './dto/categoria-servicio.dto.js';
import { CategoriaDto } from './dto/categoria.dto.js';
import { ConsultaCategoriasServicioDto } from './dto/consulta-categorias-servicio.dto.js';
import { NegociosService } from './negocios.service.js';

@ApiTags('categorias')
@Controller('categorias')
export class CategoriasController {
  constructor(private readonly negociosService: NegociosService) {}

  @Publico()
  @Get()
  @ApiOperation({
    summary: 'Catálogo de categorías del sector',
    description:
      'Devuelve el catálogo de categorías del sector Belleza y Bienestar Lifestyle ordenadas (D7). Es una ruta pública.',
  })
  @ApiOkResponse({
    description: 'Catálogo de categorías obtenido exitosamente.',
    type: [CategoriaDto],
  })
  async listarCategorias(): Promise<CategoriaDto[]> {
    return this.negociosService.listarCategorias();
  }
}

@ApiTags('categorias')
@Controller('categorias-servicio')
export class CategoriasServicioController {
  constructor(private readonly negociosService: NegociosService) {}

  @Publico()
  @Get()
  @ApiOperation({
    summary: 'Catálogo de categorías de servicio',
    description:
      'Devuelve las categorías de servicio activas, ordenadas (HU-N28, HU-N31, T18). Con `categoriaId` (una de `GET /categorias`) solo las de esa categoría del negocio; sin él, todas. No cambia `GET /categorias`. Es una ruta pública.',
  })
  @ApiOkResponse({
    description: 'Catálogo de categorías de servicio.',
    type: [CategoriaServicioDto],
  })
  @ApiBadRequestResponse({ description: 'El `categoriaId` viene vacío.' })
  @ApiNotFoundResponse({
    description: 'La categoría del negocio indicada no existe.',
  })
  async listarCategoriasServicio(
    @Query() consulta: ConsultaCategoriasServicioDto,
  ): Promise<CategoriaServicioDto[]> {
    return this.negociosService.listarCategoriasServicio(consulta.categoriaId);
  }
}
