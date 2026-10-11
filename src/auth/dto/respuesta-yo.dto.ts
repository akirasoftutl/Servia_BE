import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RespuestaYoDto {
  @ApiProperty({
    description: 'Identificador único del usuario (UID de Firebase Authentication)',
    example: 'dG9rZW4tZXhhbXBsZQ',
  })
  uid!: string;

  @ApiProperty({
    description: 'Nombre del usuario (o del negocio, si la cuenta es de negocio)',
    example: 'Juan Pérez',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Correo electrónico de la cuenta',
    example: 'juan.perez@example.com',
  })
  correo!: string;

  @ApiProperty({
    description: 'Tipo de cuenta (RN-09)',
    enum: ['cliente', 'negocio'],
    example: 'cliente',
  })
  tipo!: 'cliente' | 'negocio';

  @ApiPropertyOptional({
    description:
      'ID del negocio del usuario. Solo se incluye cuando la cuenta es de negocio; como el negocio usa el uid del dueño, coincide con uid.',
    example: 'dG9rZW4tZXhhbXBsZQ',
  })
  negocioId?: string;
}
