import { ApiProperty } from '@nestjs/swagger';

/** Respuesta de `PATCH /reservas/mias/:id/cancelar` (MVP-21). */
export class RespuestaCancelacionClienteDto {
  @ApiProperty({ example: 'Xb3kR9...' })
  id!: string;

  @ApiProperty({
    description: 'Folio único de la reserva.',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({ example: 'cancelada' })
  estado!: 'cancelada';

  @ApiProperty({ description: 'Quién canceló.', example: 'cliente' })
  canceladaPor!: 'cliente';

  @ApiProperty({
    description: 'Momento de la cancelación en UTC ISO 8601.',
    example: '2026-11-09T15:00:00.000Z',
  })
  canceladaEn!: string;
}
