import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CrearBloqueoDto {
  @ApiProperty({
    description: 'Fecha de inicio del bloqueo en formato AAAA-MM-DD',
    example: '2026-11-02',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La fecha de inicio debe ser texto.' })
  @IsNotEmpty({ message: 'La fecha de inicio es obligatoria.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha de inicio debe tener el formato AAAA-MM-DD.',
  })
  fechaInicio!: string;

  @ApiPropertyOptional({
    description:
      'Fecha de fin del bloqueo en formato AAAA-MM-DD (para rango de fechas)',
    example: '2026-11-04',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString({ message: 'La fecha de fin debe ser texto.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha de fin debe tener el formato AAAA-MM-DD.',
  })
  fechaFin?: string;

  @ApiPropertyOptional({
    description: 'Hora de inicio en formato HH:mm (para bloqueo por horas)',
    example: '14:00',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString({ message: 'La hora de inicio debe ser texto.' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message:
      'La hora de inicio debe tener el formato HH:mm (entre 00:00 y 23:59).',
  })
  horaInicio?: string;

  @ApiPropertyOptional({
    description: 'Hora de fin en formato HH:mm (para bloqueo por horas)',
    example: '15:00',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString({ message: 'La hora de fin debe ser texto.' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message:
      'La hora de fin debe tener el formato HH:mm (entre 00:00 y 23:59).',
  })
  horaFin?: string;

  @ApiPropertyOptional({
    description: 'Motivo del bloqueo (vacaciones, imprevisto, día no laborable)',
    example: 'Vacaciones',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString({ message: 'El motivo debe ser texto.' })
  @MaxLength(200, { message: 'El motivo no puede exceder 200 caracteres.' })
  motivo?: string;
}
