import {
  ExecutionContext,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import type { TipoCuenta, UsuarioAutenticado } from './usuario-autenticado.js';

export const ES_PUBLICO = 'esPublico';
export const TIPO_CUENTA_REQUERIDO = 'tipoCuentaRequerido';

// Marca una ruta o un controlador que no necesita token (por ejemplo /salud o el registro).
export const Publico = () => SetMetadata(ES_PUBLICO, true);

// Restringe una ruta o controlador al tipo de cuenta indicado (RN-07, RN-09).
// Las valida TipoCuentaGuard; una cuenta del otro tipo recibe 403.
export const SoloCliente = () =>
  SetMetadata(TIPO_CUENTA_REQUERIDO, 'cliente' satisfies TipoCuenta);

export const SoloNegocio = () =>
  SetMetadata(TIPO_CUENTA_REQUERIDO, 'negocio' satisfies TipoCuenta);

// Inyecta en el handler el usuario que dejó el guard: `perfil(@UsuarioActual() usuario: UsuarioAutenticado)`.
export const UsuarioActual = createParamDecorator(
  (_dato: unknown, ctx: ExecutionContext): UsuarioAutenticado | undefined =>
    ctx.switchToHttp().getRequest<{ usuario?: UsuarioAutenticado }>().usuario,
);
