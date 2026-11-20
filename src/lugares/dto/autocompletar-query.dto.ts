import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Length, Matches } from 'class-validator';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Parámetros de GET /lugares/autocompletar (Servia_BE#61).
 * `q` se mide sin los espacios del inicio y del final.
 */
export class AutocompletarQueryDto {
  @ApiProperty({
    description:
      'Lo que el negocio va escribiendo de su dirección, de 3 a 100 caracteres sin contar espacios al inicio y al final.',
    minLength: 3,
    maxLength: 100,
    example: 'Blvd Adolfo López Mateos León',
  })
  @Transform(recortar)
  @IsString({ message: 'La búsqueda q debe ser un texto.' })
  @IsNotEmpty({ message: 'La búsqueda q es obligatoria.' })
  @Length(3, 100, {
    message: 'La búsqueda q debe tener de 3 a 100 caracteres.',
  })
  q: string;

  @ApiProperty({
    description:
      'Token de sesión que genera el panel al empezar a capturar la dirección (por ejemplo un UUID v4). De 1 a 36 caracteres, solo letras sin acento, números, guion (-) y guion bajo (_), como exige Google. Se reutiliza en cada letra de la misma captura para que Google agrupe las peticiones.',
    maxLength: 36,
    pattern: '^[A-Za-z0-9_-]{1,36}$',
    example: '6f1c2a8e-3b4d-4e5f-9a0b-1c2d3e4f5a6b',
  })
  @Transform(recortar)
  @IsString({ message: 'El parámetro sesion debe ser un texto.' })
  @IsNotEmpty({ message: 'El parámetro sesion es obligatorio.' })
  // Google exige base64 apto para URL de máximo 36 caracteres; si no, responde
  // INVALID_ARGUMENT. Se valida aquí para responder 400 y no 503.
  @Matches(/^[A-Za-z0-9_-]{1,36}$/, {
    message:
      'El parámetro sesion debe tener de 1 a 36 caracteres: solo letras sin acento, números, guion (-) y guion bajo (_).',
  })
  sesion: string;
}
