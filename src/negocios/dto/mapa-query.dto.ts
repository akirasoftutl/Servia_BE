import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, Min, Max } from 'class-validator';

const numero = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? Number(value) : NaN;

export class MapaQueryDto {
  @ApiPropertyOptional({
    description: 'El ancho del mapa.',
    minimum: 100,
    maximum: 640,
    default: 600,
  })
  @Transform(numero)
  @IsInt({ message: 'El ancho debe ser un número entero.' })
  @Min(100, { message: 'El ancho debe estar entre 100 y 640.' })
  @Max(640, { message: 'El ancho debe estar entre 100 y 640.' })
  ancho = 600;

  @ApiPropertyOptional({
    description: 'El alto del mapa.',
    minimum: 100,
    maximum: 640,
    default: 300,
  })
  @Transform(numero)
  @IsInt({ message: 'El alto debe ser un número entero.' })
  @Min(100, { message: 'El alto debe estar entre 100 y 640.' })
  @Max(640, { message: 'El alto debe estar entre 100 y 640.' })
  alto = 300;

  @ApiPropertyOptional({
    description: 'El zoom del mapa.',
    minimum: 10,
    maximum: 19,
    default: 16,
  })
  @Transform(numero)
  @IsInt({ message: 'El zoom debe ser un número entero.' })
  @Min(10, { message: 'El zoom debe estar entre 10 y 19.' })
  @Max(19, { message: 'El zoom debe estar entre 10 y 19.' })
  zoom = 16;
}
