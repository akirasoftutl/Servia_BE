import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Respuesta de la creación de un servicio (POST /negocios/mio/servicios).
 * Incluye los metadatos del servicio recién creado (RN-17, RN-23, RN-24).
 * El listado de servicios usa `RespuestaServicioDto`, que es más corto.
 */
export class RespuestaServicioCreadoDto {
  @ApiProperty({
    description:
      'Identificador único del servicio (ID del documento en Firestore)',
    example: 'srv_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del servicio',
    example: 'Corte de cabello clásico',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Descripción del servicio',
    example: 'Lavado, corte tradicional con tijera o máquina y peinado final.',
  })
  descripcion!: string;

  @ApiProperty({
    description: 'Precio del servicio',
    example: 150,
  })
  precio!: number;

  @ApiProperty({
    description: 'Duración estimada en minutos',
    example: 45,
  })
  duracionMin!: number;

  @ApiProperty({
    description: 'Indica si el servicio está activo para recibir reservas',
    example: true,
  })
  activo!: boolean;

  @ApiProperty({
    description:
      'Indica si el servicio ha tenido reservas en su historial (RN-23, RN-24)',
    example: false,
  })
  tuvoReservas!: boolean;

  @ApiPropertyOptional({
    description: 'Fecha y hora de creación en formato ISO',
    example: '2026-10-15T12:00:00.000Z',
  })
  creadoEn?: string;

  @ApiPropertyOptional({
    description: 'Fecha y hora de última actualización en formato ISO',
    example: '2026-10-15T12:00:00.000Z',
  })
  actualizadoEn?: string;
}
