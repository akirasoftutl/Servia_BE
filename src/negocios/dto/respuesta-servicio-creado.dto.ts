import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CategoriaServicioAsignadaDto } from './categoria-servicio.dto.js';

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

  @ApiProperty({
    description:
      'Categoría del catálogo asignada al servicio (HU-N28); el nombre sale del catálogo al leer. null si no tiene (los servicios anteriores se leen así).',
    type: CategoriaServicioAsignadaDto,
    nullable: true,
    example: { id: 'corte-caballero', nombre: 'Corte de caballero' },
  })
  categoriaServicio!: CategoriaServicioAsignadaDto | null;

  @ApiProperty({
    description:
      'Categoría escrita por el negocio (HU-N34), hasta 40 caracteres. null si no tiene. Excluyente con `categoriaServicio`.',
    type: String,
    nullable: true,
    example: null,
  })
  categoriaPersonalizada!: string | null;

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
