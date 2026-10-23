import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import { NegociosPublicosController } from './negocios-publicos.controller.js';

describe('NegociosPublicosController', () => {
  it('C4 marca la ruta como pública sin exigir tipo de cuenta', () => {
    const reflector = new Reflector();
    const objetivos = [
      Object.getOwnPropertyDescriptor(
        NegociosPublicosController.prototype,
        'listar',
      )!.value as () => void,
      NegociosPublicosController,
    ];
    expect(reflector.getAllAndOverride(ES_PUBLICO, objetivos)).toBe(true);
    expect(
      reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, objetivos),
    ).toBeUndefined();
  });
});
