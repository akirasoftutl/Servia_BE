import { ApiProperty } from '@nestjs/swagger';

/** Respuesta de `POST /reservas` (MVP-18). */
export class RespuestaReservaCreadaDto {
  @ApiProperty({ example: 'Xb3kR9...' })
  id!: string;

  @ApiProperty({
    description: 'Folio único de la reserva.',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({
    description: 'Toda reserva nueva es Pendiente (RN-55).',
    example: 'pendiente',
  })
  estado!: 'pendiente';

  @ApiProperty({
    description: 'Inicio en ISO 8601 (UTC).',
    example: '2026-11-10T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fin = inicio + duración del servicio (UTC).',
    example: '2026-11-10T17:00:00.000Z',
  })
  fin!: string;

  @ApiProperty({
    description: 'Precio del servicio al momento de reservar.',
    example: 150,
  })
  precio!: number;

  @ApiProperty({
    description: 'Duración del servicio al momento de reservar.',
    example: 60,
  })
  duracionMin!: number;

  @ApiProperty({
    description:
      'Hasta cuándo puede responder el negocio: min(creada + 2 h, inicio) (RN-57).',
    example: '2026-11-10T14:00:00.000Z',
  })
  venceEn!: string;
}
