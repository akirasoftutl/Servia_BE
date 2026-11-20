import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class CrearReporteDto {
  @ApiProperty({
    minLength: 5,
    maxLength: 100,
    example: 'Problema al consultar mi perfil',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El asunto debe ser texto.' })
  @Length(5, 100, {
    message:
      'El asunto debe tener entre 5 y 100 caracteres sin espacios en los extremos.',
  })
  asunto!: string;

  @ApiProperty({
    minLength: 20,
    maxLength: 1000,
    example: 'No puedo consultar la información de mi perfil.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La descripción debe ser texto.' })
  @Length(20, 1000, {
    message:
      'La descripción debe tener entre 20 y 1000 caracteres sin espacios en los extremos.',
  })
  descripcion!: string;
}
