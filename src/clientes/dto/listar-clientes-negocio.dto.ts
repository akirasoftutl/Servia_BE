import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  ESTADOS_RESERVA,
  type EstadoReserva,
} from '../../reservas/dto/listar-reservas-negocio.dto.js';

export class PaginaClientesDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un entero.' })
  @Min(1, { message: 'El límite debe ser al menos 1.' })
  @Max(50, { message: 'El límite debe ser como máximo 50.' })
  limite: number = 20;

  @ApiPropertyOptional({ description: 'Cursor opaco de la página anterior.' })
  @IsOptional()
  @IsString({ message: 'El cursor debe ser un texto.' })
  @Length(1, 2000, {
    message: 'El cursor debe tener entre 1 y 2000 caracteres.',
  })
  cursor?: string;
}

export class ListarClientesNegocioDto extends PaginaClientesDto {
  @ApiPropertyOptional({
    description:
      'Nombre que contiene este texto, sin distinguir mayúsculas ni acentos.',
    minLength: 2,
    maxLength: 50,
  })
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser un texto.' })
  @Length(2, 50, { message: 'La búsqueda debe tener entre 2 y 50 caracteres.' })
  q?: string;
}

export class ListarHistorialClienteDto extends PaginaClientesDto {
  @ApiPropertyOptional({
    enum: ESTADOS_RESERVA,
    description: 'Estado efectivo de la reserva (RN-48).',
  })
  @IsOptional()
  @IsIn(ESTADOS_RESERVA, { message: 'El estado de la reserva no es válido.' })
  estado?: EstadoReserva;
}
