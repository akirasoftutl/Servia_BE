import { ApiProperty } from '@nestjs/swagger';
import {
  ESTADOS_RESERVA,
  type EstadoReserva,
} from '../../reservas/dto/listar-reservas-negocio.dto.js';

export class ClienteNegocioDto {
  @ApiProperty() clienteUid: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ type: String, nullable: true }) telefono: string | null;
  @ApiProperty({ type: String, nullable: true }) correo: string | null;
  @ApiProperty() totalReservas: number;
  @ApiProperty({
    description: 'Reservas Completadas (0 hasta BE#88 / MVP-27).',
  })
  completadas: number;
  @ApiProperty({ description: 'Solo Canceladas; excluye Rechazadas.' })
  canceladas: number;
  @ApiProperty({
    description: 'Mayor inicio en cualquier estado, incluso futuro.',
  })
  ultimaReserva: string;
}
export class RespuestaClientesNegocioDto {
  @ApiProperty({ type: [ClienteNegocioDto] }) items: ClienteNegocioDto[];
  @ApiProperty({ type: String, nullable: true }) siguiente: string | null;
}
export class ReservaHistorialClienteDto {
  @ApiProperty() id: string;
  @ApiProperty() folio: string;
  @ApiProperty() servicioNombre: string;
  @ApiProperty() inicio: string;
  @ApiProperty() fin: string;
  @ApiProperty({ enum: ESTADOS_RESERVA }) estado: EstadoReserva;
  @ApiProperty({ type: String, nullable: true }) motivo: string | null;
}
export class RespuestaHistorialClienteDto {
  @ApiProperty({ type: ClienteNegocioDto }) cliente: ClienteNegocioDto;
  @ApiProperty({ type: [ReservaHistorialClienteDto] })
  items: ReservaHistorialClienteDto[];
  @ApiProperty({ type: String, nullable: true }) siguiente: string | null;
}
