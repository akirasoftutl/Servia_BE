import { ApiProperty } from '@nestjs/swagger';

/** Elemento de `GET /categorias-servicio`. */
export class CategoriaServicioDto {
  @ApiProperty({
    description: 'Identificador de la categoría de servicio',
    example: 'corte-caballero',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre visible de la categoría de servicio',
    example: 'Corte de caballero',
  })
  nombre!: string;

  @ApiProperty({
    description:
      'Categoría del negocio (D7, `GET /categorias`) a la que pertenece',
    example: 'cabello-barba',
  })
  categoriaId!: string;

  @ApiProperty({
    description: 'Orden de presentación dentro de su categoría del negocio',
    example: 1,
  })
  orden!: number;
}

/** Categoría del catálogo asignada a un servicio; el nombre sale del catálogo al leer. */
export class CategoriaServicioAsignadaDto {
  @ApiProperty({
    description: 'Identificador de la categoría de servicio',
    example: 'corte-caballero',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre visible, leído del catálogo (no se copia al servicio)',
    example: 'Corte de caballero',
  })
  nombre!: string;
}
