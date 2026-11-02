import { ApiProperty } from '@nestjs/swagger';
import { RespuestaServicioDto } from './respuesta-servicio.dto.js';

export class RespuestaEstadoServicioDto extends RespuestaServicioDto {
  @ApiProperty({
    description: 'Cantidad actualizada de servicios activos del negocio tras la operación',
    example: 1,
  })
  serviciosActivos!: number;

  @ApiProperty({
    description: 'Indica si el negocio sigue visible para los clientes en la búsqueda (RN-11)',
    example: true,
  })
  visible!: boolean;
}
