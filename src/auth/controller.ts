import { Controller, Get } from '@nestjs/common';
import { UsuarioActual } from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';

@Controller('auth')
export class AuthController {
  // El FirebaseAuthGuard es global (APP_GUARD), así que no hay que ponerlo aquí.
  // No lleva @SoloNegocio() ni @SoloCliente() porque tanto cliente como negocio
  // necesitan saber quiénes son (la app Flutter y el panel web).
  @Get('yo')
  getYo(@UsuarioActual() usuario: UsuarioAutenticado) {
    return {
      uid: usuario.uid,
      nombre: usuario.nombre,
      correo: usuario.correo,
      tipo: usuario.tipo,
      // Solo se incluye negocioId si es negocio.
      ...(usuario.tipo === 'negocio'
        ? { negocioId: usuario.negocioId }
        : {}),
    };
  }
}