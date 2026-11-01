import { ApiProperty } from '@nestjs/swagger';
import { ReservaEnConflictoDto } from './reserva-en-conflicto.dto.js';

export class RespuestaConflictoHorarioDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({
    example:
      'No se puede guardar el horario porque existen reservas activas que quedarían fuera del nuevo horario.',
  })
  message!: string;

  @ApiProperty({
    description:
      'Reservas pendientes o confirmadas que quedarían fuera del nuevo horario',
    type: [ReservaEnConflictoDto],
  })
  reservas!: ReservaEnConflictoDto[];
}
