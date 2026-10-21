import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  agruparErroresPorCampo,
  exceptionFactoryValidacion,
} from './validacion.js';

function errorDe(
  property: string,
  constraints: Record<string, string>,
  children: ValidationError[] = [],
): ValidationError {
  return { property, constraints, children } as ValidationError;
}

describe('validacion', () => {
  describe('agruparErroresPorCampo', () => {
    it('agrupa los mensajes por campo', () => {
      const grupos = agruparErroresPorCampo([
        errorDe('precio', { min: 'El precio debe ser mayor o igual a 0.' }),
        errorOfNombre(),
      ]);

      expect(grupos.map((g) => g.campo)).toEqual(['precio', 'nombre']);
      expect(grupos[0].mensajes).toEqual([
        'El precio debe ser mayor o igual a 0.',
      ]);
    });

    it('deja solo el mensaje de obligatoriedad cuando el campo no vino', () => {
      const grupos = agruparErroresPorCampo([
        errorDe('nombre', {
          maxLength: 'El nombre no puede exceder 100 caracteres.',
          matches: 'El nombre no puede contener solo espacios en blanco.',
          isNotEmpty: 'El nombre del servicio es obligatorio.',
          isString: 'El nombre del servicio debe ser texto.',
        }),
      ]);

      expect(grupos[0].mensajes).toEqual([
        'El nombre del servicio es obligatorio.',
      ]);
    });

    it('traduce el mensaje de campo no permitido', () => {
      const grupos = agruparErroresPorCampo([
        errorDe('otro', {
          whitelistValidation: 'property otro should not exist',
        }),
      ]);

      expect(grupos[0].mensajes).toEqual([
        "El campo 'otro' no está permitido.",
      ]);
    });

    it('baja a los errores anidados', () => {
      const grupos = agruparErroresPorCampo([
        errorDe('padre', {}, [
          errorDe('hijo', { isNotEmpty: 'El hijo es obligatorio.' }),
        ]),
      ]);

      expect(grupos.map((g) => g.campo)).toEqual(['hijo']);
    });
  });

  describe('exceptionFactoryValidacion', () => {
    it('devuelve un 400 con el mensaje y los campos que fallaron', () => {
      const excepcion = exceptionFactoryValidacion([
        errorDe('precio', { min: 'El precio debe ser mayor o igual a 0.' }),
        errorOfNombre(),
      ]);

      expect(excepcion).toBeInstanceOf(BadRequestException);

      const respuesta = excepcion.getResponse() as any;
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.error).toBe('Bad Request');
      expect(respuesta.message).toContain(
        'El precio debe ser mayor o igual a 0.',
      );
      expect(respuesta.camposConError).toEqual(['precio', 'nombre']);
    });
  });
});

function errorOfNombre(): ValidationError {
  return errorDe('nombre', {
    isNotEmpty: 'El nombre del servicio es obligatorio.',
  });
}
