import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';
import { NegocioPublicoDto } from './respuesta-negocios.dto.js';
import { UbicacionDto } from './ubicacion.dto.js';

const numeroConsulta = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? Number(value) : NaN;

export class NegociosCercanosDto {
  @ApiProperty({
    description: 'Latitud del cliente. No se guarda ni se registra.',
    minimum: -90,
    maximum: 90,
  })
  @Transform(numeroConsulta)
  @IsNumber({}, { message: 'La latitud debe ser numérica.' })
  @Min(-90, { message: 'La latitud debe estar entre -90 y 90.' })
  @Max(90, { message: 'La latitud debe estar entre -90 y 90.' })
  lat!: number;

  @ApiProperty({
    description: 'Longitud del cliente. No se guarda ni se registra.',
    minimum: -180,
    maximum: 180,
  })
  @Transform(numeroConsulta)
  @IsNumber({}, { message: 'La longitud debe ser numérica.' })
  @Min(-180, { message: 'La longitud debe estar entre -180 y 180.' })
  @Max(180, { message: 'La longitud debe estar entre -180 y 180.' })
  lng!: number;

  @ApiPropertyOptional({
    description: 'Radio en kilómetros, mayor que cero y hasta 20.',
    default: 5,
    minimum: 0,
    exclusiveMinimum: true,
    maximum: 20,
  })
  @Transform(numeroConsulta)
  @IsNumber({}, { message: 'El radio debe ser numérico.' })
  @Min(Number.MIN_VALUE, { message: 'El radio debe ser mayor que 0.' })
  @Max(20, { message: 'El radio debe ser como máximo 20 km.' })
  radioKm = 5;
}

export class NegocioCercanoDto extends NegocioPublicoDto {
  @ApiProperty({
    type: UbicacionDto,
    nullable: true,
    description: 'Ubicación del negocio ({ lat, lng }); null si no es válida.',
  })
  ubicacion!: UbicacionDto | null;

  @ApiProperty({
    description: 'Distancia en kilómetros, redondeada a un decimal.',
    example: 1.2,
  })
  distanciaKm!: number;
}

export class RespuestaNegociosCercanosDto {
  @ApiProperty({
    type: [NegocioCercanoDto],
    description:
      'Hasta 50 negocios visibles por distancia ascendente, sin cursor.',
  })
  items!: NegocioCercanoDto[];
}
