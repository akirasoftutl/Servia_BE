import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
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
        foto: null,
      });
      expect(doc).toHaveBeenCalledWith('c1');
    });

    it('devuelve foto { id, url } cuando el cliente la tiene (HU-C11)', async () => {
      const foto = {
        id: 'f1',
        url: 'https://x.supabase.co/a/clientes/c1/f1.jpg',
      };
      const { servicio } = crearDoble({ ...cliente, foto });

      await expect(servicio.obtenerPerfil('c1')).resolves.toMatchObject({
        foto,
      });
    });

    it.each([{ id: 'f1' }, { url: 'https://x' }, 'texto', 5, {}])(
      'devuelve foto null si el campo guardado está malformado (%j)',
      async (foto) => {
        const { servicio } = crearDoble({ ...cliente, foto });

        await expect(servicio.obtenerPerfil('c1')).resolves.toMatchObject({
          foto: null,
        });
      },
    );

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

  describe('actualizarPerfil (MVP-05)', () => {
    it('edita nombre y teléfono normalizados, con actualizadoEn y sin tocar Auth', async () => {
      const { servicio, update, updateUser, doc } = crearDoble(cliente);

      const resultado = await servicio.actualizarPerfil('c1', {
        nombre: '  Juan Pablo Pérez ',
        telefono: '4779876543',
      });

      expect(doc).toHaveBeenCalledWith('c1');
      expect(update).toHaveBeenCalledTimes(1);
      const escrito = update.mock.calls[0][0] as Record<string, unknown>;
      expect(escrito).toMatchObject({
        nombre: 'Juan Pablo Pérez',
        telefono: '4779876543',
      });
      expect(escrito).toHaveProperty('actualizadoEn');
      expect(escrito).not.toHaveProperty('correo');
      expect(updateUser).not.toHaveBeenCalled();
      expect(resultado).toEqual({
        nombre: 'Juan Pablo Pérez',
        correo: 'juan@example.com',
        telefono: '4779876543',
        foto: null,
      });
    });

    it('responde 400 con el cuerpo vacío sin leer ni escribir nada', async () => {
      const { servicio, update, doc, updateUser } = crearDoble(cliente);
      await expect(servicio.actualizarPerfil('c1', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(doc).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
    });

    it('responde 400 si el nombre queda con menos de 2 caracteres al quitar espacios', async () => {
      const { servicio, update } = crearDoble(cliente);
      await expect(
        servicio.actualizarPerfil('c1', { nombre: '    ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    });

    it('cambia un correo libre primero en Auth y después en Firestore, normalizado (RN-02)', async () => {
      const orden: string[] = [];
      const updateUser = vi.fn().mockImplementation(async () => {
        orden.push('auth');
      });
      const update = vi.fn().mockImplementation(async () => {
        orden.push('firestore');
      });
      const { servicio } = crearDoble(cliente, { update, updateUser });

      const resultado = await servicio.actualizarPerfil('c1', {
        correo: ' Nuevo@Example.com ',
      });

      expect(updateUser).toHaveBeenCalledWith('c1', {
        email: 'nuevo@example.com',
      });
      expect(update.mock.calls[0][0]).toMatchObject({
        correo: 'nuevo@example.com',
      });
      expect(orden).toEqual(['auth', 'firestore']);
      expect(resultado.correo).toBe('nuevo@example.com');
    });

    it('con su propio correo (aunque cambie mayúsculas) no llama a Auth ni responde 409', async () => {
      const updateUser = vi.fn().mockRejectedValue({
        code: 'auth/email-already-exists',
      });
      const { servicio, update } = crearDoble(cliente, { updateUser });

      await expect(
        servicio.actualizarPerfil('c1', { correo: 'JUAN@example.com' }),
      ).resolves.toMatchObject({ correo: 'juan@example.com' });
      expect(updateUser).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('responde 409 si el correo ya es de otra cuenta y no escribe en Firestore (RN-02, D10)', async () => {
      const updateUser = vi.fn().mockRejectedValue({
        code: 'auth/email-already-exists',
      });
      const { servicio, update } = crearDoble(cliente, { updateUser });

      await expect(
        servicio.actualizarPerfil('c1', {
          nombre: 'Otro Nombre',
          correo: 'ocupado@example.com',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
      expect(updateUser).toHaveBeenCalledTimes(1);
    });

    it('si falla Firestore revierte el correo en Auth y responde 500', async () => {
      const updateUser = vi.fn().mockResolvedValue(undefined);
      const update = vi.fn().mockRejectedValue(new Error('Firestore caído'));
      const { servicio } = crearDoble(cliente, {
        update,
        updateUser,
        correoAuth: 'juan@example.com',
      });

      await expect(
        servicio.actualizarPerfil('c1', { correo: 'nuevo@example.com' }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateUser).toHaveBeenNthCalledWith(1, 'c1', {
        email: 'nuevo@example.com',
      });
      expect(updateUser).toHaveBeenNthCalledWith(2, 'c1', {
        email: 'juan@example.com',
      });
    });

    it('si falla Firestore sin cambio de correo no toca Auth', async () => {
      const update = vi.fn().mockRejectedValue(new Error('Firestore caído'));
      const { servicio, updateUser } = crearDoble(cliente, { update });

      await expect(
        servicio.actualizarPerfil('c1', { telefono: '4779876543' }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateUser).not.toHaveBeenCalled();
    });

    it('responde 403 a una cuenta desactivada sin escribir (RN-08)', async () => {
      const { servicio, update, updateUser } = crearDoble({
        ...cliente,
        activo: false,
      });
      await expect(
        servicio.actualizarPerfil('c1', { correo: 'nuevo@example.com' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(update).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
    });
  });
});
