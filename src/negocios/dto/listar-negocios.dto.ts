import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsByteLength,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class ListarNegociosDto {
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
