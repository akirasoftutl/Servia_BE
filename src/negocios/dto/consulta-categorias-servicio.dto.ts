import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ConsultaCategoriasServicioDto {
  @ApiPropertyOptional({
    description:
      'Categoría del negocio (id de `GET /categorias`). Si se manda, solo las categorías de servicio de esa categoría; si no existe, 404. Sin ella, todas.',
    example: 'cabello-barba',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La categoría debe ser un texto.' })
  @IsNotEmpty({ message: 'La categoría no debe estar vacía.' })
  categoriaId?: string;
}
