import { ApiProperty } from '@nestjs/swagger';
import { FotoDto } from '../../negocios/dto/fotos.dto.js';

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

  @ApiProperty({
    description:
      'Foto de perfil del cliente (HU-C11) o null si no tiene. Solo la ve el propio cliente.',
    type: FotoDto,
    nullable: true,
  })
  foto!: FotoDto | null;
}
