import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Min, Max } from 'class-validator';

// HU-N104: caja aproximada de México acordada por el PO; mapa numérico, no GeoPoint.
export class UbicacionDto {
  @ApiProperty({
    description: 'Latitud en México; se redondea a 6 decimales.',
    minimum: 14.5,
    maximum: 32.8,
    example: 21.123456,
  })
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'La latitud es obligatoria y debe ser un número finito.' },
  )
  @Min(14.5, {
    message: 'La latitud debe estar dentro de México (14.5 a 32.8).',
  })
  @Max(32.8, {
    message: 'La latitud debe estar dentro de México (14.5 a 32.8).',
  })
  lat!: number;

  @ApiProperty({
    description: 'Longitud en México; se redondea a 6 decimales.',
    minimum: -118.5,
    maximum: -86.5,
    example: -101.678901,
  })
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'La longitud es obligatoria y debe ser un número finito.' },
  )
  @Min(-118.5, {
    message: 'La longitud debe estar dentro de México (-118.5 a -86.5).',
  })
  @Max(-86.5, {
    message: 'La longitud debe estar dentro de México (-118.5 a -86.5).',
  })
  lng!: number;
}
