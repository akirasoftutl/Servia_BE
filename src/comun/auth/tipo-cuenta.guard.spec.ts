import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ES_PUBLICO, TIPO_CUENTA_REQUERIDO } from './decoradores.js';
import { TipoCuentaGuard } from './tipo-cuenta.guard.js';
import type { TipoCuenta, UsuarioAutenticado } from './usuario-autenticado.js';

function contexto(usuario?: UsuarioAutenticado) {
  const peticion = { usuario };
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => peticion }),
  } as unknown as ExecutionContext;
  return ctx;
}

function crearGuard({
  publico = false,
  requerido,
}: { publico?: boolean; requerido?: TipoCuenta } = {}) {
  const reflector = {
    getAllAndOverride: vi.fn((clave: unknown) => {
      if (clave === ES_PUBLICO) return publico;
      if (clave === TIPO_CUENTA_REQUERIDO) return requerido;
      return undefined;
    }),
  } as unknown as Reflector;
  return new TipoCuentaGuard(reflector);
}

describe('TipoCuentaGuard', () => {
  it('deja pasar una ruta sin restricción de tipo', () => {
    expect(
      crearGuard().canActivate(contexto({ uid: 'u1', tipo: 'cliente' })),
    ).toBe(true);
  });

  it('deja pasar las rutas marcadas con @Publico()', () => {
    expect(crearGuard({ publico: true }).canActivate(contexto())).toBe(true);
  });

  it('deja pasar al negocio en un endpoint @SoloNegocio()', () => {
    expect(
      crearGuard({ requerido: 'negocio' }).canActivate(
        contexto({ uid: 'u1', tipo: 'negocio' }),
      ),
    ).toBe(true);
  });

  it('responde 403 a un cliente en un endpoint @SoloNegocio() (RN-07)', () => {
    expect(() =>
      crearGuard({ requerido: 'negocio' }).canActivate(
        contexto({ uid: 'u1', tipo: 'cliente' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('deja pasar al cliente en un endpoint @SoloCliente()', () => {
    expect(
      crearGuard({ requerido: 'cliente' }).canActivate(
        contexto({ uid: 'u1', tipo: 'cliente' }),
      ),
    ).toBe(true);
  });

  it('responde 403 a un negocio en un endpoint @SoloCliente() (RN-07)', () => {
    expect(() =>
      crearGuard({ requerido: 'cliente' }).canActivate(
        contexto({ uid: 'u1', tipo: 'negocio' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('responde 401 si no hay usuario en la petición', () => {
    expect(() =>
      crearGuard({ requerido: 'negocio' }).canActivate(contexto()),
    ).toThrow(UnauthorizedException);
  });
});
