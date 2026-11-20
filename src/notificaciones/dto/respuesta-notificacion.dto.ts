import { ApiProperty } from '@nestjs/swagger';
import { TIPOS_NOTIFICACION } from '../notificaciones.constantes.js';

export class NotificacionDto {
  @ApiProperty({
    description: 'Identificador del aviso.',
    example: 'aviso_123abc',
  })
  id!: string;

  @ApiProperty({
    description: 'Tipo de evento que originó el aviso.',
    enum: TIPOS_NOTIFICACION,
    example: 'SOLICITUD_REGISTRADA',
  })
  tipo!: string;

  @ApiProperty({
    description: 'Reserva relacionada, si aplica.',
    type: String,
    nullable: true,
    example: 'res_123abc',
  })
  reservaId!: string | null;

  @ApiProperty({
    description: 'Título que se muestra en la notificación.',
    example: 'Solicitud enviada',
  })
  titulo!: string;

  @ApiProperty({
    description: 'Mensaje del aviso.',
    example:
      'Tu solicitud SRV-7KQ2MX de Corte para el 10/11/2026 a las 10:00 quedó registrada.',
  })
  cuerpo!: string;

  @ApiProperty({
    description: 'Indica si el usuario ya leyó el aviso.',
    example: false,
  })
  leida!: boolean;

  @ApiProperty({
    description: 'Fecha de creación del aviso en UTC (ISO 8601).',
    example: '2026-11-09T15:00:00.000Z',
  })
  creadaEn!: string;
}

export class RespuestaNotificacionesDto {
  @ApiProperty({ type: [NotificacionDto] })
  items!: NotificacionDto[];

  @ApiProperty({
    description: 'Cantidad de avisos sin leer del usuario.',
    example: 1,
  })
  noLeidas!: number;

  @ApiProperty({
    description:
      'Cursor de la última página si hay más resultados; null al terminar.',
    type: String,
    nullable: true,
    example: 'v1.eyJ1aWQiOiJ1MSJ9',
  })
  siguiente!: string | null;
}
