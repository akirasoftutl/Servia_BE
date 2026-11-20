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

export const VISTAS_RESERVAS_CLIENTE = ['proximas', 'historial'] as const;

export type VistaReservasCliente = (typeof VISTAS_RESERVAS_CLIENTE)[number];

/**
 * Filtros de GET /reservas/mias (pantalla «Mis reservas» del cliente).
 *
 * El cliente nunca se recibe por parámetro: sale del token (RN-45).
 */
export class ListarReservasClienteDto {
  @ApiPropertyOptional({
    description:
      'Vista de próximas: Pendientes no vencidas y Confirmadas con inicio posterior a ahora, de la más cercana a la más lejana. La vista de historial devuelve todas las demás, de la más reciente a la más antigua.',
    enum: VISTAS_RESERVAS_CLIENTE,
    default: 'proximas',
    example: 'proximas',
  })
  @IsOptional()
  @IsIn(VISTAS_RESERVAS_CLIENTE, {
    message: 'El parámetro vista debe ser "proximas" u "historial".',
  })
  vista: VistaReservasCliente = 'proximas';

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
    description:
      'Cursor opaco devuelto en siguiente por la página anterior; debe corresponder a una reserva del cliente.',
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
