import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FotoDto } from './fotos.dto.js';
import { MAX_IMAGENES_SERVICIO } from '../imagenes-servicio.util.js';

export class RespuestaServicioDto {
  @ApiProperty({
    description: 'Identificador único del servicio (ID del documento en Firestore)',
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
    description: 'Precio del servicio en moneda local (RN-19)',
    example: 150,
  })
  precio!: number;

  @ApiProperty({
    description: 'Duración estimada en minutos (RN-20)',
    example: 45,
  })
  duracionMin!: number;

  @ApiProperty({
    description: 'Indica si el servicio está activo para recibir reservas (RN-16, RN-21)',
    example: true,
  })
  activo!: boolean;

  @ApiProperty({
    description: `Imágenes del servicio en orden de subida (máximo ${MAX_IMAGENES_SERVICIO}, por confirmar con el PO). [] si no tiene (HU-N27, HU-C32)`,
    type: [FotoDto],
    example: [],
  })
  imagenes!: FotoDto[];

  @ApiPropertyOptional({
    description: 'Indica si el servicio ha tenido reservas en su historial (RN-23, D6)',
    example: false,
  })
  tuvoReservas?: boolean;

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
