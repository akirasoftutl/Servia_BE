import { ApiProperty } from '@nestjs/swagger';

export class RespuestaServicioDto {
  @ApiProperty({
    description: 'Identificador único del servicio (ID del documento en Firestore)',
    example: 'srv_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del servicio',
    example: 'Corte de cabello clásico',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Descripción del servicio',
    example: 'Lavado, corte tradicional con tijera o máquina y peinado final.',
  })
  descripcion!: string;

  @ApiProperty({
    description: 'Precio del servicio',
    example: 150,
  })
  precio!: number;

  @ApiProperty({
    description: 'Duración estimada en minutos',
    example: 45,
  })
  duracionMin!: number;

  @ApiProperty({
    description: 'Indica si el servicio está activo para recibir reservas',
    example: true,
  })
  activo!: boolean;
}
