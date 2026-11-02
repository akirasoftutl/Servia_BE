import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export const ESTADOS_MEXICO = [
  'Aguascalientes',
  'Baja California',
  'Baja California Sur',
  'Campeche',
  'Chiapas',
  'Chihuahua',
  'Ciudad de México',
  'Coahuila',
  'Colima',
  'Durango',
  'Estado de México',
  'Guanajuato',
  'Guerrero',
  'Hidalgo',
  'Jalisco',
  'Michoacán',
  'Morelos',
  'Nayarit',
  'Nuevo León',
  'Oaxaca',
  'Puebla',
  'Querétaro',
  'Quintana Roo',
  'San Luis Potosí',
  'Sinaloa',
  'Sonora',
  'Tabasco',
  'Tamaulipas',
  'Tlaxcala',
  'Veracruz',
  'Yucatán',
  'Zacatecas',
] as const;

const recortar = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class DireccionDto {
  @ApiProperty({
    example: 'Blvd. Adolfo López Mateos',
    minLength: 2,
    maxLength: 100,
  })
  @Transform(recortar)
  @IsString({ message: 'El campo calle debe ser texto.' })
  @Length(2, 100, {
    message: 'El campo calle debe tener entre 2 y 100 caracteres.',
  })
  calle!: string;

  @ApiProperty({ example: '123', minLength: 1, maxLength: 10 })
  @Transform(recortar)
  @IsString({ message: 'El campo numeroExterior debe ser texto.' })
  @Length(1, 10, {
    message: 'El campo numeroExterior debe tener entre 1 y 10 caracteres.',
  })
  numeroExterior!: string;

  @ApiPropertyOptional({ example: '4', maxLength: 10 })
  @Transform(recortar)
  @ValidateIf((_objeto, valor) => valor !== undefined)
  @IsString({ message: 'El campo numeroInterior debe ser texto.' })
  @MaxLength(10, {
    message: 'El campo numeroInterior no puede exceder 10 caracteres.',
  })
  numeroInterior?: string;

  @ApiProperty({ example: 'Centro', minLength: 2, maxLength: 80 })
  @Transform(recortar)
  @IsString({ message: 'El campo colonia debe ser texto.' })
  @Length(2, 80, {
    message: 'El campo colonia debe tener entre 2 y 80 caracteres.',
  })
  colonia!: string;

  @ApiProperty({
    example: '37000',
    minLength: 5,
    maxLength: 5,
    pattern: '^\\d{5}$',
  })
  @Transform(recortar)
  @IsString({ message: 'El campo codigoPostal debe ser texto.' })
  @Matches(/^\d{5}$/, {
    message: 'El código postal debe contener exactamente 5 dígitos.',
  })
  codigoPostal!: string;

  @ApiProperty({ example: 'León', minLength: 2, maxLength: 80 })
  @Transform(recortar)
  @IsString({ message: 'El campo municipio debe ser texto.' })
  @Length(2, 80, {
    message: 'El campo municipio debe tener entre 2 y 80 caracteres.',
  })
  municipio!: string;

  @ApiProperty({ example: 'Guanajuato', enum: ESTADOS_MEXICO })
  @Transform(recortar)
  @IsString({ message: 'El campo estado debe ser texto.' })
  @IsIn(ESTADOS_MEXICO, {
    message:
      'El estado debe ser una de las 32 entidades federativas de México.',
  })
  estado!: string;
}
