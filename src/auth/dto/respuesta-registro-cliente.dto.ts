import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RespuestaRegistroClienteDto {
  @ApiProperty({
    description: 'Identificador único del usuario (UID de Firebase Authentication)',
    example: 'dG9rZW4tZXhhbXBsZQ',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre completo del cliente',
    example: 'Juan Pérez',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Correo electrónico de la cuenta',
    example: 'juan.perez@example.com',
  })
  correo!: string;

  @ApiProperty({
    description: 'Teléfono de contacto',
    example: '4771234567',
  })
  telefono!: string;

  @ApiProperty({
    description: 'Tipo de cuenta creada (RN-09)',
    example: 'cliente',
  })
  tipo!: 'cliente';

  @ApiProperty({
    description: 'Estado de la cuenta en el sistema',
    example: true,
  })
  activo!: boolean;

  @ApiPropertyOptional({
    description: 'Fecha y hora de creación en formato ISO',
    example: '2026-10-10T15:00:00.000Z',
  })
  creadoEn?: string;
}
