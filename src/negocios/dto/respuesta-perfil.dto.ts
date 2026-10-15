export class RespuestaPerfilDto {
  id: string;
  nombre?: string;
  descripcion?: string;
  categoria?: string;
  telefono?: string;
  correoContacto?: string;
  direccion?: string;
  perfilCompleto: boolean;
  camposFaltantes: string[];
}