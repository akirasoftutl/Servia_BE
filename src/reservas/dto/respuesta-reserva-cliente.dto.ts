import { ApiProperty } from '@nestjs/swagger';
import type { EstadoReserva } from './listar-reservas-negocio.dto.js';

/** Copia del servicio guardada en la reserva al momento de solicitarla. */
export class ServicioReservaClienteDto {
  @ApiProperty({
    description: 'Id del servicio reservado (snapshot de la reserva).',
    example: 'srv_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del servicio reservado.',
    example: 'Corte de cabello clásico',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Precio del servicio al momento de reservar.',
    type: Number,
    nullable: true,
    example: 150,
  })
  precio!: number | null;

  @ApiProperty({
    description: 'Duración del servicio en minutos.',
    type: Number,
    nullable: true,
    example: 45,
  })
  duracionMin!: number | null;
}

export class NegocioReservaClienteDto {
  @ApiProperty({
    description: 'Id del negocio donde se reservó el servicio.',
    example: 'neg_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del negocio; vacío si el negocio ya no existe (D5).',
    example: 'Salón Bella',
  })
  nombre!: string;
}

export class ReservaClienteDto {
  @ApiProperty({
    description: 'Identificador único de la reserva.',
    example: 'res_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Folio corto que se muestra al cliente.',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({
    description: 'Estado efectivo de la reserva (RN-58).',
    enum: [
      'pendiente',
      'confirmada',
      'rechazada',
      'rechazada_vencimiento',
      'cancelada',
      'completada',
    ],
    example: 'pendiente',
  })
  estado!: EstadoReserva;

  @ApiProperty({
    description: 'Inicio de la cita en UTC (ISO 8601).',
    example: '2026-11-10T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fin de la cita en UTC (ISO 8601).',
    example: '2026-11-10T17:00:00.000Z',
  })
  fin!: string;

  @ApiProperty({ type: ServicioReservaClienteDto })
  servicio!: ServicioReservaClienteDto;

  @ApiProperty({ type: NegocioReservaClienteDto })
  negocio!: NegocioReservaClienteDto;
}

export class RespuestaReservasClienteDto {
  @ApiProperty({ type: [ReservaClienteDto] })
  items!: ReservaClienteDto[];

  @ApiProperty({
    description:
      'Id de la última reserva de la página si hay más resultados; null al terminar.',
    type: String,
    nullable: true,
  })
  siguiente!: string | null;
}
