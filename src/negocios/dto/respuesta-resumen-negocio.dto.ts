import { ApiProperty } from '@nestjs/swagger';

export class ProximaReservaDto {
  @ApiProperty({
    description: 'Id del documento de la reserva.',
    example: 'res_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Folio de la reserva.',
    example: 'SRV-7KQ3',
  })
  folio!: string;

  @ApiProperty({
    description: 'Nombre del cliente que hizo la reserva.',
    example: 'Juan Pérez',
  })
  clienteNombre!: string;

  @ApiProperty({
    description: 'Nombre del servicio reservado (snapshot de la reserva).',
    example: 'Corte de cabello clásico',
  })
  servicioNombre!: string;

  @ApiProperty({
    description: 'Inicio de la cita en ISO 8601 (UTC).',
    example: '2026-11-20T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fin de la cita en ISO 8601 (UTC).',
    example: '2026-11-20T17:00:00.000Z',
  })
  fin!: string;
}

export class RespuestaResumenNegocioDto {
  @ApiProperty({
    description:
      'Solicitudes Pendientes vigentes: una Pendiente con venceEn pasado no cuenta (RN-48).',
    example: 3,
  })
  pendientes!: number;

  @ApiProperty({
    description:
      'Reservas Confirmadas o Completadas con inicio dentro del día de hoy en la zona del negocio (America/Mexico_City por omisión).',
    example: 4,
  })
  hoy!: number;

  @ApiProperty({
    description:
      'Reservas Confirmadas con inicio desde ahora hasta 7 días (7 × 24 h) después, sin incluir el límite.',
    example: 12,
  })
  proximos7Dias!: number;

  @ApiProperty({
    description: 'Servicios del negocio con activo: true.',
    example: 5,
  })
  serviciosPublicados!: number;

  @ApiProperty({
    description:
      'Clientes distintos con al menos una reserva Completada (RN-51). Vale 0 mientras no exista MVP-27.',
    example: 0,
  })
  clientesAtendidos!: number;

  @ApiProperty({
    description:
      'Las próximas 5 reservas Confirmadas desde ahora, por inicio ascendente.',
    type: [ProximaReservaDto],
  })
  proximas!: ProximaReservaDto[];

  @ApiProperty({
    description: 'Momento en que se calculó el resumen, en ISO 8601 (UTC).',
    example: '2026-11-19T18:00:00.000Z',
  })
  generadoEn!: string;
}
