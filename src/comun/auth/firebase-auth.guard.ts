import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FirebaseService } from '../firebase/firebase.service.js';
import { ES_PUBLICO } from './decoradores.js';
import type { TipoCuenta, UsuarioAutenticado } from './usuario-autenticado.js';

interface Peticion {
  headers: Record<string, string | string[] | undefined>;
  usuario?: UsuarioAutenticado;
}

// Valida el ID token de Firebase Authentication de cada petición y deja el usuario
// en `request.usuario`. Las rutas con @Publico() no lo piden.
@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly firebase: FirebaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publico = this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (publico) {
      return true;
    }

    const peticion = context.switchToHttp().getRequest<Peticion>();
    const token = extraerToken(peticion.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Falta el token de sesión.');
    }

    // Si Firebase no está configurado, auth() responde 503 en lugar de 401.
    const auth = this.firebase.auth();
    try {
      const decodificado = await auth.verifyIdToken(token);
      const datosFirebase = decodificado['firebase'] as
        Record<string, unknown> | undefined;
      const nombre = decodificado['name'] as string | undefined;
      const proveedor = datosFirebase?.['sign_in_provider'] as
        string | undefined;
      const correoVerificado = decodificado['email_verified'] as
        boolean | undefined;

      peticion.usuario = {
        uid: decodificado.uid,
        correo: decodificado.email,
        tipo: decodificado['tipo'] as TipoCuenta | undefined,
        // Solo se agregan las claves presentes para no cambiar el contrato de
        // las rutas que ya usan usuario.tipo.
        ...(nombre ? { nombre } : {}),
        ...(proveedor ? { proveedor } : {}),
        ...(correoVerificado === undefined ? {} : { correoVerificado }),
      };
      return true;
    } catch {
      throw new UnauthorizedException(
        'El token de sesión no es válido o ya venció.',
      );
    }
  }
}

function extraerToken(
  cabecera: string | string[] | undefined,
): string | undefined {
  const valor = Array.isArray(cabecera) ? cabecera[0] : cabecera;
  const [esquema, token] = valor?.split(' ') ?? [];
  return esquema?.toLowerCase() === 'bearer' && token ? token : undefined;
}
