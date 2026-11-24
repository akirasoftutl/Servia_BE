import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** Compartido con ReprogramarReservaDto para que las validaciones no diverjan. */
export const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Un id de documento de Firestore no puede llevar `/`.
export const ID_DOCUMENTO = /^[^/]+$/;

// Fecha y hora con zona explícita (Z o ±HH:mm) para que no sea ambigua.
export const FECHA_HORA_CON_ZONA =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Solicitud de reserva del cliente (MVP-18). */
export class CrearReservaDto {
  @ApiProperty({
    description: 'Id del negocio (uid del dueño).',
    example: 'n1',
  })
  @Transform(recortar)
  @IsString({ message: 'El negocio debe ser texto.' })
  @IsNotEmpty({ message: 'El negocio es obligatorio.' })
  @MaxLength(128, { message: 'El negocio no es válido.' })
  @Matches(ID_DOCUMENTO, { message: 'El negocio no es válido.' })
  negocioId!: string;

  @ApiProperty({ description: 'Id del servicio del negocio.', example: 's1' })
  @Transform(recortar)
  @IsString({ message: 'El servicio debe ser texto.' })
  @IsNotEmpty({ message: 'El servicio es obligatorio.' })
  @MaxLength(128, { message: 'El servicio no es válido.' })
  @Matches(ID_DOCUMENTO, { message: 'El servicio no es válido.' })
  servicioId!: string;

  @ApiProperty({
    description:
      'Fecha y hora de inicio en ISO 8601 con zona horaria. Debe ser uno de los horarios libres que devuelve la disponibilidad (cada 30 minutos, en la zona horaria del negocio).',
    example: '2026-11-10T10:00:00-06:00',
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
      'Observaciones para el negocio (opcional, hasta 500 caracteres).',
    example: 'Llego 5 minutos antes.',
  })
  @Transform(recortar)
  @IsOptional()
  @IsString({ message: 'Las observaciones deben ser texto.' })
  @MaxLength(500, {
    message: 'Las observaciones no pueden exceder 500 caracteres.',
  })
  observaciones?: string;
}
