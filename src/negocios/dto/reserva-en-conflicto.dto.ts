import { ApiProperty } from '@nestjs/swagger';

export class SnapshotServicioReservaDto {
  @ApiProperty({
    description: 'Nombre del servicio reservado',
    example: 'Corte de cabello clásico',
  })
  nombre!: string;
}

export class ReservaEnConflictoDto {
  @ApiProperty({
    description: 'Identificador de la reserva en conflicto',
    example: 'res_abc123',
  })
  id!: string;

  @ApiProperty({
    description: 'Folio público de la reserva',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({
    description: 'Fecha y hora de inicio de la cita en formato UTC ISO 8601',
    example: '2026-11-02T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fecha y hora de fin de la cita en formato UTC ISO 8601',
    example: '2026-11-02T16:45:00.000Z',
  })
  fin!: string;

  @ApiProperty({
    description: 'Servicio de la reserva',
    type: SnapshotServicioReservaDto,
  })
  servicio!: SnapshotServicioReservaDto;

  @ApiProperty({
    description: 'Estado de la reserva (pendiente o confirmada)',
    example: 'pendiente',
  })
  estado!: string;
}
