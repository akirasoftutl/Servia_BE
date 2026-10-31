import { ApiProperty } from '@nestjs/swagger';

export class RespuestaRecepcionReservasDto {
  @ApiProperty({
    description: 'Estado actualizado de la recepción de reservas',
    example: false,
  })
  aceptaReservas!: boolean;
}
