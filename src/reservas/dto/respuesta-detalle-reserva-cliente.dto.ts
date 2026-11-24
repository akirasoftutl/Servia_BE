import { ApiProperty, OmitType } from '@nestjs/swagger';
import {
  NegocioReservaClienteDto,
  ReservaClienteDto,
} from './respuesta-reserva-cliente.dto.js';

export class NegocioDetalleReservaClienteDto extends NegocioReservaClienteDto {
  @ApiProperty({
    description: 'Dirección del negocio en texto; vacía si ya no existe.',
    example: 'Juárez 10, Col. Centro, 37000, León, Guanajuato',
  })
  direccionTexto!: string;

  @ApiProperty({
    description: 'Teléfono del negocio; vacío si no está disponible.',
    example: '4771234567',
  })
  telefono!: string;
}

/** Detalle propio del cliente (MVP-20); conserva la copia del servicio. */
export class RespuestaDetalleReservaClienteDto extends OmitType(
  ReservaClienteDto,
  ['negocio'] as const,
) {
  @ApiProperty({ type: NegocioDetalleReservaClienteDto })
  negocio!: NegocioDetalleReservaClienteDto;

  @ApiProperty({
    description: 'Vencimiento de la solicitud en UTC ISO 8601 (RN-57).',
    type: String,
    nullable: true,
    example: '2026-11-09T17:00:00.000Z',
  })
  venceEn!: string | null;

  @ApiProperty({
    description: 'Observaciones del cliente para el servicio.',
    type: String,
    nullable: true,
    example: 'Corte con tijera.',
  })
  observaciones!: string | null;

  @ApiProperty({
    description:
      'Motivo solo para Rechazada o Cancelada por el negocio; null en los demás casos.',
    type: String,
    nullable: true,
    example: null,
  })
  motivo!: string | null;

  @ApiProperty({
    description:
      'Si el cliente puede cancelar ahora (RN-49, RN-50); misma regla que PATCH /reservas/mias/:id/cancelar.',
    example: true,
  })
  cancelable!: boolean;

  @ApiProperty({
    description:
      'Último instante en que se puede cancelar, en UTC ISO 8601: inicio de la cita (Pendiente) o inicio menos 24 horas (Confirmada). null si el estado ya no permite cancelar.',
    type: String,
    nullable: true,
    example: '2026-11-09T16:00:00.000Z',
  })
  cancelableHasta!: string | null;

  @ApiProperty({
    description:
      'Si el cliente puede reprogramar ahora (HU-C74); misma regla que PATCH /reservas/mias/:id/reprogramar (T18): una Pendiente no vencida hasta la hora de la cita o una Confirmada hasta 24 horas antes.',
    example: false,
  })
  reprogramable!: boolean;

  @ApiProperty({
    description:
      'Último instante en que se puede reprogramar, en UTC ISO 8601: inicio menos 24 horas si está confirmada. null si el estado no lo permite.',
    type: String,
    nullable: true,
    example: '2026-11-09T16:00:00.000Z',
  })
  reprogramableHasta!: string | null;

  @ApiProperty({
    description:
      'Motivo en español cuando no se puede reprogramar (HU-C74); null cuando sí se puede.',
    type: String,
    nullable: true,
    example: 'Esta reserva ya no se puede cambiar porque está cancelada.',
  })
  motivoNoReprogramable!: string | null;
}
