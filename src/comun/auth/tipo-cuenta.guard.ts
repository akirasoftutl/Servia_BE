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
import { FirebaseService } from '../firebase/firebase.service.js';

interface Peticion {
  usuario?: UsuarioAutenticado;
}

@Injectable()
export class TipoCuentaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly firebase: FirebaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publico = this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (publico) return true;

    const requerido = this.reflector.getAllAndOverride<TipoCuenta>(
      TIPO_CUENTA_REQUERIDO,
      [context.getHandler(), context.getClass()],
    );
    if (!requerido) return true;

    const peticion = context.switchToHttp().getRequest<Peticion>();
    const usuario = peticion.usuario;

    if (!usuario || !usuario.uid) {
      throw new UnauthorizedException('Falta el token de sesión o el UID.');
    }

    // 1. Intentamos obtener el tipo del usuario desde el objeto que dejó el primer guard
    let tipoReal = usuario.tipo;

    // 2. SI NO HAY TIPO, VAMOS A FIRESTORE OBLIGATORIAMENTE
    if (!tipoReal) {
      try {
        const db = this.firebase.firestore();
        const doc = await db.collection('usuarios').doc(usuario.uid).get();
        
        if (doc.exists) {
          tipoReal = doc.data()?.tipo as TipoCuenta;
        }
      } catch (error) {
        console.error("Error consultando Firestore en el Guard:", error);
        // Si Firestore falla, no podemos dejar pasar por seguridad
        throw new ForbiddenException('Error verificando permisos de usuario.');
      }
    }

    // 3. Verificamos si el tipo encontrado coincide con el que exige la ruta
    if (tipoReal !== requerido) {
      throw new ForbiddenException(
        `Esta ruta solo está disponible para cuentas de ${requerido}. (Tu tipo es: ${tipoReal || 'desconocido'})`,
      );
    }

    return true;
  }
}  