import { ApiProperty } from '@nestjs/swagger';

// Una reserva Pendiente o Confirmada que impide eliminar la cuenta (HU-C14).
export class ReservaQueImpideDto {
  @ApiProperty({
    description: 'Identificador de la reserva',
    example: 'a1b2c3',
  })
  id!: string;

  @ApiProperty({
    description: 'Folio que ve el cliente',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({ enum: ['pendiente', 'confirmada'], example: 'confirmada' })
  estado!: 'pendiente' | 'confirmada';

  @ApiProperty({
    description: 'Inicio de la cita en UTC (ISO 8601)',
    example: '2026-11-30T16:00:00.000Z',
  })
  inicio!: string;
}

// Cuerpo del 409 de DELETE /usuarios/yo (HU-C14, T18).
export class ConflictoEliminarCuentaDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({
    example:
      'No puedes eliminar tu cuenta porque tienes reservas pendientes o confirmadas: SRV-7KQ2MX, SRV-4HM8TZ. Cancélalas o espera a que terminen.',
  })
  message!: string;

  @ApiProperty({ example: 'Conflict' })
  error!: string;

  @ApiProperty({
    description: 'Cuántas reservas por atender tiene en total',
    example: 2,
  })
  total!: number;

  @ApiProperty({
    description:
      'Las reservas que debe cancelar (o esperar), la más cercana primero; hasta 10.',
    type: [ReservaQueImpideDto],
  })
  reservas!: ReservaQueImpideDto[];
}
