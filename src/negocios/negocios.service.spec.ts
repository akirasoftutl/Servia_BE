import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  evaluarPerfilCompleto,
  NegociosService,
  normalizarPalabrasClave,
  recalcularMetadatosNegocio,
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

      await expect(
        servicio.obtenerServicioMio(usuarioCliente, 'srv-1'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        servicio.actualizarServicioMio(usuarioCliente, 'srv-1', {
          nombre: 'Corte',
          descripcion: 'Desc',
          precio: 100,
          duracionMin: 30,
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        servicio.cambiarEstadoServicio(usuarioCliente, 'srv-1', {
          activo: false,
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        servicio.eliminarServicio(usuarioCliente, 'srv-1'),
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

  describe('recalcularMetadatosNegocio', () => {
    it('calcula serviciosActivos, visible true y palabrasClave cuando tiene servicios activos y perfil completo', () => {
      const res = recalcularMetadatosNegocio({
        nombreNegocio: 'Barbería Elegante',
        perfilCompleto: true,
        activo: true,
        nombresServiciosActivos: ['Corte Clásico', 'Afeitado Tradicional'],
      });

      expect(res.serviciosActivos).toBe(2);
      expect(res.visible).toBe(true);
      expect(res.palabrasClave).toContain('barberia');
      expect(res.palabrasClave).toContain('elegante');
      expect(res.palabrasClave).toContain('corte');
      expect(res.palabrasClave).toContain('afeitado');
    });

    it('establece visible en false si serviciosActivos es 0 (RN-11)', () => {
      const res = recalcularMetadatosNegocio({
        nombreNegocio: 'Barbería Elegante',
        perfilCompleto: true,
        activo: true,
        nombresServiciosActivos: [],
      });

      expect(res.serviciosActivos).toBe(0);
      expect(res.visible).toBe(false);
      expect(res.palabrasClave).toEqual(['barberia', 'elegante']);
    });

    it('establece visible en false si el negocio no está activo o su perfil está incompleto', () => {
      const resInactivo = recalcularMetadatosNegocio({
        nombreNegocio: 'Barbería',
        perfilCompleto: true,
        activo: false,
        nombresServiciosActivos: ['Corte'],
      });
      expect(resInactivo.visible).toBe(false);

      const resIncompleto = recalcularMetadatosNegocio({
        nombreNegocio: 'Barbería',
        perfilCompleto: false,
        activo: true,
        nombresServiciosActivos: ['Corte'],
      });
      expect(resIncompleto.visible).toBe(false);
    });
  });

  describe('MVP-09: Editar, desactivar o eliminar un servicio', () => {
    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-100',
      tipo: 'negocio',
    };

    describe('obtenerServicioMio (GET /negocios/mio/servicios/:id)', () => {
      it('retorna los datos del servicio cuando existe en el negocio del token', async () => {
        const fakeServicioDoc = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Corte Clásico',
            descripcion: 'Corte y lavado',
            precio: 150,
            duracionMin: 40,
            activo: true,
            tuvoReservas: false,
          }),
        };

        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              collection: vi.fn().mockReturnValue({
                doc: vi.fn().mockReturnValue({
                  get: vi.fn().mockResolvedValue(fakeServicioDoc),
                }),
              }),
            }),
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const res = await servicio.obtenerServicioMio(usuarioNegocio, 'srv-1');
        expect(res.id).toBe('srv-1');
        expect(res.nombre).toBe('Corte Clásico');
        expect(res.precio).toBe(150);
        expect(res.duracionMin).toBe(40);
        expect(res.activo).toBe(true);
      });

      it('lanza 404 NotFound si el servicio no existe o pertenece a otro negocio (RN-15)', async () => {
        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              collection: vi.fn().mockReturnValue({
                doc: vi.fn().mockReturnValue({
                  get: vi.fn().mockResolvedValue({ exists: false }),
                }),
              }),
            }),
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.obtenerServicioMio(usuarioNegocio, 'srv-inexistente'),
        ).rejects.toThrow(NotFoundException);
      });
    });

    describe('actualizarServicioMio (PUT /negocios/mio/servicios/:id)', () => {
      it('actualiza los campos del servicio y recalcula palabrasClave si está activo', async () => {
        const mockNegocioSnap = {
          exists: true,
          data: () => ({
            nombre: 'Salón Real',
            perfilCompleto: true,
            activo: true,
          }),
        };

        const mockServicioSnap = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Corte Simple',
            descripcion: 'Corte básico',
            precio: 120,
            duracionMin: 30,
            activo: true,
            tuvoReservas: false,
          }),
        };

        const mockServiciosActivosSnap = {
          docs: [
            { id: 'srv-1', data: () => ({ nombre: 'Corte Simple' }) },
            { id: 'srv-2', data: () => ({ nombre: 'Peinado' }) },
          ],
        };

        const updateMock = vi.fn();
        const fakeTransaction = {
          get: vi.fn((refOrQuery: any) => {
            if (refOrQuery === 'negocioRef') return Promise.resolve(mockNegocioSnap);
            if (refOrQuery === 'servicioRef') return Promise.resolve(mockServicioSnap);
            return Promise.resolve(mockServiciosActivosSnap);
          }),
          update: updateMock,
        };

        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              collection: vi.fn().mockReturnValue({
                doc: vi.fn().mockReturnValue('servicioRef'),
                where: vi.fn().mockReturnValue('queryActivos'),
              }),
            }),
          }),
          runTransaction: vi.fn(async (cb: any) => cb(fakeTransaction)),
        };

        // Fix mock doc refs to match transaction.get logic
        fakeFirestore.collection = vi.fn((col: string) => {
          if (col === 'negocios') {
            return {
              doc: vi.fn(() => ({
                id: 'negocio-100',
                collection: vi.fn(() => ({
                  doc: vi.fn(() => 'servicioRef'),
                  where: vi.fn(() => 'queryActivos'),
                })),
              })),
            };
          }
          return {} as any;
        });

        // Use custom transaction logic
        fakeFirestore.runTransaction = vi.fn(async (callback: any) => {
          const tx = {
            get: vi.fn((target: any) => {
              if (target === 'servicioRef') return Promise.resolve(mockServicioSnap);
              if (target === 'queryActivos') return Promise.resolve(mockServiciosActivosSnap);
              return Promise.resolve(mockNegocioSnap);
            }),
            update: updateMock,
          };
          return callback(tx);
        });

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const dto = {
          nombre: 'Corte Premium y Estilo',
          descripcion: 'Corte con lavado y masaje',
          precio: 200,
          duracionMin: 50,
        };

        const resultado = await servicio.actualizarServicioMio(
          usuarioNegocio,
          'srv-1',
          dto,
        );

        expect(resultado.nombre).toBe('Corte Premium y Estilo');
        expect(resultado.precio).toBe(200);
        expect(resultado.duracionMin).toBe(50);
        expect(updateMock).toHaveBeenCalled();
      });

      it('lanza 404 si el servicio no existe (RN-15)', async () => {
        const mockNegocioSnap = { exists: true, data: () => ({}) };
        const mockServicioSnap = { exists: false };

        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              collection: vi.fn().mockReturnValue({
                doc: vi.fn().mockReturnValue('servicioRef'),
              }),
            }),
          }),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === 'servicioRef') return Promise.resolve(mockServicioSnap);
                return Promise.resolve(mockNegocioSnap);
              }),
              update: vi.fn(),
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.actualizarServicioMio(usuarioNegocio, 'srv-no-existe', {
            nombre: 'Nombre',
            descripcion: 'Desc',
            precio: 100,
            duracionMin: 30,
          }),
        ).rejects.toThrow(NotFoundException);
      });
    });

    describe('cambiarEstadoServicio (PATCH /negocios/mio/servicios/:id/estado)', () => {
      it('desactiva un servicio, actualiza serviciosActivos y pone visible en false si no quedan activos (RN-11)', async () => {
        const mockNegocioSnap = {
          exists: true,
          data: () => ({
            nombre: 'Barbería Moderna',
            perfilCompleto: true,
            activo: true,
          }),
        };

        const mockServicioSnap = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Único Servicio',
            activo: true,
            tuvoReservas: false,
          }),
        };

        // El único servicio es srv-1
        const mockTodosServiciosSnap = {
          docs: [{ id: 'srv-1', data: () => ({ nombre: 'Único Servicio', activo: true }) }],
        };

        const updateMock = vi.fn();
        const servicioRef = { id: 'srv-1', tipo: 'servicioRef' };
        const todosServiciosQuery = { tipo: 'todosServiciosQuery' };
        const negocioRef = {
          id: 'negocio-100',
          collection: vi.fn((c: string) => {
            if (c === 'servicios') {
              return {
                doc: vi.fn(() => servicioRef),
                ...todosServiciosQuery,
              };
            }
            return {};
          }),
        };

        const fakeFirestore = {
          collection: vi.fn(() => ({
            doc: vi.fn(() => negocioRef),
          })),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === servicioRef) return Promise.resolve(mockServicioSnap);
                if (target === negocioRef) return Promise.resolve(mockNegocioSnap);
                return Promise.resolve(mockTodosServiciosSnap);
              }),
              update: updateMock,
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const res = await servicio.cambiarEstadoServicio(usuarioNegocio, 'srv-1', {
          activo: false,
        });

        expect(res.activo).toBe(false);
        expect(res.serviciosActivos).toBe(0);
        expect(res.visible).toBe(false); // RN-11: Sin servicios activos, visible es false
        expect(updateMock).toHaveBeenCalled();
      });

      it('activa un servicio y lo vuelve visible si tiene perfil completo', async () => {
        const mockNegocioSnap = {
          exists: true,
          data: () => ({
            nombre: 'Barbería Moderna',
            perfilCompleto: true,
            activo: true,
          }),
        };

        const mockServicioSnap = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Servicio Uno',
            activo: false,
            tuvoReservas: false,
          }),
        };

        const mockTodosServiciosSnap = {
          docs: [{ id: 'srv-1', data: () => ({ nombre: 'Servicio Uno', activo: false }) }],
        };

        const servicioRef = { id: 'srv-1', tipo: 'servicioRef' };
        const todosServiciosQuery = { tipo: 'todosServiciosQuery' };
        const negocioRef = {
          id: 'negocio-100',
          collection: vi.fn((c: string) => {
            if (c === 'servicios') {
              return {
                doc: vi.fn(() => servicioRef),
                ...todosServiciosQuery,
              };
            }
            return {};
          }),
        };

        const fakeFirestore = {
          collection: vi.fn(() => ({
            doc: vi.fn(() => negocioRef),
          })),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === servicioRef) return Promise.resolve(mockServicioSnap);
                if (target === negocioRef) return Promise.resolve(mockNegocioSnap);
                return Promise.resolve(mockTodosServiciosSnap);
              }),
              update: vi.fn(),
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const res = await servicio.cambiarEstadoServicio(usuarioNegocio, 'srv-1', {
          activo: true,
        });

        expect(res.activo).toBe(true);
        expect(res.serviciosActivos).toBe(1);
        expect(res.visible).toBe(true);
      });
    });

    describe('eliminarServicio (DELETE /negocios/mio/servicios/:id)', () => {
      it('elimina el servicio si tuvoReservas es false (RN-23, D6)', async () => {
        const mockNegocioSnap = {
          exists: true,
          data: () => ({
            nombre: 'Barbería',
            perfilCompleto: true,
            activo: true,
          }),
        };

        const mockServicioSnap = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Servicio Sin Reservas',
            activo: true,
            tuvoReservas: false,
          }),
        };

        const mockTodosServiciosSnap = {
          docs: [
            { id: 'srv-1', data: () => ({ nombre: 'Servicio Sin Reservas', activo: true }) },
            { id: 'srv-2', data: () => ({ nombre: 'Servicio Dos', activo: true }) },
          ],
        };

        const deleteMock = vi.fn();
        const updateMock = vi.fn();

        const servicioRef = { id: 'srv-1', tipo: 'servicioRef' };
        const todosServiciosQuery = { tipo: 'todosServiciosQuery' };
        const negocioRef = {
          id: 'negocio-100',
          collection: vi.fn((c: string) => {
            if (c === 'servicios') {
              return {
                doc: vi.fn(() => servicioRef),
                ...todosServiciosQuery,
              };
            }
            return {};
          }),
        };

        const fakeFirestore = {
          collection: vi.fn(() => ({
            doc: vi.fn(() => negocioRef),
          })),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === servicioRef) return Promise.resolve(mockServicioSnap);
                if (target === negocioRef) return Promise.resolve(mockNegocioSnap);
                return Promise.resolve(mockTodosServiciosSnap);
              }),
              delete: deleteMock,
              update: updateMock,
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const res = await servicio.eliminarServicio(usuarioNegocio, 'srv-1');
        expect(deleteMock).toHaveBeenCalledWith(servicioRef);
        expect(res.serviciosActivos).toBe(1); // srv-2 sigue activo
        expect(res.visible).toBe(true);
      });

      it('rechaza con 409 Conflict si el servicio ya tuvo reservas (RN-23, D6)', async () => {
        const mockNegocioSnap = { exists: true, data: () => ({}) };
        const mockServicioSnap = {
          exists: true,
          id: 'srv-1',
          data: () => ({
            nombre: 'Servicio Con Reservas',
            tuvoReservas: true,
          }),
        };

        const deleteMock = vi.fn();
        const servicioRef = { id: 'srv-1' };
        const negocioRef = {
          id: 'negocio-100',
          collection: vi.fn(() => ({
            doc: vi.fn(() => servicioRef),
          })),
        };

        const fakeFirestore = {
          collection: vi.fn(() => ({
            doc: vi.fn(() => negocioRef),
          })),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === servicioRef) return Promise.resolve(mockServicioSnap);
                return Promise.resolve(mockNegocioSnap);
              }),
              delete: deleteMock,
              update: vi.fn(),
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.eliminarServicio(usuarioNegocio, 'srv-1'),
        ).rejects.toThrow(ConflictException);

        expect(deleteMock).not.toHaveBeenCalled();
      });

      it('lanza 404 si el servicio no existe (RN-15)', async () => {
        const mockNegocioSnap = { exists: true, data: () => ({}) };
        const mockServicioSnap = { exists: false };

        const servicioRef = { id: 'srv-fantasma' };
        const negocioRef = {
          id: 'negocio-100',
          collection: vi.fn(() => ({
            doc: vi.fn(() => servicioRef),
          })),
        };

        const fakeFirestore = {
          collection: vi.fn(() => ({
            doc: vi.fn(() => negocioRef),
          })),
          runTransaction: vi.fn(async (callback: any) => {
            const tx = {
              get: vi.fn((target: any) => {
                if (target === servicioRef) return Promise.resolve(mockServicioSnap);
                return Promise.resolve(mockNegocioSnap);
              }),
              delete: vi.fn(),
              update: vi.fn(),
            };
            return callback(tx);
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.eliminarServicio(usuarioNegocio, 'srv-fantasma'),
        ).rejects.toThrow(NotFoundException);
      });
    });
  });
});
