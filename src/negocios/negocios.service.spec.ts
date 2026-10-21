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

  describe('listarMisServicios (MVP-08)', () => {
    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-123',
      tipo: 'negocio',
    };

    it('responde 200 con lista vacía si el negocio no tiene servicios', async () => {
      const fakeServiciosCol = {
        where: vi.fn(),
        get: vi.fn().mockResolvedValue({
          empty: true,
          docs: [],
        }),
      };

      const fakeDoc = {
        collection: vi.fn().mockReturnValue(fakeServiciosCol),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue(fakeDoc),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarMisServicios(usuarioNegocio);

      expect(resultado).toEqual([]);
      expect(fakeFirestore.collection).toHaveBeenCalledWith('negocios');
    });

    it('devuelve todos los servicios ordenados alfabéticamente por nombre sin filtro', async () => {
      const mockDocs = [
        {
          id: 'srv-2',
          data: () => ({
            nombre: 'Tinte y Mechas',
            descripcion: 'Colorimetría completa',
            precio: 350,
            duracionMin: 90,
            activo: false,
            tuvoReservas: true,
          }),
        },
        {
          id: 'srv-1',
          data: () => ({
            nombre: 'Corte de Cabello Clásico',
            descripcion: 'Corte con tijera o máquina',
            precio: 150,
            duracionMin: 45,
            activo: true,
            tuvoReservas: false,
          }),
        },
        {
          id: 'srv-3',
          data: () => ({
            nombre: 'Barba y Perfilado',
            descripcion: 'Arreglo de barba con toalla caliente',
            precio: 100,
            duracionMin: 30,
            activo: true,
            tuvoReservas: true,
          }),
        },
      ];

      const fakeServiciosCol = {
        where: vi.fn(),
        get: vi.fn().mockResolvedValue({
          empty: false,
          docs: mockDocs,
        }),
      };

      const fakeDoc = {
        collection: vi.fn((col: string) => {
          if (col === 'servicios') return fakeServiciosCol;
          return {};
        }),
      };

      const fakeNegociosCol = {
        doc: vi.fn((docId: string) => {
          expect(docId).toBe('negocio-123'); // RN-06: solo el negocio del token
          return fakeDoc;
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue(fakeNegociosCol),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarMisServicios(usuarioNegocio);

      expect(resultado).toHaveLength(3);
      // Orden alfabético: "Barba y Perfilado", "Corte de Cabello Clásico", "Tinte y Mechas"
      expect(resultado[0].nombre).toBe('Barba y Perfilado');
      expect(resultado[0].id).toBe('srv-3');
      expect(resultado[1].nombre).toBe('Corte de Cabello Clásico');
      expect(resultado[1].id).toBe('srv-1');
      expect(resultado[2].nombre).toBe('Tinte y Mechas');
      expect(resultado[2].id).toBe('srv-2');

      // Verifica los campos de cada servicio: solo los 6 solicitados
      expect(resultado[1]).toEqual({
        id: 'srv-1',
        nombre: 'Corte de Cabello Clásico',
        descripcion: 'Corte con tijera o máquina',
        precio: 150,
        duracionMin: 45,
        activo: true,
      });

      // No se devuelven campos extra (tuvoReservas, creadoEn, actualizadoEn)
      expect(Object.keys(resultado[1]).sort()).toEqual([
        'activo',
        'descripcion',
        'duracionMin',
        'id',
        'nombre',
        'precio',
      ]);
    });

    it('filtra solo los servicios activos con estado=activos', async () => {
      const mockDocsActivos = [
        {
          id: 'srv-1',
          data: () => ({
            nombre: 'Corte',
            precio: 150,
            duracionMin: 45,
            activo: true,
          }),
        },
      ];

      const fakeQuery = {
        get: vi.fn().mockResolvedValue({
          empty: false,
          docs: mockDocsActivos,
        }),
      };

      const fakeServiciosCol = {
        where: vi.fn((campo: string, op: string, valor: any) => {
          expect(campo).toBe('activo');
          expect(op).toBe('==');
          expect(valor).toBe(true);
          return fakeQuery;
        }),
      };

      const fakeDoc = {
        collection: vi.fn().mockReturnValue(fakeServiciosCol),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue(fakeDoc),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarMisServicios(usuarioNegocio, {
        estado: 'activos',
      });

      expect(fakeServiciosCol.where).toHaveBeenCalledWith('activo', '==', true);
      expect(resultado).toHaveLength(1);
      expect(resultado[0].id).toBe('srv-1');
      expect(resultado[0].activo).toBe(true);
    });

    it('filtra solo los servicios inactivos con estado=inactivos', async () => {
      const mockDocsInactivos = [
        {
          id: 'srv-2',
          data: () => ({
            nombre: 'Tinte',
            precio: 350,
            duracionMin: 90,
            activo: false,
          }),
        },
      ];

      const fakeQuery = {
        get: vi.fn().mockResolvedValue({
          empty: false,
          docs: mockDocsInactivos,
        }),
      };

      const fakeServiciosCol = {
        where: vi.fn((campo: string, op: string, valor: any) => {
          expect(campo).toBe('activo');
          expect(op).toBe('==');
          expect(valor).toBe(false);
          return fakeQuery;
        }),
      };

      const fakeDoc = {
        collection: vi.fn().mockReturnValue(fakeServiciosCol),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue(fakeDoc),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarMisServicios(usuarioNegocio, {
        estado: 'inactivos',
      });

      expect(fakeServiciosCol.where).toHaveBeenCalledWith('activo', '==', false);
      expect(resultado).toHaveLength(1);
      expect(resultado[0].id).toBe('srv-2');
      expect(resultado[0].activo).toBe(false);
    });

    it('rechaza con 403 Forbidden si un cliente intenta consultar servicios de un negocio (RN-07)', async () => {
      const servicio = new NegociosService({
        firestore: vi.fn(),
      } as unknown as FirebaseService);

      const usuarioCliente: UsuarioAutenticado = {
        uid: 'cliente-456',
        tipo: 'cliente',
      };

      await expect(
        servicio.listarMisServicios(usuarioCliente),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
