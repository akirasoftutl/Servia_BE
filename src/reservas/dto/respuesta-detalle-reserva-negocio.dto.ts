import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { EstadoReserva } from './listar-reservas-negocio.dto.js';
import { ServicioReservaDto } from './respuesta-reserva-negocio.dto.js';

export class ClienteDetalleReservaDto {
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

  @ApiProperty({
    description: 'Correo electrónico de contacto del cliente.',
    type: String,
    nullable: true,
    example: 'juan@example.com',
  })
  correo!: string | null;
}

export class RespuestaDetalleReservaNegocioDto {
  @ApiProperty({
    description: 'Identificador único de la reserva en Firestore.',
    example: 'res_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Folio público de la reserva (sin caracteres ambiguos).',
    example: 'SRV-7KQ2MX',
  })
  folio!: string;

  @ApiProperty({
    description:
      'Estado efectivo de la reserva (una pendiente vencida viene como rechazada_vencimiento).',
    example: 'pendiente',
  })
  estado!: EstadoReserva;

  @ApiProperty({
    description: 'Inicio de la cita en formato UTC ISO 8601.',
    example: '2026-11-02T16:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fin de la cita en formato UTC ISO 8601.',
    example: '2026-11-02T16:45:00.000Z',
  })
  fin!: string;

  @ApiProperty({
    description: 'Servicio reservado (snapshot guardado en la reserva).',
    type: ServicioReservaDto,
  })
  servicio!: ServicioReservaDto;

  @ApiProperty({
    description: 'Datos de contacto del cliente que solicitó la reserva.',
    type: ClienteDetalleReservaDto,
  })
  cliente!: ClienteDetalleReservaDto;

  @ApiProperty({
    description:
      'Momento máximo en que una solicitud pendiente puede ser aceptada (UTC ISO 8601).',
    type: String,
    nullable: true,
    example: '2026-11-02T14:00:00.000Z',
  })
  venceEn!: string | null;

  @ApiProperty({
    description:
      'Segundos restantes antes del vencimiento. 0 si ya venció, null si no aplica.',
    type: Number,
    nullable: true,
    example: 7200,
  })
  segundosRestantes!: number | null;

  @ApiPropertyOptional({
    description: 'Observaciones del cliente para el servicio.',
    type: String,
    nullable: true,
    example: 'Corte con tijera, no máquina.',
  })
  observaciones?: string | null;

  @ApiPropertyOptional({
    description: 'Motivo de rechazo o cancelación de la reserva.',
    type: String,
    nullable: true,
    example: null,
  })
  motivo?: string | null;
}
