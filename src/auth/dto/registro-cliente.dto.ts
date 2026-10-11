import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegistroClienteDto {
  @ApiProperty({
    description: 'Nombre completo del cliente',
    example: 'Juan Pérez',
  })
  @IsString({ message: 'El nombre debe ser texto.' })
  @IsNotEmpty({ message: 'El nombre es obligatorio.' })
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres.' })
  @MaxLength(100, { message: 'El nombre no puede exceder 100 caracteres.' })
  nombre!: string;

  @ApiProperty({
    description: 'Correo electrónico de la cuenta del cliente',
    example: 'juan.perez@example.com',
  })
  @IsEmail({}, { message: 'El correo debe tener un formato válido.' })
  @IsNotEmpty({ message: 'El correo es obligatorio.' })
  correo!: string;

  @ApiProperty({
    description: 'Teléfono de contacto de 10 dígitos numéricos',
    example: '4771234567',
  })
  @IsString({ message: 'El teléfono debe ser texto.' })
  @Matches(/^\d{10}$/, {
    message: 'El teléfono debe contener exactamente 10 dígitos numéricos.',
  })
  telefono!: string;

  @ApiProperty({
    description: 'Contraseña de acceso (mínimo 8 caracteres)',
    example: 'MiContrasenaSegura123!',
  })
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  contrasena!: string;
}
