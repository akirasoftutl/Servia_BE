import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Baja lógica del token al cerrar sesión (MVP-28, D9). */
export class EliminarTokenDto {
  @ApiProperty({
    description: 'Token de Firebase Cloud Messaging que se desactiva.',
    example: 'eXa...token-de-fcm',
  })
  @Transform(recortar)
  @IsString({ message: 'El token debe ser texto.' })
  @IsNotEmpty({ message: 'El token es obligatorio.' })
  @MaxLength(4096, { message: 'El token no es válido.' })
  token!: string;
}
