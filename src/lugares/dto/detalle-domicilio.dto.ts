import { ApiProperty } from '@nestjs/swagger';

// Los campos ausentes son vacíos; el panel conserva su número interior (BE#96).
export class DetalleDomicilioDto {
  @ApiProperty({
    example: 'Blvd. Adolfo López Mateos',
    description: 'Calle sin el número exterior; vacía si no existe.',
  })
  calle: string;
  @ApiProperty({
    example: '123',
    description: 'Número exterior; vacío si no existe.',
  })
  numeroExterior: string;
  @ApiProperty({
    example: 'Centro',
    description: 'Colonia; vacía si no existe.',
  })
  colonia: string;
  @ApiProperty({
    example: '37000',
    description: 'Código postal; vacío si no existe.',
  })
  codigoPostal: string;
  @ApiProperty({
    example: 'León',
    description: 'Municipio; vacío si no existe.',
  })
  municipio: string;
  @ApiProperty({
    example: 'Guanajuato',
    description: 'Una de las 32 entidades de México; vacía si no coincide.',
  })
  estado: string;
}
