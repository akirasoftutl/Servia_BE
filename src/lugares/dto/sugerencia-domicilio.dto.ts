import { ApiProperty } from '@nestjs/swagger';

// Una sugerencia de domicilio: solo el texto, sin IDs, tipos ni coordenadas de Google (D8).
export class SugerenciaDomicilioDto {
  @ApiProperty({
    description: 'Dirección sugerida en texto.',
    example: 'Blvd. Adolfo López Mateos, León, Gto., México',
  })
  texto: string;
}
