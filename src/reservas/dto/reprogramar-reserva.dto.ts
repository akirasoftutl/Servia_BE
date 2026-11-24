import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  FECHA_HORA_CON_ZONA,
  ID_DOCUMENTO,
  recortar,
} from './crear-reserva.dto.js';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** Cambio de fecha, hora o servicio de una reserva propia (HU-C71 a HU-C73). */
export class ReprogramarReservaDto {
  @ApiProperty({
    description:
      'Nueva fecha y hora de inicio en ISO 8601 con zona horaria. Debe ser uno de los horarios libres que devuelve la disponibilidad (cada 30 minutos, en la zona horaria del negocio). Mismas validaciones que POST /reservas.',
    example: '2026-11-11T10:00:00-06:00',
  })
  @Transform(recortar)
  @IsString({ message: 'La fecha y hora de inicio debe ser texto.' })
  @IsNotEmpty({ message: 'La fecha y hora de inicio es obligatoria.' })
  @Matches(FECHA_HORA_CON_ZONA, {
    message:
      'La fecha y hora de inicio debe tener el formato AAAA-MM-DDTHH:mm con zona horaria (por ejemplo 2026-11-10T10:00:00-06:00).',
  })
  @IsISO8601(
    { strict: true, strictSeparator: true },
    { message: 'La fecha y hora de inicio no existe en el calendario.' },
  )
  inicio!: string;

  @ApiPropertyOptional({
    description:
      'Id del servicio del mismo negocio al que se mueve la reserva. Si se omite, se conserva el servicio actual.',
    example: 's2',
  })
  @Transform(recortar)
  @IsOptional()
  @IsString({ message: 'El servicio debe ser texto.' })
  @IsNotEmpty({ message: 'El servicio es obligatorio.' })
  @MaxLength(128, { message: 'El servicio no es válido.' })
  @Matches(ID_DOCUMENTO, { message: 'El servicio no es válido.' })
  servicioId?: string;
}
