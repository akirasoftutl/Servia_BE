import { ApiProperty } from '@nestjs/swagger';
import type { EstadoReserva } from './listar-reservas-negocio.dto.js';

export class ClienteReservaDto {
  @ApiProperty({
    description: 'Nombre del cliente que solicitó la reserva.',
    example: 'Juan Pérez',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Teléfono de contacto del cliente.',
    type: String,
    nullable: true,
    example: '4771234567',
  })
  telefono!: string | null;
}

export class ServicioReservaDto {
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

export class ReservaNegocioDto {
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
    description: 'Estado efectivo de la reserva.',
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
    example: '2026-11-02T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fin de la cita en UTC (ISO 8601).',
    example: '2026-11-02T17:00:00.000Z',
  })
  fin!: string;

  @ApiProperty({ type: ServicioReservaDto })
  servicio!: ServicioReservaDto;

  @ApiProperty({ type: ClienteReservaDto })
  cliente!: ClienteReservaDto;

  @ApiProperty({
    description:
      'Momento máximo para responder una solicitud pendiente (ISO 8601).',
    type: String,
    nullable: true,
    example: '2026-11-02T14:00:00.000Z',
  })
  venceEn!: string | null;

  @ApiProperty({
    description:
      'Segundos que quedan para responder una solicitud pendiente; 0 si venció.',
    type: Number,
    nullable: true,
    example: 3600,
  })
  segundosRestantes!: number | null;
}

export class RespuestaReservasNegocioDto {
  @ApiProperty({ type: [ReservaNegocioDto] })
  items!: ReservaNegocioDto[];

  @ApiProperty({
    description:
      'Id de la última reserva de la página si hay más resultados; null al terminar.',
    type: String,
    nullable: true,
  })
  siguiente!: string | null;
}
