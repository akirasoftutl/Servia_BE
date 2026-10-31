import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

export class DisponibilidadQueryDto {
  @ApiPropertyOptional({
    description:
      'Fecha local del negocio en formato AAAA-MM-DD. Si se omite, el endpoint devuelve los próximos 30 días. Si se envía, devuelve los horarios de inicio de ese día cada 30 minutos. Debe estar entre hoy y los próximos 30 días (RN-28, RN-29).',
    example: '2026-11-05',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
  })
  @IsOptional()
  @IsString({ message: 'La fecha debe ser un texto.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha debe tener el formato AAAA-MM-DD.',
  })
  fecha?: string;
}
