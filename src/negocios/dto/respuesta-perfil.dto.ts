export class RespuestaPerfilDto {
  uidDueno!: string;
  nombre!: string;
  descripcion?: string;
  categoriaId?: string;
  telefono!: string;
  correoContacto?: string;
  direccion?: string;
  zonaHoraria!: string;
  activo!: boolean;
  perfilCompleto!: boolean;
  camposFaltantes!: string[];
  visible!: boolean;
  aceptaReservas!: boolean;
  tieneHorario!: boolean;
  serviciosActivos!: number;
  palabrasClave!: string[];
  creadoEn?: string;
  actualizadoEn?: string;
}
