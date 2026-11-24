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

it('HU-C93 declara cercanos pública antes de :id y documenta su contrato', async () => {
  const { NegociosController } = await import('./negocios.controller.js');
  const prototipo = NegociosController.prototype;
  const metodo = Object.getOwnPropertyDescriptor(prototipo, 'listarCercanos')!
    .value as () => void;
  const objetivos = [metodo, NegociosController];
  expect(new Reflector().getAllAndOverride(ES_PUBLICO, objetivos)).toBe(true);
  expect(Reflect.getMetadata('path', metodo)).toBe('cercanos');
  const metodos = Object.getOwnPropertyNames(prototipo);
  expect(metodos.indexOf('listarCercanos')).toBeLessThan(
    metodos.indexOf('obtenerNegocioPublico'),
  );
  const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
  expect(operacion.summary).toContain('HU-C93');
  expect(operacion.description).toContain('no se guardan ni se registran');
});

it('HU-C26 declara destacados pública y antes de :id en el módulo, y delega', async () => {
  const { NegociosController } = await import('./negocios.controller.js');
  const { NegociosModule } = await import('./negocios.module.js');
  const metodo = Object.getOwnPropertyDescriptor(
    NegociosPublicosController.prototype,
    'destacados',
  )!.value as () => void;
  const reflector = new Reflector();
  expect(
    reflector.getAllAndOverride(ES_PUBLICO, [
      metodo,
      NegociosPublicosController,
    ]),
  ).toBe(true);
  expect(
    reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, [
      metodo,
      NegociosPublicosController,
    ]),
  ).toBeUndefined();
  expect(Reflect.getMetadata('path', metodo)).toBe('destacados');
  // Nest registra las rutas en el orden de los controladores: si
  // NegociosController (GET :id) va antes, «destacados» se tomaría como un id.
  const controladores = Reflect.getMetadata(
    'controllers',
    NegociosModule,
  ) as unknown[];
  expect(controladores.indexOf(NegociosPublicosController)).toBeLessThan(
    controladores.indexOf(NegociosController),
  );
  const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
  expect(operacion.summary).toContain('HU-C26');
  expect(operacion.description).toContain(
    'confirmada por el PO el 24/11/2026 (T19)',
  );
  expect(operacion.description).toContain('RN-10');
  const resultado = { items: [] };
  const destacados = vi.fn().mockResolvedValue(resultado);
  const controlador = new NegociosPublicosController({
    destacados,
  } as unknown as NegociosPublicosService);
  expect(await controlador.destacados()).toBe(resultado);
});
