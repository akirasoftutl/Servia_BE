import { ApiProperty } from '@nestjs/swagger';
import { FotosNegocioDto } from './fotos.dto.js';

export class NegocioPublicoDto {
  @ApiProperty({ description: 'Id del negocio.' })
  id!: string;

  @ApiProperty({ description: 'Nombre del negocio.' })
  nombre!: string;

  @ApiProperty({
    description: 'Id de la categoría, o null si falta.',
    type: String,
    nullable: true,
  })
  categoriaId!: string | null;

  @ApiProperty({
    description: 'Fotos del negocio, con su portada, igual que en el detalle.',
    type: FotosNegocioDto,
  })
  fotos!: FotosNegocioDto;

  @ApiProperty({
    description: 'Tiene horario y acepta reservas (RN-13, RN-14, RN-25).',
  })
  aceptaReservas!: boolean;
}

export class RespuestaNegociosDto {
  @ApiProperty({ type: [NegocioPublicoDto] })
  items!: NegocioPublicoDto[];

  @ApiProperty({
    description:
      'Id del último negocio de la página si hay más resultados; null al terminar.',
    type: String,
    nullable: true,
  })
  siguiente!: string | null;
}

export class RespuestaNegociosDestacadosDto {
  @ApiProperty({
    type: [NegocioPublicoDto],
    description:
      'Hasta 10 negocios visibles, del que tiene más reservas Completadas en los últimos 30 días al que tiene menos; [] si ninguno tiene.',
  })
  items!: NegocioPublicoDto[];
}
