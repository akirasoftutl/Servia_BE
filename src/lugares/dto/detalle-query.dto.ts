import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Length, Matches } from 'class-validator';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Parámetros de GET /lugares/detalle (Servia_BE#96). */
export class DetalleQueryDto {
  @ApiProperty({
    description:
      'Identificador opaco del lugar, tal como lo devolvió GET /lugares/autocompletar. De 1 a 300 caracteres sin contar espacios al inicio y al final.',
    minLength: 1,
    maxLength: 300,
    example: 'ChIJ_abc123',
  })
  @Transform(recortar)
  @IsString({ message: 'El parámetro lugarId debe ser un texto.' })
  @IsNotEmpty({ message: 'El parámetro lugarId es obligatorio.' })
  @Length(1, 300, {
    message: 'El parámetro lugarId debe tener de 1 a 300 caracteres.',
  })
  lugarId: string;

  @ApiProperty({
    description:
      'El mismo token de sesión que se usó en el autocompletar de esta captura, para que Google cierre la sesión y cobre el conjunto como una sola captura. De 1 a 36 caracteres: letras sin acento, números, guion (-) y guion bajo (_).',
    maxLength: 36,
    pattern: '^[A-Za-z0-9_-]{1,36}$',
    example: '6f1c2a8e-3b4d-4e5f-9a0b-1c2d3e4f5a6b',
  })
  @Transform(recortar)
  @IsString({ message: 'El parámetro sesion debe ser un texto.' })
  @IsNotEmpty({ message: 'El parámetro sesion es obligatorio.' })
  @Matches(/^[A-Za-z0-9_-]{1,36}$/, {
    message:
      'El parámetro sesion debe tener de 1 a 36 caracteres: solo letras sin acento, números, guion (-) y guion bajo (_).',
  })
  sesion: string;
}
