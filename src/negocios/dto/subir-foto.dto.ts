import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const TIPOS_FOTO = ['portada', 'galeria'] as const;

export type TipoFoto = (typeof TIPOS_FOTO)[number];

export class SubirFotoDto {
  @ApiProperty({
    description: 'Tipo de foto que se está subiendo',
    enum: TIPOS_FOTO,
    example: 'portada',
  })
  @IsIn(TIPOS_FOTO, {
    message: 'El tipo de foto debe ser "portada" o "galeria".',
  })
  tipo!: TipoFoto;
}
