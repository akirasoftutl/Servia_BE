import { ApiProperty } from '@nestjs/swagger';

export class RespuestaServicioPublicoDto {
  @ApiProperty({
    description: 'Identificador único del servicio',
    example: 'srv_corte_clasico_123',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del servicio',
    example: 'Corte clásico de caballero',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Precio en moneda local. Mayor o igual a 0 (RN-19)',
    example: 150,
  })
  precio!: number;

  @ApiProperty({
    description: 'Duración estimada del servicio en minutos (RN-20)',
    example: 30,
  })
  duracionMin!: number;
}

export class RespuestaDetalleServicioPublicoDto extends RespuestaServicioPublicoDto {
  @ApiProperty({
    description: 'Descripción detallada de lo que incluye el servicio (RN-18)',
    example: 'Incluye lavado previo, corte personalizado con tijera o máquina y peinado final.',
  })
  descripcion!: string;
}
