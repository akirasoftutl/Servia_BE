import { ApiProperty } from '@nestjs/swagger';

// Datos de contacto del cliente que tiene la sesión iniciada (MVP-05).
export class RespuestaPerfilClienteDto {
  @ApiProperty({
    description: 'Nombre completo del cliente',
    example: 'Juan Pérez',
  })
  nombre!: string;

  @ApiProperty({
    description: 'Correo electrónico de la cuenta (con el que inicia sesión)',
    example: 'juan.perez@example.com',
  })
  correo!: string;

  @ApiProperty({
    description: 'Teléfono de contacto de 10 dígitos',
    example: '4771234567',
  })
  telefono!: string;
}
