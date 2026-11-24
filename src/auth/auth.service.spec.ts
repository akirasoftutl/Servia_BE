import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { AuthService, normalizarPalabrasClave } from './auth.service.js';
import type { RegistroClienteDto } from './dto/registro-cliente.dto.js';
import type { RegistroNegocioDto } from './dto/registro-negocio.dto.js';

describe('AuthService', () => {
  describe('normalizarPalabrasClave', () => {
    it('normaliza texto a minúsculas, quita acentos y signos', () => {
      expect(normalizarPalabrasClave('Peluquería & Barbería El Sol')).toEqual([
        'peluqueria',
        'barberia',
        'el',
        'sol',
      ]);
    });
  });

  describe('registrarNegocio', () => {
    const dtoValido: RegistroNegocioDto = {
      nombreNegocio: 'Barbería Clásica',
      correo: 'contacto@barberiaclasica.com',
      telefono: '4771234567',
      contrasena: 'Password123!',
    };

    it('registra exitosamente un negocio con custom claim negocio y perfilCompleto en false (MVP-02)', async () => {
      const createUserMock = vi
        .fn()
        .mockResolvedValue({ uid: 'negocio-uid-123' });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const deleteUserMock = vi.fn().mockResolvedValue(undefined);

      const batchSetMock = vi.fn();
      const batchCommitMock = vi.fn().mockResolvedValue(undefined);

      const fakeBatch = {
        set: batchSetMock,
        commit: batchCommitMock,
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({}),
        }),
        batch: vi.fn().mockReturnValue(fakeBatch),
      };

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          setCustomUserClaims: setCustomUserClaimsMock,
          deleteUser: deleteUserMock,
        }),
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.registrarNegocio(dtoValido);

      expect(createUserMock).toHaveBeenCalledWith({
        email: 'contacto@barberiaclasica.com',
        password: 'Password123!',
        displayName: 'Barbería Clásica',
      });
      expect(setCustomUserClaimsMock).toHaveBeenCalledWith('negocio-uid-123', {
        tipo: 'negocio',
      });
      expect(batchCommitMock).toHaveBeenCalled();
      expect(deleteUserMock).not.toHaveBeenCalled();

      expect(resultado).toEqual({
        id: 'negocio-uid-123',
        nombreNegocio: 'Barbería Clásica',
        correo: 'contacto@barberiaclasica.com',
        telefono: '4771234567',
        tipo: 'negocio',
        perfilCompleto: false,
      });
    });

    it('responde 409 ConflictException si el correo ya existe en cualquier cuenta (RN-02)', async () => {
      const emailAlreadyInUseError = new Error('Email already exists') as any;
      emailAlreadyInUseError.code = 'auth/email-already-exists';

      const createUserMock = vi.fn().mockRejectedValue(emailAlreadyInUseError);
      const deleteUserMock = vi.fn();

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          deleteUser: deleteUserMock,
        }),
        firestore: vi.fn(),
      } as unknown as FirebaseService);

      await expect(servicio.registrarNegocio(dtoValido)).rejects.toThrow(
        ConflictException,
      );
      expect(deleteUserMock).not.toHaveBeenCalled();
    });

    it('ejecuta rollback eliminando el usuario de Firebase Auth si la persistencia en Firestore falla', async () => {
      const createUserMock = vi
        .fn()
        .mockResolvedValue({ uid: 'negocio-uid-rollback' });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const deleteUserMock = vi.fn().mockResolvedValue(undefined);

      const fakeBatch = {
        set: vi.fn(),
        commit: vi
          .fn()
          .mockRejectedValue(new Error('Firestore error inesperado')),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({}),
        }),
        batch: vi.fn().mockReturnValue(fakeBatch),
      };

      const servicio = new AuthService({
        auth: () => ({
          createUser: createUserMock,
          setCustomUserClaims: setCustomUserClaimsMock,
          deleteUser: deleteUserMock,
        }),
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(servicio.registrarNegocio(dtoValido)).rejects.toThrow(
        InternalServerErrorException,
      );

      // Verificamos que se ejecutó el rollback
      expect(deleteUserMock).toHaveBeenCalledWith('negocio-uid-rollback');
    });
  });

  describe('registrarCliente', () => {
    const dtoClienteValido: RegistroClienteDto = {
      nombre: 'Juan Pérez',
      correo: 'juan.perez@example.com',
      telefono: '4771234567',
      contrasena: 'Password123!',
    };

    it('registra exitosamente un cliente con claim "cliente" y guarda en usuarios sin la contraseña (MVP-01)', async () => {
      const createUserMock = vi
        .fn()
        .mockResolvedValue({ uid: 'cliente-uid-123' });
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
      const createUserMock = vi
        .fn()
        .mockResolvedValue({ uid: 'cliente-uid-rollback' });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const deleteUserMock = vi.fn().mockResolvedValue(undefined);

      const setMock = vi
        .fn()
        .mockRejectedValue(new Error('Fallo de Firestore'));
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

      expect(deleteUserMock).toHaveBeenCalledWith('cliente-uid-rollback');
    });
  });

  describe('obtenerYo', () => {
    function crearServicioConPerfil(perfil: {
      existe: boolean;
      datos?: Record<string, unknown>;
    }) {
      const getMock = vi.fn().mockResolvedValue({
        exists: perfil.existe,
        data: () => perfil.datos,
      });
      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({ get: getMock }),
        }),
      };
      const servicio = new AuthService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);
      return { servicio, getMock };
    }

    const usuarioCliente: UsuarioAutenticado = {
      uid: 'cliente-uid',
      correo: 'ana@correo.com',
      tipo: 'cliente',
    };

    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-uid',
      correo: 'negocio@correo.com',
      tipo: 'negocio',
    };

    it('devuelve los datos del cliente autenticado', async () => {
      const { servicio, getMock } = crearServicioConPerfil({
        existe: true,
        datos: {
          tipo: 'cliente',
          nombre: 'Ana López',
          correo: 'ana@correo.com',
          activo: true,
        },
      });

      const resultado = await servicio.obtenerYo(usuarioCliente);

      expect(getMock).toHaveBeenCalled();
      expect(resultado).toEqual({
        uid: 'cliente-uid',
        nombre: 'Ana López',
        correo: 'ana@correo.com',
        tipo: 'cliente',
      });
      expect(resultado).not.toHaveProperty('negocioId');
    });

    it('devuelve el id del negocio cuando la cuenta es de negocio', async () => {
      const { servicio } = crearServicioConPerfil({
        existe: true,
        datos: {
          tipo: 'negocio',
          nombre: 'Barbería Ana',
          correo: 'negocio@correo.com',
          activo: true,
        },
      });

      const resultado = await servicio.obtenerYo(usuarioNegocio);

      expect(resultado).toEqual({
        uid: 'negocio-uid',
        nombre: 'Barbería Ana',
        correo: 'negocio@correo.com',
        tipo: 'negocio',
        negocioId: 'negocio-uid',
      });
    });

    it('responde 403 si la cuenta está desactivada (RN-08)', async () => {
      const { servicio } = crearServicioConPerfil({
        existe: true,
        datos: {
          tipo: 'cliente',
          nombre: 'Ana López',
          correo: 'ana@correo.com',
          activo: false,
        },
      });

      await expect(servicio.obtenerYo(usuarioCliente)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('responde 401 si la cuenta no tiene perfil en Firestore', async () => {
      const { servicio } = crearServicioConPerfil({ existe: false });

      await expect(servicio.obtenerYo(usuarioCliente)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('asegurarPerfilGoogle', () => {
    const usuarioGoogle: UsuarioAutenticado = {
      uid: 'google-uid',
      correo: 'ana@gmail.com',
      nombre: 'Ana Pérez',
      proveedor: 'google.com',
      correoVerificado: true,
    };

    function crearServicioGoogle(
      perfil: { existe: boolean; datos?: Record<string, unknown> } = {
        existe: false,
      },
    ) {
      const setMock = vi.fn().mockResolvedValue(undefined);
      const getMock = vi.fn().mockResolvedValue({
        exists: perfil.existe,
        data: () => perfil.datos,
      });
      const setCustomUserClaimsMock = vi.fn().mockResolvedValue(undefined);
      const servicio = new AuthService({
        auth: () => ({ setCustomUserClaims: setCustomUserClaimsMock }),
        firestore: () => ({
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({ get: getMock, set: setMock }),
          }),
        }),
      } as unknown as FirebaseService);
      return { servicio, getMock, setMock, setCustomUserClaimsMock };
    }

    it('crea el perfil de cliente y el claim desde el token de Google', async () => {
      const { servicio, setMock, setCustomUserClaimsMock } =
        crearServicioGoogle();

      const resultado = await servicio.asegurarPerfilGoogle(usuarioGoogle);

      expect(setCustomUserClaimsMock).toHaveBeenCalledWith('google-uid', {
        tipo: 'cliente',
      });
      expect(setMock).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo: 'cliente',
          nombre: 'Ana Pérez',
          correo: 'ana@gmail.com',
          telefono: '',
          activo: true,
        }),
      );
      expect(resultado).toEqual({
        uid: 'google-uid',
        nombre: 'Ana Pérez',
        correo: 'ana@gmail.com',
        tipo: 'cliente',
      });
    });

    it('no crea un perfil para un proveedor distinto de Google', async () => {
      const { servicio, setMock } = crearServicioGoogle();

      await expect(
        servicio.asegurarPerfilGoogle({
          ...usuarioGoogle,
          proveedor: 'password',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(setMock).not.toHaveBeenCalled();
    });

    it('rechaza una cuenta de negocio que ya tenga perfil', async () => {
      const { servicio, setMock } = crearServicioGoogle({
        existe: true,
        datos: { tipo: 'negocio', activo: true },
      });

      await expect(
        servicio.asegurarPerfilGoogle(usuarioGoogle),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(setMock).not.toHaveBeenCalled();
    });

    it('devuelve el perfil ya existente sin sobrescribirlo', async () => {
      const { servicio, setMock, setCustomUserClaimsMock } =
        crearServicioGoogle({
          existe: true,
          datos: {
            tipo: 'cliente',
            nombre: 'Ana Guardada',
            correo: 'ana@gmail.com',
            activo: true,
          },
        });

      const resultado = await servicio.asegurarPerfilGoogle(usuarioGoogle);

      expect(resultado.nombre).toBe('Ana Guardada');
      expect(setMock).not.toHaveBeenCalled();
      expect(setCustomUserClaimsMock).not.toHaveBeenCalled();
    });
  });
});
