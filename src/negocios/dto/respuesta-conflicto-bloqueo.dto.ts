import { ApiProperty } from '@nestjs/swagger';
import { ReservaEnConflictoDto } from './reserva-en-conflicto.dto.js';

export {
  ReservaEnConflictoDto,
  SnapshotServicioReservaDto,
} from './reserva-en-conflicto.dto.js';

export class RespuestaConflictoBloqueoDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({
    example:
      'No se puede crear el bloqueo porque existen reservas activas en el período seleccionado.',
  })
  message!: string;

  @ApiProperty({
    description:
      'Lista de reservas activas que se traslapan con el bloqueo solicitado',
    type: [ReservaEnConflictoDto],
  })
  reservas!: ReservaEnConflictoDto[];
}
