import { ApiProperty } from '@nestjs/swagger';

export class RespuestaRegistroNegocioDto {
  @ApiProperty({
    description: 'Identificador único del negocio y dueño (UID de Firebase Authentication)',
    example: 'dG9rZW4tZXhhbXBsZQ',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre comercial del negocio',
    example: 'Barbería El Bigote',
  })
  nombreNegocio!: string;

  @ApiProperty({
    description: 'Correo electrónico de la cuenta',
    example: 'contacto@elbigote.mx',
  })
  correo!: string;

  @ApiProperty({
    description: 'Teléfono de contacto',
    example: '4771234567',
  })
  telefono!: string;

  @ApiProperty({
    description: 'Tipo de cuenta creada (RN-09)',
    example: 'negocio',
  })
  tipo!: 'negocio';

  @ApiProperty({
    description:
      'Indica si el perfil del negocio está completo. Al registrarse siempre inicia en false (RN-10).',
    example: false,
  })
  perfilCompleto!: boolean;
}
