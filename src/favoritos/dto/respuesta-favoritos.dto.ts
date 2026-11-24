import { ApiProperty } from '@nestjs/swagger';
import { NegocioPublicoDto } from '../../negocios/dto/respuesta-negocios.dto.js';

export class RespuestaFavoritosNegociosDto {
  @ApiProperty({
    type: [NegocioPublicoDto],
    description:
      'Negocios favoritos que siguen visibles, del más reciente agregado al más antiguo.',
  })
  items!: NegocioPublicoDto[];
}
