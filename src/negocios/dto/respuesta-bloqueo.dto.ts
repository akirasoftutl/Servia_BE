import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RespuestaBloqueoDto {
  @ApiProperty({
    description: 'Identificador único del bloqueo',
    example: 'blk_123456789',
  })
  id!: string;

  @ApiProperty({
    description: 'Fecha y hora de inicio del bloqueo en formato UTC ISO 8601',
    example: '2026-11-02T06:00:00.000Z',
  })
  inicio!: string;

  @ApiProperty({
    description: 'Fecha y hora de fin del bloqueo en formato UTC ISO 8601',
    example: '2026-11-03T06:00:00.000Z',
  })
  fin!: string;

  @ApiPropertyOptional({
    description: 'Motivo del bloqueo',
    example: 'Vacaciones',
    nullable: true,
  })
  motivo?: string | null;
}
