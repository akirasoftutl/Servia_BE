import { ApiProperty } from '@nestjs/swagger';

export class ReporteDto {
  @ApiProperty() id!: string;
  @ApiProperty() asunto!: string;
  @ApiProperty({ enum: ['abierto'] }) estado!: 'abierto';
  @ApiProperty({ type: String, format: 'date-time' }) creadaEn!: string;
}
