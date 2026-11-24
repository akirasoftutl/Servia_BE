import { ApiProperty } from '@nestjs/swagger';
import { RespuestaReservaCreadaDto } from './respuesta-reserva-creada.dto.js';

/** Respuesta de `PATCH /reservas/mias/:id/reprogramar` (HU-C71 a HU-C73). */
export class RespuestaReprogramacionDto extends RespuestaReservaCreadaDto {
  @ApiProperty({
    description:
      'Instante en que el cliente reprogramó la reserva, en UTC ISO 8601.',
    example: '2026-11-09T15:00:00.000Z',
  })
  reprogramadaEn!: string;
}
