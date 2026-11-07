import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RechazarReservaDto {
  @ApiProperty({
    description: 'Motivo por el cual el negocio rechaza la solicitud de reserva.',
    example: 'No hay disponibilidad de personal en ese horario.',
    minLength: 1,
    maxLength: 500,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El motivo es obligatorio.' })
  @IsNotEmpty({ message: 'El motivo es obligatorio.' })
  @MaxLength(500, { message: 'El motivo no puede exceder los 500 caracteres.' })
  motivo!: string;
}
