import { ApiProperty } from '@nestjs/swagger';

export class FotoDto {
  @ApiProperty({
    description: 'Identificador aleatorio de la foto',
    example: '9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f',
  })
  id!: string;

  @ApiProperty({
    description: 'URL pública y estable de la foto (no caduca)',
    example:
      'https://abcdefghijklmnop.supabase.co/storage/v1/object/public/fotos-negocios/negocios/uid/9f4c2a1e.jpg',
  })
  url!: string;
}

export class FotosNegocioDto {
  @ApiProperty({
    description: 'Foto de portada del negocio o null si no tiene',
    type: FotoDto,
    nullable: true,
  })
  portada!: FotoDto | null;

  @ApiProperty({
    description: 'Fotos de galería del negocio (máximo 5)',
    type: [FotoDto],
    example: [],
  })
  galeria!: FotoDto[];
}
