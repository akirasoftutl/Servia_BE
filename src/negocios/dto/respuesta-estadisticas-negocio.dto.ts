import { ApiProperty } from '@nestjs/swagger';

export class PeriodoEstadisticasDto {
  @ApiProperty() desde!: string;
  @ApiProperty() hasta!: string;
}
export class EstadosEstadisticasDto {
  @ApiProperty() pendiente!: number;
  @ApiProperty() confirmada!: number;
  @ApiProperty() rechazada!: number;
  @ApiProperty() rechazadaVencimiento!: number;
  @ApiProperty() cancelada!: number;
  @ApiProperty() completada!: number;
}
export class CancelacionesEstadisticasDto {
  @ApiProperty({
    description:
      'Canceladas por cliente; 0 hasta BE#70. Sin canceladaPor no cuentan en ninguno de los dos grupos.',
  })
  porCliente!: number;
  @ApiProperty() porNegocio!: number;
}
export class ServicioEstadisticasDto {
  @ApiProperty() servicioId!: string;
  @ApiProperty({
    description: 'Nombre guardado en la reserva más reciente del servicio.',
  })
  nombre!: string;
  @ApiProperty({
    description: 'Pendientes vigentes, Confirmadas y Completadas.',
  })
  reservas!: number;
}
export class DiaEstadisticasDto {
  @ApiProperty() fecha!: string;
  @ApiProperty({
    description: 'Reservas de todos los estados; incluye días con cero.',
  })
  reservas!: number;
}
export class RespuestaEstadisticasNegocioDto {
  @ApiProperty({ type: PeriodoEstadisticasDto })
  periodo!: PeriodoEstadisticasDto;
  @ApiProperty({
    description: 'Reservas con inicio dentro del periodo, en cualquier estado.',
  })
  totalReservas!: number;
  @ApiProperty({ type: EstadosEstadisticasDto })
  porEstado!: EstadosEstadisticasDto;
  @ApiProperty({ type: CancelacionesEstadisticasDto })
  cancelaciones!: CancelacionesEstadisticasDto;
  @ApiProperty({
    description: 'Clientes distintos con Completadas (RN-51); 0 hasta MVP-27.',
  })
  clientesAtendidos!: number;
  @ApiProperty({
    type: [ServicioEstadisticasDto],
    maxItems: 5,
    description:
      'Orden por reservas descendente y nombre ascendente; sin servicio.id se descarta.',
  })
  serviciosMasReservados!: ServicioEstadisticasDto[];
  @ApiProperty({ type: [DiaEstadisticasDto] }) porDia!: DiaEstadisticasDto[];
}
