import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FirebaseService } from '../firebase/firebase.service.js';
import { FirebaseAuthGuard } from './firebase-auth.guard.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

function contexto(authorization?: string) {
  const peticion: {
    headers: Record<string, string | undefined>;
    usuario?: UsuarioAutenticado;
  } = {
    headers: { authorization },
  };
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => peticion }),
  } as unknown as ExecutionContext;
  return { ctx, peticion };
}

function crearGuard({
  publico = false,
  verifyIdToken = vi.fn(),
  configurado = true,
} = {}) {
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(publico),
  } as unknown as Reflector;
  const firebase = {
    auth: () => {
      if (!configurado) throw new ServiceUnavailableException();
      return { verifyIdToken };
    },
  } as unknown as FirebaseService;
  return new FirebaseAuthGuard(reflector, firebase);
}

describe('FirebaseAuthGuard', () => {
  it('deja pasar las rutas marcadas con @Publico() sin token', async () => {
    const { ctx } = contexto();
    await expect(crearGuard({ publico: true }).canActivate(ctx)).resolves.toBe(
      true,
    );
  });

  it('responde 401 si no hay token', async () => {
    const { ctx } = contexto();
    await expect(crearGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('responde 401 si la cabecera no es Bearer', async () => {
    const { ctx } = contexto('Basic abc');
    await expect(crearGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('responde 401 si Firebase rechaza el token', async () => {
    const verifyIdToken = vi.fn().mockRejectedValue(new Error('token vencido'));
    const { ctx } = contexto('Bearer malo');
    await expect(
      crearGuard({ verifyIdToken }).canActivate(ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('responde 503 si Firebase no está configurado', async () => {
    const { ctx } = contexto('Bearer algo');
    await expect(
      crearGuard({ configurado: false }).canActivate(ctx),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('deja el uid, el correo y el tipo de cuenta en la petición', async () => {
    const verifyIdToken = vi.fn().mockResolvedValue({
      uid: 'u1',
      email: 'ana@correo.com',
      tipo: 'negocio',
    });
    const { ctx, peticion } = contexto('Bearer bueno');
    await expect(crearGuard({ verifyIdToken }).canActivate(ctx)).resolves.toBe(
      true,
    );
    expect(verifyIdToken).toHaveBeenCalledWith('bueno');
    expect(peticion.usuario).toEqual({
      uid: 'u1',
      correo: 'ana@correo.com',
      tipo: 'negocio',
    });
  });

  it('guarda nombre, proveedor y verificación del correo cuando vienen en el token', async () => {
    const verifyIdToken = vi.fn().mockResolvedValue({
      uid: 'g1',
      email: 'ana@gmail.com',
      name: 'Ana Pérez',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    });
    const { ctx, peticion } = contexto('Bearer bueno');
    await expect(crearGuard({ verifyIdToken }).canActivate(ctx)).resolves.toBe(
      true,
    );
    expect(peticion.usuario).toMatchObject({
      uid: 'g1',
      nombre: 'Ana Pérez',
      proveedor: 'google.com',
      correoVerificado: true,
    });
  });
});
