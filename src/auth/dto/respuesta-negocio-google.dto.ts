import { ApiProperty } from '@nestjs/swagger';
import { RespuestaYoDto } from './respuesta-yo.dto.js';

export class RespuestaNegocioGoogleDto extends RespuestaYoDto {
  @ApiProperty({
    description:
      'true si esta llamada creó la cuenta de negocio; false si ya existía.',
    example: true,
  })
  nuevaCuenta!: boolean;
}
