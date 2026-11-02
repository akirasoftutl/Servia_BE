import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty } from 'class-validator';

export class ActualizarRecepcionReservasDto {
  @ApiProperty({
    description:
      'Indica si el negocio acepta o pausa la recepción de nuevas reservas (RN-13, RN-14)',
    example: false,
  })
  @IsNotEmpty({ message: 'El campo aceptaReservas es obligatorio.' })
  @IsBoolean({
    message:
      'El campo aceptaReservas debe ser un valor booleano (true o false).',
  })
  aceptaReservas!: boolean;
}
