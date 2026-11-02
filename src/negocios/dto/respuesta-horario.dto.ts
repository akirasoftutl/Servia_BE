import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HorarioSemanaDto } from './respuesta-negocio-publico.dto.js';

export class RespuestaHorarioDto {
  @ApiProperty({
    description:
      'Indica si el negocio ya tiene un horario semanal guardado. Si es false, dias es null.',
    example: true,
  })
  configurado!: boolean;

  @ApiPropertyOptional({
    description:
      'Horario semanal guardado (7 días). Cada día es { abre, cierra } o null si es de descanso. Es null cuando configurado es false.',
    type: HorarioSemanaDto,
    nullable: true,
    example: {
      lunes: { abre: '09:00', cierra: '18:00' },
      martes: { abre: '09:00', cierra: '18:00' },
      miercoles: { abre: '09:00', cierra: '18:00' },
      jueves: { abre: '09:00', cierra: '18:00' },
      viernes: { abre: '09:00', cierra: '18:00' },
      sabado: null,
      domingo: null,
    },
  })
  dias!: HorarioSemanaDto | null;
}
