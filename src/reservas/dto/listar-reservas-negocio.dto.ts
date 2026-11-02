import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsByteLength,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export const ESTADOS_RESERVA = [
  'pendiente',
  'confirmada',
  'rechazada',
  'rechazada_vencimiento',
  'cancelada',
  'completada',
] as const;

export type EstadoReserva = (typeof ESTADOS_RESERVA)[number];

/**
 * Filtros de GET /reservas/negocio (MVP-22).
 * `desde` y `hasta` son fechas locales del negocio en formato AAAA-MM-DD.
 */
export class ListarReservasNegocioDto {
  @ApiPropertyOptional({
    description:
      'Filtra por estado de la reserva. Sin estado, las Pendientes aparecen primero.',
    enum: ESTADOS_RESERVA,
    example: 'confirmada',
  })
  @IsOptional()
  @IsIn(ESTADOS_RESERVA, {
    message: `El parámetro estado debe ser uno de: ${ESTADOS_RESERVA.join(', ')}.`,
  })
  estado?: EstadoReserva;

  @ApiPropertyOptional({
    description:
      'Fecha inicial inclusive en formato AAAA-MM-DD, interpretada en la zona horaria del negocio.',
    example: '2026-11-02',
  })
  @IsOptional()
  @IsString({ message: 'La fecha desde debe ser un texto.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha desde debe tener el formato AAAA-MM-DD.',
  })
  desde?: string;

  @ApiPropertyOptional({
    description:
      'Fecha final inclusive en formato AAAA-MM-DD, interpretada en la zona horaria del negocio.',
    example: '2026-11-08',
  })
  @IsOptional()
  @IsString({ message: 'La fecha hasta debe ser un texto.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha hasta debe tener el formato AAAA-MM-DD.',
  })
  hasta?: string;

  @ApiPropertyOptional({
    description:
      'Vista de próximas: solo Confirmadas con inicio futuro, de la más cercana a la más lejana.',
    enum: ['proximas'],
    example: 'proximas',
  })
  @IsOptional()
  @IsIn(['proximas'], {
    message: 'El parámetro vista solo admite el valor "proximas".',
  })
  vista?: 'proximas';

  @ApiPropertyOptional({
    type: 'integer',
    description: 'Cantidad de reservas por página.',
    default: 20,
    minimum: 1,
    maximum: 50,
  })
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un entero.' })
  @Min(1, { message: 'El límite debe ser al menos 1.' })
  @Max(50, { message: 'El límite debe ser como máximo 50.' })
  limite: number = 20;

  @ApiPropertyOptional({
    description: 'Cursor opaco devuelto en siguiente por la página anterior.',
  })
  @IsOptional()
  @IsString({ message: 'El cursor debe ser un texto.' })
  @IsNotEmpty({ message: 'El cursor no debe estar vacío.' })
  @IsByteLength(1, 1500, {
    message: 'El cursor debe tener entre 1 y 1500 bytes UTF-8.',
  })
  @Matches(/^(?!\.\.?$)(?!__.*__$)[^/]+$/, {
    message:
      'El cursor debe ser un id válido, sin diagonales (/) ni nombres reservados.',
  })
  cursor?: string;
}
