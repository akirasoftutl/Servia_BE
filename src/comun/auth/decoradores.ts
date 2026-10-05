import {
  ExecutionContext,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

export const ES_PUBLICO = 'esPublico';

// Marca una ruta o un controlador que no necesita token (por ejemplo /salud o el registro).
export const Publico = () => SetMetadata(ES_PUBLICO, true);

// Inyecta en el handler el usuario que dejó el guard: `perfil(@UsuarioActual() usuario: UsuarioAutenticado)`.
export const UsuarioActual = createParamDecorator(
  (_dato: unknown, ctx: ExecutionContext): UsuarioAutenticado | undefined =>
    ctx.switchToHttp().getRequest<{ usuario?: UsuarioAutenticado }>().usuario,
);
