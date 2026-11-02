import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DireccionDto } from './dto/direccion.dto.js';

export function esDireccionCompleta(valor: unknown): valor is DireccionDto {
  return (
    valor !== null &&
    typeof valor === 'object' &&
    !Array.isArray(valor) &&
    validateSync(plainToInstance(DireccionDto, valor), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }).length === 0
  );
}

export function armarDireccionTexto(direccion: DireccionDto): string {
  const interior = direccion.numeroInterior
    ? ` Int. ${direccion.numeroInterior}`
    : '';
  return `${direccion.calle} ${direccion.numeroExterior}${interior}, Col. ${direccion.colonia}, ${direccion.codigoPostal}, ${direccion.municipio}, ${direccion.estado}`;
}

// Compatibilidad temporal con negocios anteriores a BE#65; no se infieren campos.
export function leerDireccion(datos: Record<string, unknown>): {
  direccion: DireccionDto | null;
  direccionTexto: string;
} {
  if (esDireccionCompleta(datos.direccion)) {
    return {
      direccion: datos.direccion,
      direccionTexto: armarDireccionTexto(datos.direccion),
    };
  }
  const texto =
    typeof datos.direccion === 'string'
      ? datos.direccion
      : datos.direccionTexto;
  return {
    direccion: null,
    direccionTexto: typeof texto === 'string' ? texto : '',
  };
}
