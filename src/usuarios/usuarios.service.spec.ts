import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { UsuariosService } from './usuarios.service.js';

interface Doble {
  servicio: UsuariosService;
  doc: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  getUser: ReturnType<typeof vi.fn>;
  updateUser: ReturnType<typeof vi.fn>;
}

// Dobles de Firebase Auth y Firestore: nunca se usan credenciales reales.
function crearDoble(
  datos: Record<string, unknown> | undefined,
  opciones: {
    correoAuth?: string;
    update?: ReturnType<typeof vi.fn>;
    updateUser?: ReturnType<typeof vi.fn>;
  } = {},
): Doble {
  const update = opciones.update ?? vi.fn().mockResolvedValue(undefined);
  const updateUser =
    opciones.updateUser ?? vi.fn().mockResolvedValue(undefined);
  const getUser = vi
    .fn()
    .mockResolvedValue({ email: opciones.correoAuth ?? datos?.correo });
  const doc = vi.fn().mockReturnValue({
    get: vi.fn().mockResolvedValue({
      exists: datos !== undefined,
      data: () => datos,
    }),
    update,
  });
  const servicio = new UsuariosService({
    auth: () => ({ getUser, updateUser }),
    firestore: () => ({ collection: vi.fn().mockReturnValue({ doc }) }),
  } as unknown as FirebaseService);
  return { servicio, doc, update, getUser, updateUser };
}

const cliente = {
  tipo: 'cliente',
  nombre: 'Juan Pérez',
  correo: 'juan@example.com',
  telefono: '4771234567',
  activo: true,
};

describe('UsuariosService', () => {
  describe('obtenerPerfil (MVP-05: el cliente ve su nombre, correo y teléfono)', () => {
    it('devuelve nombre, correo y teléfono de usuarios/{uid} del token', async () => {
      const { servicio, doc } = crearDoble(cliente);

      await expect(servicio.obtenerPerfil('c1')).resolves.toEqual({
        nombre: 'Juan Pérez',
        correo: 'juan@example.com',
        telefono: '4771234567',
      });
      expect(doc).toHaveBeenCalledWith('c1');
    });

    it('responde 404 si la cuenta no tiene perfil', async () => {
      const { servicio } = crearDoble(undefined);
      await expect(servicio.obtenerPerfil('c1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('responde 403 si la cuenta está desactivada (RN-08)', async () => {
      const { servicio } = crearDoble({ ...cliente, activo: false });
      await expect(servicio.obtenerPerfil('c1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('responde 403 si el documento es de un negocio (RN-09)', async () => {
      const { servicio } = crearDoble({ ...cliente, tipo: 'negocio' });
      await expect(servicio.obtenerPerfil('c1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
