import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class CambiarEstadoServicioDto {
  @ApiProperty({
    description: 'Estado activo o inactivo del servicio (RN-16, RN-21, RN-24)',
    example: true,
  })
  @IsBoolean({ message: 'El campo activo debe ser un valor booleano.' })
  activo!: boolean;
}
