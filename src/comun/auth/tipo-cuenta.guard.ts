import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ES_PUBLICO, TIPO_CUENTA_REQUERIDO } from './decoradores.js';
import type { TipoCuenta, UsuarioAutenticado } from './usuario-autenticado.js';

interface Peticion {
  usuario?: UsuarioAutenticado;
}

// Deja pasar solo a la cuenta del tipo exigido por @SoloCliente() o @SoloNegocio().
// Corre después de FirebaseAuthGuard, así que el usuario ya está en la petición.
// Una cuenta del otro tipo recibe 403 (RN-07).
@Injectable()
export class TipoCuentaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const publico = this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (publico) {
      return true;
    }

    const requerido = this.reflector.getAllAndOverride<TipoCuenta>(
      TIPO_CUENTA_REQUERIDO,
      [context.getHandler(), context.getClass()],
    );
    if (!requerido) {
      return true;
    }

    const peticion = context.switchToHttp().getRequest<Peticion>();
    const usuario = peticion.usuario;
    if (!usuario) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    if (usuario.tipo !== requerido) {
      throw new ForbiddenException(
        `Esta ruta solo está disponible para cuentas de ${requerido}.`,
      );
    }

    return true;
  }
}
