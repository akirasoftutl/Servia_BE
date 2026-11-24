import { ApiProperty } from '@nestjs/swagger';

export class ServicioFavoritoDto {
  @ApiProperty({ example: 'k3Jd9sLq0Xa2', description: 'Id del servicio.' })
  servicioId!: string;

  @ApiProperty({ example: 'Corte clásico' })
  nombre!: string;

  @ApiProperty({ example: 150, description: 'Precio en pesos.' })
  precio!: number;

  @ApiProperty({ example: 30, description: 'Duración en minutos.' })
  duracionMin!: number;

  @ApiProperty({
    description: 'Id del negocio dueño del servicio (para abrir su detalle).',
  })
  negocioId!: string;

  @ApiProperty({ example: 'Barbería Central' })
  negocioNombre!: string;

  @ApiProperty({
    description:
      'Si el negocio acepta reservas ahora (horario configurado y sin pausa).',
  })
  aceptaReservas!: boolean;
}

export class RespuestaFavoritosServiciosDto {
  @ApiProperty({
    type: [ServicioFavoritoDto],
    description:
      'Servicios favoritos que siguen activos y cuyo negocio sigue visible, del más reciente agregado al más antiguo.',
  })
  items!: ServicioFavoritoDto[];
}
