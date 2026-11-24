import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { DisponibilidadQueryDto } from '../../negocios/dto/disponibilidad-query.dto.js';
import { ID_DOCUMENTO, recortar } from './crear-reserva.dto.js';

/** Filtros de `GET /reservas/mias/:id/disponibilidad` (HU-C72). */
export class DisponibilidadReprogramacionQueryDto extends DisponibilidadQueryDto {
  @ApiPropertyOptional({
    description:
      'Servicio al que se quiere mover la reserva, del mismo negocio. Si se omite, se usa el servicio guardado en la reserva.',
    example: 's1',
  })
  @Transform(recortar)
  @IsOptional()
  @IsString({ message: 'El servicio debe ser texto.' })
  @IsNotEmpty({ message: 'El servicio es obligatorio.' })
  @MaxLength(128, { message: 'El servicio no es válido.' })
  @Matches(ID_DOCUMENTO, { message: 'El servicio no es válido.' })
  servicioId?: string;
}
