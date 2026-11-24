import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  MAX_CATEGORIA_PERSONALIZADA,
  MENSAJE_CATEGORIA_PERSONALIZADA_LARGA,
  MENSAJE_CATEGORIA_PERSONALIZADA_VACIA,
} from '../categorias-servicio.util.js';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Campos opcionales de categoría que comparten crear y editar un servicio.
 * Ausente = no cambia; `null` = quita la categoría. Que sean excluyentes y que
 * el id pertenezca a la categoría del negocio lo valida la API contra Firestore.
 */
export abstract class CamposCategoriaServicioDto {
  @ApiPropertyOptional({
    description:
      'Id de una categoría de `GET /categorias-servicio` de la categoría de tu negocio. Ausente = no cambia; null = la quita. Excluyente con `categoriaPersonalizada`.',
    example: 'corte-caballero',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @Transform(recortar)
  @IsString({ message: 'La categoría de servicio debe ser texto.' })
  @IsNotEmpty({ message: 'La categoría de servicio no puede estar vacía.' })
  categoriaServicioId?: string | null;

  @ApiPropertyOptional({
    description: `Categoría escrita por el negocio cuando ninguna del catálogo le sirve (HU-N34). Hasta ${MAX_CATEGORIA_PERSONALIZADA} caracteres, sin espacios al inicio ni al final. Ausente = no cambia; null = la quita. Excluyente con \`categoriaServicioId\`; no entra en ningún filtro.`,
    example: 'Novias',
    nullable: true,
    maxLength: MAX_CATEGORIA_PERSONALIZADA,
    type: String,
  })
  @IsOptional()
  @Transform(recortar)
  @IsString({ message: 'La categoría personalizada debe ser texto.' })
  @Matches(/\S/, { message: MENSAJE_CATEGORIA_PERSONALIZADA_VACIA })
  @MaxLength(MAX_CATEGORIA_PERSONALIZADA, {
    message: MENSAJE_CATEGORIA_PERSONALIZADA_LARGA,
  })
  categoriaPersonalizada?: string | null;
}
