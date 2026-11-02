import 'reflect-metadata';
import { vi } from 'vitest';
import type { NegociosPublicosService } from './negocios-publicos.service.js';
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

it('C6 documenta MVP-14, reglas y errores, y delega los filtros', async () => {
  const metodo = Object.getOwnPropertyDescriptor(
    NegociosPublicosController.prototype,
    'listar',
  )!.value as () => void;
  const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
  const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
  expect(operacion.summary).toContain('MVP-14');
  for (const texto of [
    'RN-10',
    'RN-11',
    'q',
    'categoriaId',
    '500',
    'vacío o corto',
  ]) {
    expect(operacion.description).toContain(texto);
  }
  for (const texto of ['q', 'categoriaId', 'inactiva', 'RN-10', 'RN-11']) {
    expect(respuestas[400].description).toContain(texto);
  }
  const resultado = { items: [], siguiente: null };
  const listar = vi.fn().mockResolvedValue(resultado);
  const controlador = new NegociosPublicosController({
    listar,
  } as unknown as NegociosPublicosService);
  const filtro = {
    limite: 2,
    q: 'corte',
    categoriaId: 'cabello',
    cursor: 'anterior',
  };
  expect(await controlador.listar(filtro)).toBe(resultado);
  expect(listar).toHaveBeenCalledExactlyOnceWith(filtro);
});
