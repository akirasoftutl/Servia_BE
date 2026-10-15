import { ApiProperty } from '@nestjs/swagger';

export class CategoriaDto {
  @ApiProperty({
    description: 'Identificador único de la categoría',
    example: 'cabello-barba',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre visible de la categoría',
    example: 'Cuidado del Cabello y Barba',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Orden numérico de presentación en la lista',
    example: 1,
  })
  orden!: number;

  @ApiProperty({
    description:
      'Indica si la categoría está disponible para asignación y filtro',
    example: true,
  })
  activo!: boolean;
}
