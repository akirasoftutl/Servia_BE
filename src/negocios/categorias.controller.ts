import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Publico } from '../comun/auth/decoradores.js';
import { CategoriaDto } from './dto/categoria.dto.js';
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
