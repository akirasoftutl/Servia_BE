import { ApiProperty } from '@nestjs/swagger';
import { FotoDto } from './fotos.dto.js';
import { MAX_IMAGENES_SERVICIO } from '../imagenes-servicio.util.js';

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

  @ApiProperty({
    description: `Imágenes del servicio en orden de subida (máximo ${MAX_IMAGENES_SERVICIO}, por confirmar con el PO). [] si no tiene (HU-N27, HU-C32)`,
    type: [FotoDto],
    example: [],
  })
  imagenes!: FotoDto[];
}

export class RespuestaDetalleServicioPublicoDto extends RespuestaServicioPublicoDto {
  @ApiProperty({
    description: 'Descripción detallada de lo que incluye el servicio (RN-18)',
    example: 'Incluye lavado previo, corte personalizado con tijera o máquina y peinado final.',
  })
  descripcion!: string;
}
