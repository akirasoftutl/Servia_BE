import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  evaluarPerfilCompleto,
  NegociosService,
  normalizarPalabrasClave,
} from './negocios.service.js';

describe('NegociosService', () => {
  describe('normalizarPalabrasClave', () => {
    it('convierte a minúsculas, quita acentos y elimina duplicados', () => {
      const resultado = normalizarPalabrasClave(
        'Salón de Belleza, Estética & Barba Salón',
      );
      expect(resultado).toEqual([
        'salon',
        'de',
        'belleza',
        'estetica',
        'barba',
      ]);
    });

    it('maneja strings vacíos o nulos', () => {
      expect(normalizarPalabrasClave('')).toEqual([]);
      expect(normalizarPalabrasClave(undefined)).toEqual([]);
    });
  });

  describe('evaluarPerfilCompleto', () => {
    it('marca false y lista los campos faltantes si faltan campos de RN-10', () => {
      const datosIncompletos = {
        nombre: 'Barbería Moderna',
        telefono: '4771234567',
        // faltan descripcion, categoriaId, correoContacto, direccion
      };

      const resultado = evaluarPerfilCompleto(datosIncompletos);
      expect(resultado.perfilCompleto).toBe(false);
      expect(resultado.camposFaltantes).toEqual([
        'descripcion',
        'categoriaId',
        'correoContacto',
        'direccion',
      ]);
    });

    it('marca true y camposFaltantes vacío si todos los 6 campos están completos', () => {
      const datosCompletos = {
        nombre: 'Barbería Moderna',
        descripcion: 'Cortes y barba',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'contacto@barberia.com',
        direccion: 'Calle Sol 123',
      };

      const resultado = evaluarPerfilCompleto(datosCompletos);
      expect(resultado.perfilCompleto).toBe(true);
      expect(resultado.camposFaltantes).toEqual([]);
    });

    it('considera campos con solo espacios en blanco como vacíos', () => {
      const datosConEspacios = {
        nombre: 'Barbería Moderna',
        descripcion: '   ',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'contacto@barberia.com',
        direccion: 'Calle Sol 123',
      };

      const resultado = evaluarPerfilCompleto(datosConEspacios);
      expect(resultado.perfilCompleto).toBe(false);
      expect(resultado.camposFaltantes).toContain('descripcion');
    });
  });

  describe('Control de acceso y reglas de negocio', () => {
    it('rechaza con 403 Forbidden si el usuario es de tipo cliente (RN-07)', async () => {
      const servicio = new NegociosService({
        firestore: vi.fn(),
      } as unknown as FirebaseService);

      const usuarioCliente: UsuarioAutenticado = {
        uid: 'cliente-123',
        tipo: 'cliente',
      };

      await expect(servicio.obtenerPerfilMio(usuarioCliente)).rejects.toThrow(
        ForbiddenException,
      );

      await expect(
        servicio.actualizarPerfilMio(usuarioCliente, {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rechaza con 403 Forbidden si el usuario no tiene tipo definido o no está autenticado', async () => {
      const servicio = new NegociosService({
        firestore: vi.fn(),
      } as unknown as FirebaseService);

      await expect(servicio.obtenerPerfilMio(undefined)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        servicio.obtenerPerfilMio({ uid: 'usuario-sin-tipo' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rechaza con 400 BadRequest si se especifica una categoría que no existe', async () => {
      const fakeCategoriaDoc = {
        exists: false,
        data: () => null,
      };

      const fakeCategoriasCollection = {
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue(fakeCategoriaDoc),
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          if (nombre === 'categorias') return fakeCategoriasCollection;
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const usuarioNegocio: UsuarioAutenticado = {
        uid: 'negocio-123',
        tipo: 'negocio',
      };

      await expect(
        servicio.actualizarPerfilMio(usuarioNegocio, {
          categoriaId: 'categoria-inexistente',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('actualiza el perfil exitosamente y recalcula perfilCompleto cuando la categoría existe', async () => {
      const categoriaValidaDoc = {
        exists: true,
        data: () => ({ nombre: 'Cabello', activo: true }),
      };

      const negocioExistenteDoc = {
        exists: true,
        data: () => ({
          nombre: 'Negocio Inicial',
          telefono: '4771234567',
          activo: true,
          serviciosActivos: 0,
        }),
      };

      const updateMock = vi.fn().mockResolvedValue(undefined);

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          if (nombre === 'categorias') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(categoriaValidaDoc),
              }),
            };
          }
          if (nombre === 'negocios') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(negocioExistenteDoc),
                update: updateMock,
              }),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const usuarioNegocio: UsuarioAutenticado = {
        uid: 'negocio-123',
        tipo: 'negocio',
      };

      const respuesta = await servicio.actualizarPerfilMio(usuarioNegocio, {
        nombre: 'Barbería Real',
        descripcion: 'Corte y afeitado',
        categoriaId: 'cabello-barba',
        correoContacto: 'info@barberiareal.mx',
        direccion: 'Centro 456',
      });

      expect(updateMock).toHaveBeenCalled();
      expect(respuesta.nombre).toBe('Barbería Real');
      expect(respuesta.perfilCompleto).toBe(true);
      expect(respuesta.camposFaltantes).toEqual([]);
      expect(respuesta.palabrasClave).toContain('barberia');
      expect(respuesta.palabrasClave).toContain('real');
    });

    it('obtiene el perfil propio con perfilCompleto false y campos faltantes si está recién registrado', async () => {
      const snapshotNegocioNoExiste = {
        exists: false,
        data: () => null,
      };

      const snapshotUsuario = {
        exists: true,
        data: () => ({
          nombre: 'Nuevo Negocio',
          telefono: '4779876543',
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          if (nombre === 'negocios') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(snapshotNegocioNoExiste),
              }),
            };
          }
          if (nombre === 'usuarios') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(snapshotUsuario),
              }),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const usuarioNegocio: UsuarioAutenticado = {
        uid: 'negocio-nuevo',
        tipo: 'negocio',
      };

      const resultado = await servicio.obtenerPerfilMio(usuarioNegocio);

      expect(resultado.uidDueno).toBe('negocio-nuevo');
      expect(resultado.nombre).toBe('Nuevo Negocio');
      expect(resultado.perfilCompleto).toBe(false);
      expect(resultado.camposFaltantes).toEqual([
        'descripcion',
        'categoriaId',
        'correoContacto',
        'direccion',
      ]);
    });

    it('lista las categorías ordenadas por orden de presentación', async () => {
      const docsCategorias = [
        {
          id: 'unas-pestanas-cejas',
          data: () => ({ nombre: 'Uñas', orden: 3, activo: true }),
        },
        {
          id: 'cabello-barba',
          data: () => ({ nombre: 'Cabello', orden: 1, activo: true }),
        },
      ];

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue({
              empty: false,
              docs: docsCategorias,
            }),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarCategorias();
      expect(resultado).toHaveLength(2);
      expect(resultado[0].orden).toBe(1);
      expect(resultado[0].id).toBe('cabello-barba');
      expect(resultado[1].orden).toBe(3);
    });
  });
});
