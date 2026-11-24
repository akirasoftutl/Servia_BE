import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsByteLength,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';

export const ORDENES_NEGOCIOS = ['nombre', 'recientes'] as const;
export type OrdenNegocios = (typeof ORDENES_NEGOCIOS)[number];

export class ListarNegociosDto {
  @ApiPropertyOptional({
    description:
      'Texto de búsqueda por negocio o servicio; vacío equivale a listar todos.',
    minLength: 2,
    maxLength: 50,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser un texto.' })
  @MinLength(2, { message: 'La búsqueda debe tener al menos 2 caracteres.' })
  @MaxLength(50, {
    message: 'La búsqueda debe tener como máximo 50 caracteres.',
  })
  q?: string;

  @ApiPropertyOptional({
    description: 'Id de una categoría activa del catálogo.',
  })
  @IsOptional()
  @IsString({ message: 'La categoría debe ser un texto.' })
  @IsNotEmpty({ message: 'La categoría no debe estar vacía.' })
  @IsByteLength(1, 1500, {
    message: 'La categoría debe tener entre 1 y 1500 bytes UTF-8.',
  })
  @Matches(/^(?!\.\.?$)(?!__.*__$)[^/]+$/, {
    message:
      'La categoría debe ser un id válido, sin diagonales (/) ni nombres reservados.',
  })
  categoriaId?: string;

  @ApiPropertyOptional({
    enum: ORDENES_NEGOCIOS,
    default: 'nombre',
    description:
      'Orden de la lista (HU-C21): nombre es de la A a la Z; recientes muestra primero los negocios registrados más recientemente. El cursor solo sirve con el mismo orden con el que se obtuvo.',
  })
  @IsOptional()
  @IsIn(ORDENES_NEGOCIOS, { message: 'El orden debe ser nombre o recientes.' })
  orden?: OrdenNegocios;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'Cantidad de negocios por página.',
    default: 20,
    minimum: 1,
    maximum: 50,
  })
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un entero.' })
  @Min(1, { message: 'El límite debe ser al menos 1.' })
  @Max(50, { message: 'El límite debe ser como máximo 50.' })
  limite: number = 20;

  @ApiPropertyOptional({
    description: 'Id del último negocio de la página anterior.',
  })
  @IsOptional()
  @IsString({ message: 'El cursor debe ser un texto.' })
  @IsNotEmpty({ message: 'El cursor no debe estar vacío.' })
  @IsByteLength(1, 1500, {
    message: 'El cursor debe tener entre 1 y 1500 bytes UTF-8.',
  })
  @Matches(/^(?!\.\.?$)(?!__.*__$)[^/]+$/, {
    message:
      'El cursor debe ser un id válido de negocio, sin diagonales (/) ni nombres reservados.',
  })
  cursor?: string;
}
