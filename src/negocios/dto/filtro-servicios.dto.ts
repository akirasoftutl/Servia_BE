import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class FiltroServiciosDto {
  @ApiPropertyOptional({
    description:
      'Filtro por estado de los servicios: "activos" o "inactivos". Si se omite, devuelve todos los servicios del negocio.',
    enum: ['activos', 'inactivos'],
    example: 'activos',
  })
  @IsOptional()
  @IsIn(['activos', 'inactivos'], {
    message: 'El parámetro estado debe ser "activos" o "inactivos".',
  })
  estado?: 'activos' | 'inactivos';
}
