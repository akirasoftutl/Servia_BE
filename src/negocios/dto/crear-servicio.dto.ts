import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { CamposCategoriaServicioDto } from './campos-categoria-servicio.js';

export class CrearServicioDto extends CamposCategoriaServicioDto {
  @ApiProperty({
    description: 'Nombre comercial del servicio',
    example: 'Corte de cabello clásico',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El nombre del servicio debe ser texto.' })
  @IsNotEmpty({ message: 'El nombre del servicio es obligatorio.' })
  @Matches(/\S/, {
    message:
      'El nombre del servicio no puede contener solo espacios en blanco.',
  })
  @MaxLength(100, { message: 'El nombre no puede exceder 100 caracteres.' })
  nombre!: string;

  @ApiProperty({
    description: 'Descripción detallada de lo que incluye el servicio (RN-18)',
    example: 'Lavado, corte tradicional con tijera o máquina y peinado final.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La descripción del servicio debe ser texto.' })
  @IsNotEmpty({ message: 'La descripción del servicio es obligatoria.' })
  @Matches(/\S/, {
    message: 'La descripción no puede contener solo espacios en blanco.',
  })
  @MaxLength(500, {
    message: 'La descripción no puede exceder 500 caracteres.',
  })
  descripcion!: string;

  @ApiProperty({
    description: 'Precio en moneda local. Mayor o igual a 0 (RN-19)',
    example: 150,
  })
  @IsNotEmpty({ message: 'El precio es obligatorio.' })
  @IsNumber({}, { message: 'El precio debe ser un número.' })
  @Min(0, { message: 'El precio debe ser un número mayor o igual a 0.' })
  precio!: number;

  @ApiProperty({
    description:
      'Duración estimada del servicio en minutos. Entero mayor a 0 (RN-20)',
    example: 45,
  })
  @IsNotEmpty({ message: 'La duración es obligatoria.' })
  @IsInt({ message: 'La duración debe ser un número entero de minutos.' })
  @Min(1, { message: 'La duración debe ser un entero mayor a 0.' })
  duracionMin!: number;
}
