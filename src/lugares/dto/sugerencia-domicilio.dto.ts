import { ApiProperty } from '@nestjs/swagger';

// Texto e identificador opaco para pedir el detalle; sin tipos ni coordenadas (D8).
export class SugerenciaDomicilioDto {
  @ApiProperty({
    description: 'Dirección sugerida en texto.',
    example: 'Blvd. Adolfo López Mateos, León, Gto., México',
  })
  texto: string;

  @ApiProperty({
    description: 'Identificador opaco para consultar el detalle del lugar.',
    example: 'abc',
  })
  lugarId: string;
}
