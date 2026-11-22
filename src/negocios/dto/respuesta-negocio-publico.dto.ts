import { UbicacionDto } from './ubicacion.dto.js';
import { DireccionDto } from './direccion.dto.js';
import { FotosNegocioDto } from './fotos.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class IntervaloHorarioDto {
  @ApiProperty({
    description: 'Hora de apertura en formato HH:mm',
    example: '09:00',
  })
  abre!: string;

  @ApiProperty({
    description: 'Hora de cierre en formato HH:mm',
    example: '18:00',
  })
  cierra!: string;
}

export class HorarioSemanaDto {
  @ApiPropertyOptional({
    description: 'Horario del lunes o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  lunes!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del martes o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  martes!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del miércoles o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  miercoles!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del jueves o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  jueves!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del viernes o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: { abre: '09:00', cierra: '18:00' },
  })
  viernes!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del sábado o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: null,
  })
  sabado!: IntervaloHorarioDto | null;

  @ApiPropertyOptional({
    description: 'Horario del domingo o null si descansa',
    type: IntervaloHorarioDto,
    nullable: true,
    example: null,
  })
  domingo!: IntervaloHorarioDto | null;
}

export class RespuestaNegocioPublicoDto {
  @ApiProperty({
    description: 'Identificador único del negocio (UID del dueño)',
    example: 'yU871kLm90PqRstUvwXyz',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre comercial del negocio',
    example: 'Barbería El Bigote',
  })
  nombre!: string;

  @ApiPropertyOptional({
    description: 'Descripción pública del negocio',
    example: 'Cortes clásicos, afeitado tradicional y cuidado de la barba.',
  })
  descripcion?: string;

  @ApiProperty({
    description:
      'ID de la categoría del sector a la que pertenece el negocio (D7)',
    example: 'cabello-barba',
  })
  categoriaId!: string;

  @ApiPropertyOptional({
    description: 'Alias de categoriaId para retrocompatibilidad',
    example: 'cabello-barba',
  })
  categoria?: string;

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
      'Ubicación del negocio; null si no existe (HU-N104). No afecta la disponibilidad pública de RN-08.',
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
    description: 'Teléfono de contacto del negocio',
    example: '4771234567',
  })
  telefono!: string;

  @ApiPropertyOptional({
    description: 'Correo electrónico de contacto público',
    example: 'contacto@elbigote.mx',
  })
  correoContacto?: string;

  @ApiProperty({
    description:
      'Indica si el negocio acepta reservas en este momento (horario configurado y reservas sin pausa, RN-13, RN-14, RN-25)',
    example: true,
  })
  aceptaReservas!: boolean;

  @ApiProperty({
    description:
      'Horario de atención semanal por día ({ abre, cierra } o null si descansa)',
    type: HorarioSemanaDto,
  })
  horario!: HorarioSemanaDto;

  @ApiProperty({
    description:
      'Fotos públicas del negocio: portada (o null) y galería (máximo 5, vacía si no hay)',
    type: FotosNegocioDto,
  })
  fotos!: FotosNegocioDto;
}
