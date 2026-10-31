import { ApiProperty } from '@nestjs/swagger';

export class DiaDisponibilidadDto {
  @ApiProperty({
    description: 'Fecha local del negocio en formato AAAA-MM-DD',
    example: '2026-11-05',
  })
  fecha!: string;

  @ApiProperty({
    description:
      'Indica si el día tiene al menos un horario libre para el servicio completo. Es false si es día de descanso, está bloqueado o ya no le quedan horarios libres (RN-28, RN-30, RN-33, RN-34, RN-38).',
    example: true,
  })
  disponible!: boolean;
}

export class HoraDisponibilidadDto {
  @ApiProperty({
    description: 'Hora de inicio local del negocio en formato HH:mm',
    example: '09:30',
  })
  hora!: string;

  @ApiProperty({
    description:
      'Indica si el servicio completo cabe en el horario de atención sin chocar con reservas pendientes/confirmadas ni con bloqueos activos, y si la hora todavía no ha pasado (RN-28, RN-30, RN-33, RN-34, RN-39).',
    example: true,
  })
  disponible!: boolean;
}
