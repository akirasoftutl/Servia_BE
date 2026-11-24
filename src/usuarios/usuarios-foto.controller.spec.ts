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

function metodo(nombre: 'subirFoto' | 'eliminarFoto'): () => void {
  return Object.getOwnPropertyDescriptor(UsuariosController.prototype, nombre)!
    .value as () => void;
}

function crear() {
  const fotos = {
    subir: vi.fn().mockResolvedValue({ id: 'f1', url: 'https://x/f1.jpg' }),
    eliminar: vi.fn().mockResolvedValue(undefined),
  };
  const controlador = new UsuariosController(
    {} as UsuariosService,
    fotos as unknown as FotoPerfilService,
    {} as EliminarCuentaService,
  );
  return { controlador, fotos };
}

describe('UsuariosController - foto de perfil (HU-C11)', () => {
  it('las dos rutas son privadas y solo de clientes (RN-09)', () => {
    const reflector = new Reflector();
    for (const nombre of ['subirFoto', 'eliminarFoto'] as const) {
      const objetivos = [metodo(nombre), UsuariosController];
      expect(
        reflector.getAllAndOverride(ES_PUBLICO, objetivos),
      ).toBeUndefined();
      expect(
        reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, objetivos),
      ).toBe('cliente');
    }
  });

  it('expone POST y DELETE /usuarios/yo/foto con 201 y 204', () => {
    expect(Reflect.getMetadata('path', metodo('subirFoto'))).toBe('yo/foto');
    expect(Reflect.getMetadata('method', metodo('subirFoto'))).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata('__httpCode__', metodo('subirFoto'))).toBe(201);
    expect(Reflect.getMetadata('path', metodo('eliminarFoto'))).toBe('yo/foto');
    expect(Reflect.getMetadata('method', metodo('eliminarFoto'))).toBe(
      RequestMethod.DELETE,
    );
    expect(Reflect.getMetadata('__httpCode__', metodo('eliminarFoto'))).toBe(
      204,
    );
  });

  it('documenta en Swagger los códigos de error', () => {
    const subir = Reflect.getMetadata(
      'swagger/apiResponse',
      metodo('subirFoto'),
    );
    const borrar = Reflect.getMetadata(
      'swagger/apiResponse',
      metodo('eliminarFoto'),
    );
    for (const codigo of ['201', '400', '401', '403', '413', '503']) {
      expect(subir).toHaveProperty(codigo);
    }
    for (const codigo of ['204', '401', '403']) {
      expect(borrar).toHaveProperty(codigo);
    }
  });

  it('usa el uid del token, nunca el de la petición (RN-04)', async () => {
    const { controlador, fotos } = crear();
    const archivo = { buffer: Buffer.from([1]), size: 1 };

    await controlador.subirFoto({ uid: 'c1', tipo: 'cliente' }, archivo);
    await controlador.eliminarFoto({ uid: 'c1', tipo: 'cliente' });

    expect(fotos.subir).toHaveBeenCalledWith('c1', archivo);
    expect(fotos.eliminar).toHaveBeenCalledWith('c1');
  });
});
