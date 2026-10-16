import { IsString, IsOptional, IsEmail, IsNotEmpty } from 'class-validator';

export class ActualizarPerfilDto {
  @IsString()
  @IsOptional()
  @IsNotEmpty()
  nombre?: string;

  @IsString()
  @IsOptional()
  descripcion?: string;

  @IsString()
  @IsOptional()
  categoriaId?: string;

  @IsString()
  @IsOptional()
  telefono?: string;

  @IsEmail()
  @IsOptional()
  correoContacto?: string;

  @IsString()
  @IsOptional()
  direccion?: string;
}
