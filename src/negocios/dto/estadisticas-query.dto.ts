import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class EstadisticasQueryDto {
  @ApiPropertyOptional({
    description:
      'Primer día local (AAAA-MM-DD); por omisión hoy menos 29 días.',
    example: '2026-11-01',
  })
  @IsOptional()
  @IsString({ message: 'La fecha desde debe ser un texto (AAAA-MM-DD).' })
  desde?: string;

  @ApiPropertyOptional({
    description:
      'Último día local incluido (AAAA-MM-DD); por omisión hoy. Se permiten fechas futuras.',
    example: '2026-11-19',
  })
  @IsOptional()
  @IsString({ message: 'La fecha hasta debe ser un texto (AAAA-MM-DD).' })
  hasta?: string;
}
