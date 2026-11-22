import 'reflect-metadata';
import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import { LugaresController } from './lugares.controller.js';
import type { LugaresService } from './lugares.service.js';

describe('LugaresController (Servia_BE#61)', () => {
  it('exige una cuenta de negocio y no es público (RN-07)', () => {
    const reflector = new Reflector();
    expect(
      reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, [LugaresController]),
    ).toBe('negocio');
    expect(
      reflector.getAllAndOverride(ES_PUBLICO, [LugaresController]),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata('swagger/apiSecurity', LugaresController),
    ).toEqual([{ bearer: [] }]);
  });

  it('documenta las respuestas 200, 400, 401, 403, 429 y 503 y el costo en Swagger', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      LugaresController.prototype,
      'autocompletar',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);

    expect(Object.keys(respuestas).sort()).toEqual(
      ['200', '400', '401', '403', '429', '503'].sort(),
    );
    for (const texto of ['México', 'español', 'hasta 5', 'Costo', '30', 'D8']) {
      expect(operacion.description).toContain(texto);
    }
    expect(respuestas[503].description).toContain(
      'No se pudieron obtener sugerencias. Escribe la dirección a mano.',
    );
  });

  it('pasa el uid del negocio, q y sesion al servicio', async () => {
    const sugerencias = [{ texto: 'Calle 1', lugarId: 'abc' }];
    const autocompletar = vi.fn().mockResolvedValue(sugerencias);
    const controlador = new LugaresController({
      autocompletar,
    } as unknown as LugaresService);

    expect(
      await controlador.autocompletar(
        { uid: 'n1', tipo: 'negocio' },
        { q: 'Calle', sesion: 's1' },
      ),
    ).toBe(sugerencias);
    expect(autocompletar).toHaveBeenCalledExactlyOnceWith('n1', 'Calle', 's1');
  });

  it('responde 401 si no hay usuario', async () => {
    const controlador = new LugaresController({} as LugaresService);
    await expect(
      controlador.autocompletar(undefined, { q: 'abc', sesion: 's' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('detalle: documenta respuestas 200, 400, 401, 403, 429 y 503 y el contrato (Servia_BE#96)', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      LugaresController.prototype,
      'detalle',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    expect(Object.keys(respuestas).sort()).toEqual(
      ['200', '400', '401', '403', '429', '503'].sort(),
    );
    for (const texto of [
      'numeroExterior',
      'vacía',
      '32',
      'D8',
      '30',
      'ubicacion {lat,lng}',
      'null',
      'HU-N104',
    ]) {
      expect(operacion.description).toContain(texto);
    }
    expect(respuestas[503].description).toContain(
      'No se pudo obtener el detalle. Completa la dirección a mano.',
    );
  });

  it('detalle: pasa el uid del negocio, lugarId y sesion al servicio y responde 401 sin usuario', async () => {
    const domicilio = { calle: 'Calle', estado: 'Guanajuato' };
    const detalle = vi.fn().mockResolvedValue(domicilio);
    const controlador = new LugaresController({
      detalle,
    } as unknown as LugaresService);
    expect(
      await controlador.detalle(
        { uid: 'n1', tipo: 'negocio' },
        { lugarId: 'abc', sesion: 's1' },
      ),
    ).toBe(domicilio);
    expect(detalle).toHaveBeenCalledExactlyOnceWith('n1', 'abc', 's1');
    await expect(
      controlador.detalle(undefined, { lugarId: 'abc', sesion: 's' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
