import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import type { EliminarCuentaService } from './eliminar-cuenta.service.js';
import type { FotoPerfilService } from './foto-perfil.service.js';
import { UsuariosController } from './usuarios.controller.js';
import type { UsuariosService } from './usuarios.service.js';

const metodo = () =>
  Object.getOwnPropertyDescriptor(
    UsuariosController.prototype,
    'eliminarCuenta',
  )!.value as () => void;

describe('UsuariosController - eliminar la cuenta (HU-C14, T18)', () => {
  it('DELETE /usuarios/yo responde 204, es privada y solo de clientes (RN-09)', () => {
    expect(Reflect.getMetadata('path', metodo())).toBe('yo');
    expect(Reflect.getMetadata('method', metodo())).toBe(RequestMethod.DELETE);
    expect(Reflect.getMetadata('__httpCode__', metodo())).toBe(204);
    const reflector = new Reflector();
    const objetivos = [metodo(), UsuariosController];
    expect(reflector.getAllAndOverride(ES_PUBLICO, objetivos)).toBeUndefined();
    expect(reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, objetivos)).toBe(
      'cliente',
    );
  });

  it('documenta 204, 409 con las reservas, 401, 403 y 503 en Swagger', () => {
    const respuestas = Reflect.getMetadata(
      'swagger/apiResponse',
      metodo(),
    ) as Record<string, { description?: string }>;
    expect(Object.keys(respuestas).sort()).toEqual([
      '204',
      '401',
      '403',
      '409',
      '503',
    ]);
    expect(respuestas['409'].description).toContain('reservas');
  });

  it('elimina la cuenta del uid del token, nunca de la URL ni del cuerpo (RN-04)', async () => {
    const eliminar = vi.fn().mockResolvedValue(undefined);
    const controlador = new UsuariosController(
      {} as UsuariosService,
      {} as FotoPerfilService,
      { eliminar } as unknown as EliminarCuentaService,
    );
    await expect(
      controlador.eliminarCuenta({ uid: 'c1', tipo: 'cliente' }),
    ).resolves.toBeUndefined();
    expect(eliminar).toHaveBeenCalledWith('c1');
  });
});
