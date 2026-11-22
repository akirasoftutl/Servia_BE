import { UbicacionDto } from './ubicacion.dto.js';
import { DireccionDto } from './direccion.dto.js';
import { FotosNegocioDto } from './fotos.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RespuestaPerfilDto {
  @ApiPropertyOptional({
    description: 'Identificador del negocio',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  id?: string;

  @ApiProperty({
    description: 'UID del dueño en Firebase Authentication (y ID del negocio)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  uidDueno!: string;

  @ApiProperty({
    description: 'Nombre comercial del negocio',
    example: 'Barbería El Bigote',
  })
  nombre!: string;

  @ApiPropertyOptional({
    description: 'Descripción del negocio',
    example: 'Cortes clásicos, afeitado tradicional y cuidado de la barba.',
  })
  descripcion?: string;

  @ApiPropertyOptional({
    description: 'ID de la categoría asignada',
    example: 'cabello-barba',
  })
  categoriaId?: string;

  @ApiPropertyOptional({
    description: 'Alias de categoriaId para retrocompatibilidad',
    example: 'cabello-barba',
  })
  categoria?: string;

  @ApiProperty({
    description: 'Teléfono de contacto',
    example: '4771234567',
  })
  telefono!: string;

  @ApiPropertyOptional({
    description: 'Correo electrónico de contacto',
    example: 'contacto@elbigote.mx',
  })
  correoContacto?: string;

  @ApiProperty({
    description:
      'Dirección estructurada; null para datos anteriores sin desglosar',
    type: DireccionDto,
    nullable: true,
  })
  direccion!: DireccionDto | null;

  @ApiProperty({
    type: UbicacionDto,
    nullable: true,
    description:
      'Ubicación del negocio; null si no existe (HU-N104). No afecta RN-10 ni visible.',
  })
  ubicacion!: UbicacionDto | null;

  @ApiProperty({
    description:
      'Dirección lista para mostrar, armada por la API o conservada de datos anteriores',
    example:
      'Blvd. Adolfo López Mateos 123 Int. 4, Col. Centro, 37000, León, Guanajuato',
  })
  direccionTexto!: string;

  @ApiProperty({
    description: 'Zona horaria IANA para la agenda del negocio',
    example: 'America/Mexico_City',
  })
  zonaHoraria!: string;

  @ApiProperty({
    description: 'Indica si la cuenta del negocio está activa en la plataforma',
    example: true,
  })
  activo!: boolean;

  @ApiProperty({
    description:
      'Indica si el negocio completó los 6 campos requeridos por RN-10 para publicar servicios',
    example: false,
  })
  perfilCompleto!: boolean;

  @ApiProperty({
    description:
      'Lista de nombres de los campos de RN-10 que faltan por completar',
    example: ['descripcion', 'categoriaId', 'correoContacto', 'direccion'],
  })
  camposFaltantes!: string[];

  @ApiProperty({
    description:
      'Indica si el negocio es visible en el catálogo y búsqueda (activo && perfilCompleto && serviciosActivos > 0)',
    example: false,
  })
  visible!: boolean;

  @ApiProperty({
    description: 'Indica si el negocio acepta nuevas reservas',
    example: true,
  })
  aceptaReservas!: boolean;

  @ApiProperty({
    description: 'Indica si el negocio ha configurado su horario semanal',
    example: false,
  })
  tieneHorario!: boolean;

  @ApiProperty({
    description:
      'Fotos del negocio: portada (o null) y galería (máximo 5, vacía si no hay)',
    type: FotosNegocioDto,
  })
  fotos!: FotosNegocioDto;

  @ApiProperty({
    description: 'Número de servicios activos publicados',
    example: 0,
  })
  serviciosActivos!: number;

  @ApiProperty({
    description:
      'Palabras normalizadas (sin acentos, en minúsculas) para búsqueda futura',
    example: ['barberia', 'el', 'bigote'],
  })
  palabrasClave!: string[];

  @ApiPropertyOptional({
    description: 'Fecha y hora de creación en formato ISO',
    example: '2026-10-10T12:00:00.000Z',
  })
  creadoEn?: string;

  @ApiPropertyOptional({
    description: 'Fecha y hora de última actualización en formato ISO',
    example: '2026-10-10T14:30:00.000Z',
  })
  actualizadoEn?: string;
}
