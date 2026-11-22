import { UbicacionDto } from './ubicacion.dto.js';
import { Type } from 'class-transformer';
import { DireccionDto } from './direccion.dto.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsObject,
  ValidateIf,
  ValidateNested,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ActualizarPerfilDto {
  @ApiPropertyOptional({
    description: 'Nombre comercial del negocio',
    example: 'Barbería El Bigote',
  })
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres.' })
  @MaxLength(100, { message: 'El nombre no puede exceder 100 caracteres.' })
  nombre?: string;

  @ApiPropertyOptional({
    description: 'Descripción de los servicios o giro del negocio',
    example: 'Cortes clásicos, afeitado tradicional y cuidado de la barba.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500, {
    message: 'La descripción no puede exceder 500 caracteres.',
  })
  descripcion?: string;

  @ApiPropertyOptional({
    description:
      'ID de la categoría en el catálogo del sector (categorias/{id})',
    example: 'cabello-barba',
  })
  @IsOptional()
  @IsString()
  categoriaId?: string;

  @ApiPropertyOptional({
    description: 'Alias de categoriaId para retrocompatibilidad',
    example: 'cabello-barba',
  })
  @IsOptional()
  @IsString()
  categoria?: string;

  @ApiPropertyOptional({
    description: 'Teléfono de contacto de 10 dígitos',
    example: '4771234567',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{10}$/, {
    message: 'El teléfono debe contener exactamente 10 dígitos numéricos.',
  })
  telefono?: string;

  @ApiPropertyOptional({
    description: 'Correo electrónico público de contacto del negocio',
    example: 'contacto@elbigote.mx',
  })
  @IsOptional()
  @IsEmail({}, { message: 'El correo de contacto debe ser un correo válido.' })
  correoContacto?: string;

  @ApiPropertyOptional({
    description: 'Dirección física del establecimiento por campos',
    type: DireccionDto,
  })
  @ValidateIf((_objeto, valor) => valor !== undefined)
  @IsObject({
    message: 'La dirección debe ser un objeto con sus campos obligatorios.',
  })
  @ValidateNested({ message: 'La dirección debe ser un objeto válido.' })
  @Type(() => DireccionDto)
  direccion?: DireccionDto;

  @ApiPropertyOptional({
    type: UbicacionDto,
    nullable: true,
    description:
      'Ubicación opcional: omitida conserva, null borra, objeto guarda. Si cambia la dirección sin enviarla, se borra. No es requisito de RN-10 (D8, HU-N104).',
  })
  @ValidateIf((_objeto, valor) => valor !== undefined && valor !== null)
  @IsObject({
    message: 'La ubicación debe ser un objeto con latitud y longitud.',
  })
  @ValidateNested({ message: 'La ubicación debe ser un objeto válido.' })
  @Type(() => UbicacionDto)
  ubicacion?: UbicacionDto | null;
}
