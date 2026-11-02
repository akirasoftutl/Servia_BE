import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class ConfirmarHorarioQueryDto {
  @ApiPropertyOptional({
    description:
      'Si es true, guarda el horario aunque existan reservas activas que quedarían fuera. Las reservas no cambian de estado.',
    type: Boolean,
    example: true,
  })
  @Transform(({ value }) => value === true || value === 'true')
  @IsOptional()
  @IsBoolean({ message: 'El parámetro confirmar debe ser true o false.' })
  confirmar?: boolean;
}
