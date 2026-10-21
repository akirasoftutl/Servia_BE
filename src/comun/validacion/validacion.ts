import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from '@nestjs/common';

// Restricciones de class-validator que significan "el campo no vino".
// Cuando un campo falta, se reporta solo su mensaje de obligatoriedad
// en lugar de acumular todos los mensajes del campo.
const RESTRICCIONES_DE_OBLIGATORIEDAD = new Set(['isEmpty', 'isNotEmpty']);

export interface CampoConError {
  campo: string;
  mensajes: string[];
}

/**
 * Aplana los errores de validación y los agrupa por campo.
 * Mantiene el orden en que aparecen los errores y, por campo, elige:
 * - si el campo es obligatorio y no vino, solo el mensaje de obligatoriedad;
 * - si no, todos los mensajes de sus restricciones.
 */
export function agruparErroresPorCampo(
  errores: ValidationError[],
): CampoConError[] {
  const grupos = new Map<string, string[]>();

  const visitar = (lista: ValidationError[]): void => {
    for (const error of lista) {
      if (error.children?.length) {
        visitar(error.children);
        continue;
      }

      const campo = error.property;
      if (!grupos.has(campo)) {
        grupos.set(campo, []);
      }

      const restricciones = Object.entries(error.constraints ?? {});
      const obligatoria = restricciones.find(([clave]) =>
        RESTRICCIONES_DE_OBLIGATORIEDAD.has(clave),
      );

      const mensajes = obligatoria
        ? [obligatoria[1]]
        : restricciones.map(([clave, mensaje]) =>
            clave === 'whitelistValidation'
              ? `El campo '${campo}' no está permitido.`
              : mensaje,
          );

      grupos.set(campo, [...(grupos.get(campo) ?? []), ...mensajes]);
    }
  };

  visitar(errores);

  return [...grupos.entries()].map(([campo, mensajes]) => ({
    campo,
    mensajes,
  }));
}

/**
 * Fábrica de errores del ValidationPipe global.
 * Conserva el formato estándar de Nest (statusCode, message, error) y suma
 * `camposConError` con los nombres de los campos que fallaron, para que el
 * cliente no tenga que interpretar los textos (RN-18, RN-19, RN-20).
 */
export function exceptionFactoryValidacion(
  errores: ValidationError[],
): BadRequestException {
  const grupos = agruparErroresPorCampo(errores);

  return new BadRequestException({
    statusCode: 400,
    message: grupos.flatMap((grupo) => grupo.mensajes),
    error: 'Bad Request',
    camposConError: grupos.map((grupo) => grupo.campo),
  });
}
