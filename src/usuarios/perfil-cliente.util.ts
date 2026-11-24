import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { DocumentData } from 'firebase-admin/firestore';

/**
 * Comprueba que `usuarios/{uid}` exista y sea una cuenta de cliente activa, y
 * devuelve sus datos. Lo usan el perfil y la foto de perfil, también dentro de
 * transacciones.
 */
export function validarPerfilCliente(
  datos: DocumentData | undefined,
): DocumentData {
  if (datos === undefined) {
    throw new NotFoundException(
      'La cuenta no tiene un perfil registrado en el sistema.',
    );
  }

  // Igual que GET /auth/yo: la cuenta desactivada no puede usar el sistema (RN-08).
  if (datos.activo === false) {
    throw new ForbiddenException(
      'La cuenta está desactivada y no puede usar el sistema.',
    );
  }

  // HU-C14: la baja ya empezó; solo DELETE /usuarios/yo puede terminarla.
  if (datos.eliminandoEn != null) {
    throw new ForbiddenException('La cuenta se está eliminando.');
  }

  // Defensa adicional al claim del token: el documento debe ser de cliente (RN-09).
  if (datos.tipo !== undefined && datos.tipo !== 'cliente') {
    throw new ForbiddenException(
      'Esta ruta solo está disponible para cuentas de cliente.',
    );
  }

  return datos;
}
