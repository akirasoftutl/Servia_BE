import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class PreferenciasNotificacionesDto {
  @ApiProperty({
    default: true,
    description:
      'Push de nueva solicitud y de reserva reprogramada por el cliente (HU-N69).',
  })
  @IsBoolean({ message: 'nuevaSolicitud debe ser un booleano.' })
  nuevaSolicitud!: boolean;

  @ApiProperty({
    default: true,
    description: 'Push de reserva cancelada por el cliente.',
  })
  @IsBoolean({ message: 'reservaCancelada debe ser un booleano.' })
  reservaCancelada!: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'Push del recordatorio de la cita (HU-N72, BE#112). Opcional en el PUT: si no viene, se conserva lo guardado.',
  })
  @IsOptional()
  @IsBoolean({ message: 'recordatorioCita debe ser un booleano.' })
  recordatorioCita?: boolean;
}
