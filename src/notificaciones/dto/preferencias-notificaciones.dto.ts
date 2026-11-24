import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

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
}
