import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import { PLATAFORMAS, type Plataforma } from '../notificaciones.constantes.js';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Registro del token de FCM de una cuenta (MVP-28, D9). */
export class RegistrarTokenDto {
  @ApiProperty({
    description: 'Token de Firebase Cloud Messaging del dispositivo.',
    example: 'eXa...token-de-fcm',
  })
  @Transform(recortar)
  @IsString({ message: 'El token debe ser texto.' })
  @IsNotEmpty({ message: 'El token es obligatorio.' })
  @MaxLength(4096, { message: 'El token no es válido.' })
  token!: string;

  @ApiProperty({
    description: 'Plataforma desde la que se registra el token.',
    enum: PLATAFORMAS,
    example: 'android',
  })
  @IsNotEmpty({ message: 'La plataforma es obligatoria.' })
  @IsIn(PLATAFORMAS, {
    message: `La plataforma debe ser una de: ${PLATAFORMAS.join(', ')}.`,
  })
  plataforma!: Plataforma;
}
