import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CancelarReservaNegocioDto {
  @ApiProperty({
    description: 'Motivo por el cual el negocio cancela la reserva',
    example: 'Se cerró el local por mantenimiento.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El motivo debe ser texto.' })
  @IsNotEmpty({ message: 'El motivo es obligatorio.' })
  @MaxLength(500, { message: 'El motivo no puede exceder 500 caracteres.' })
  motivo!: string;
}
