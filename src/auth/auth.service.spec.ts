import {
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { AuthService } from './auth.service.js';
import type { RegistroClienteDto } from './dto/registro-cliente.dto.js';

describe('AuthService', () => {
  describe('registrarCliente', () => {
    const dtoClienteValido: RegistroClienteDto = {
      nombre: 'Juan Pérez',
      correo: 'juan.perez@example.com',
      telefono: '4771234567',
      contrasena: 'Password123!',
    };

    it('registra exitosamente un cliente con claim "cliente" y guarda en usuarios sin la contraseña (MVP-01)', async () => {
      const createUserMock = vi.fn().mockResolvedValue({ uid: 'cliente-uid-123' });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const deleteUserMock = vi.fn().mockResolvedValue(undefined);

      const setMock = vi.fn().mockResolvedValue(undefined);
      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            set: setMock,
          }),
        }),
      };

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          setCustomUserClaims: setCustomUserClaimsMock,
          deleteUser: deleteUserMock,
        }),
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.registrarCliente(dtoClienteValido);

      expect(createUserMock).toHaveBeenCalledWith({
        email: 'juan.perez@example.com',
        password: 'Password123!',
        displayName: 'Juan Pérez',
      });
      expect(setCustomUserClaimsMock).toHaveBeenCalledWith('cliente-uid-123', {
        tipo: 'cliente',
      });
      expect(setMock).toHaveBeenCalled();

      // Verificar que la contraseña NUNCA se guardó en Firestore
      const datosGuardados = setMock.mock.calls[0][0];
      expect(datosGuardados).not.toHaveProperty('contrasena');
      expect(datosGuardados).not.toHaveProperty('password');
      expect(datosGuardados.tipo).toBe('cliente');
      expect(datosGuardados.activo).toBe(true);

      expect(deleteUserMock).not.toHaveBeenCalled();
      expect(resultado).toEqual({
        id: 'cliente-uid-123',
        nombre: 'Juan Pérez',
        correo: 'juan.perez@example.com',
        telefono: '4771234567',
        tipo: 'cliente',
        activo: true,
      });
    });

    it('responde 409 ConflictException si el correo ya existe en cualquier cuenta (RN-02)', async () => {
      const emailAlreadyInUseError = new Error('Email already in use') as any;
      emailAlreadyInUseError.code = 'auth/email-already-in-use';

      const createUserMock = vi.fn().mockRejectedValue(emailAlreadyInUseError);
      const deleteUserMock = vi.fn();

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          deleteUser: deleteUserMock,
        }),
        firestore: vi.fn(),
      } as unknown as FirebaseService);

      await expect(servicio.registrarCliente(dtoClienteValido)).rejects.toThrow(
        ConflictException,
      );
      expect(deleteUserMock).not.toHaveBeenCalled();
    });

    it('ejecuta rollback eliminando el usuario de Firebase Auth si la persistencia en Firestore falla', async () => {
      const createUserMock = vi.fn().mockResolvedValue({ uid: 'cliente-uid-rollback' });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const deleteUserMock = vi.fn().mockResolvedValue(undefined);

      const setMock = vi.fn().mockRejectedValue(new Error('Fallo de Firestore'));
      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            set: setMock,
          }),
        }),
      };

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          setCustomUserClaims: setCustomUserClaimsMock,
          deleteUser: deleteUserMock,
        }),
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(servicio.registrarCliente(dtoClienteValido)).rejects.toThrow(
        InternalServerErrorException,
      );

      // Verificamos que se ejecutó el rollback
      expect(deleteUserMock).toHaveBeenCalledWith('cliente-uid-rollback');
    });
  });
});
