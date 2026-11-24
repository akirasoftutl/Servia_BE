import { codificarGeohash } from './geohash.util.js';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UbicacionDto } from './dto/ubicacion.dto.js';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import { FieldValue } from 'firebase-admin/firestore';
import { direccion } from './direccion.fixture.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { CrearServicioDto } from './dto/crear-servicio.dto.js';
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
        direccion: { ...direccion },
      };

      const resultado = evaluarPerfilCompleto(datosCompletos);
      expect(resultado.perfilCompleto).toBe(true);
      expect(resultado.camposFaltantes).toEqual([]);
    });

    it('RN-10 exige dirección completa y conserva solo la excepción del texto legado', () => {
      const base = {
        nombre: 'Negocio',
        descripcion: 'Servicios',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'a@b.mx',
      };
      for (const datos of [
        { direccion },
        { direccion: 'Texto anterior' },
        { direccion: null, direccionTexto: 'Texto anterior' },
      ]) {
        expect(
          evaluarPerfilCompleto({ ...base, ...datos }).perfilCompleto,
        ).toBe(true);
      }
      for (const valor of [
        null,
        {},
        { ...direccion, colonia: '' },
        { ...direccion, codigoPostal: '123' },
        { ...direccion, estado: 'Texas' },
      ]) {
        expect(
          evaluarPerfilCompleto({ ...base, direccion: valor }).perfilCompleto,
        ).toBe(false);
      }
      expect(
        evaluarPerfilCompleto({
          ...base,
          direccion: {},
          direccionTexto: 'Texto anterior',
        }).perfilCompleto,
      ).toBe(false);
    });

    it('considera campos con solo espacios en blanco como vacíos', () => {
      const datosConEspacios = {
        nombre: 'Barbería Moderna',
        descripcion: '   ',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'contacto@barberia.com',
        direccion: { ...direccion },
      };

      const resultado = evaluarPerfilCompleto(datosConEspacios);
      expect(resultado.perfilCompleto).toBe(false);
      expect(resultado.camposFaltantes).toContain('descripcion');
    });
  });

  describe('recalcularMetadatosNegocio', () => {
    it('calcula serviciosActivos, visible true y palabrasClave combinadas', () => {
      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: 'Estética Glamour',
        perfilCompleto: true,
        activo: true,
        nombresServiciosActivos: ['Corte Dama', 'Tinte y Mechas'],
      });

      expect(metadatos.serviciosActivos).toBe(2);
      expect(metadatos.visible).toBe(true);
      expect(metadatos.palabrasClave).toEqual([
        'estetica',
        'glamour',
        'corte',
        'dama',
        'tinte',
        'y',
        'mechas',
      ]);
    });

    it('marca visible false si no tiene servicios activos aunque perfil esté completo', () => {
      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: 'Estética Glamour',
        perfilCompleto: true,
        activo: true,
        nombresServiciosActivos: [],
      });

      expect(metadatos.serviciosActivos).toBe(0);
      expect(metadatos.visible).toBe(false);
    });

    it('marca visible false si perfilCompleto es false aunque tenga servicios activos', () => {
      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: 'Estética Glamour',
        perfilCompleto: false,
        activo: true,
        nombresServiciosActivos: ['Corte Dama'],
      });

      expect(metadatos.serviciosActivos).toBe(1);
      expect(metadatos.visible).toBe(false);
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

      await expect(
        servicio.crearServicio(usuarioCliente, {
          nombre: 'Corte',
          descripcion: 'Corte clásico',
          precio: 100,
          duracionMin: 30,
        }),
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

      const fakeServiciosCol = {
        where: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ docs: [] }),
        }),
      };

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
                collection: vi.fn().mockReturnValue(fakeServiciosCol),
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
        direccion: { ...direccion },
      });

      expect(updateMock).toHaveBeenCalled();
      expect(updateMock.mock.calls[0][0].direccion).toEqual(direccion);
      expect(respuesta.direccion).toEqual(direccion);
      expect(respuesta.direccionTexto).toContain(
        'Col. Centro, 37000, León, Guanajuato',
      );
      expect(respuesta.nombre).toBe('Barbería Real');
      expect(respuesta.perfilCompleto).toBe(true);
      expect(respuesta.camposFaltantes).toEqual([]);
      expect(respuesta.palabrasClave).toContain('barberia');
      expect(respuesta.palabrasClave).toContain('real');
    });

    it('borra el texto legado y recalcula direccionTexto al guardar la dirección estructurada', async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const documento = {
        get: vi.fn().mockResolvedValue({
          exists: true,
          data: () => ({
            direccion: null,
            direccionTexto: 'Dirección anterior que debe desaparecer',
            activo: true,
          }),
        }),
        update,
        collection: () => ({
          where: () => ({ get: async () => ({ docs: [] }) }),
        }),
      };
      const servicio = new NegociosService({
        firestore: () => ({ collection: () => ({ doc: () => documento }) }),
      } as unknown as FirebaseService);

      const respuesta = await servicio.actualizarPerfilMio(
        { uid: 'negocio-123', tipo: 'negocio' },
        { direccion: { ...direccion } },
      );

      expect(update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          direccion,
          direccionTexto: FieldValue.delete(),
        }),
      );
      expect(respuesta.direccion).toEqual(direccion);
      expect(respuesta.direccionTexto).toBe(
        'Blvd. Adolfo López Mateos 123 Int. 4, Col. Centro, 37000, León, Guanajuato',
      );
    });

    it('actualizar perfil preserva las palabras clave de los servicios activos ya registrados', async () => {
      const negocioExistenteDoc = {
        exists: true,
        data: () => ({
          nombre: 'Salón Glamour',
          descripcion: 'Salón de belleza',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@glamour.mx',
          direccion: { ...direccion },
          activo: true,
          serviciosActivos: 1,
        }),
      };

      const fakeServiciosActivos = [
        { data: () => ({ nombre: 'Balayage Premium', activo: true }) },
      ];

      const fakeServiciosCol = {
        where: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ docs: fakeServiciosActivos }),
        }),
      };

      const updateMock = vi.fn().mockResolvedValue(undefined);

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          if (nombre === 'negocios') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(negocioExistenteDoc),
                update: updateMock,
                collection: vi.fn().mockReturnValue(fakeServiciosCol),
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
        nombre: 'Salón Glamour y Estilo',
      });

      expect(respuesta.palabrasClave).toContain('glamour');
      expect(respuesta.palabrasClave).toContain('estilo');
      expect(respuesta.palabrasClave).toContain('balayage');
      expect(respuesta.palabrasClave).toContain('premium');
    });

    it('lanza ForbiddenException si el negocio está desactivado (activo: false) (RN-08)', async () => {
      const negocioDesactivadoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Negocio Desactivado',
          activo: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          if (nombre === 'negocios') {
            return {
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(negocioDesactivadoDoc),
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

      await expect(
        servicio.actualizarPerfilMio(usuarioNegocio, {
          nombre: 'Intento de Modificación',
        }),
      ).rejects.toThrow(ForbiddenException);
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
  });

  describe('listarCategorias', () => {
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
      it('rechaza con 403 sin leer el servicio ni escribir si el negocio está desactivado (RN-08)', async () => {
        const servicioRef = { id: 'srv-1' };
        const serviciosRef = {
          doc: vi.fn(() => servicioRef),
          where: vi.fn(() => 'queryActivos'),
        };
        const negocioRef = {
          collection: vi.fn(() => serviciosRef),
        };
        const fakeTransaction = {
          get: vi.fn((target: any) => {
            if (target === negocioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({ activo: false, nombre: 'Barbería' }),
              });
            }
            if (target === servicioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({
                  nombre: 'Corte',
                  activo: false,
                  tuvoReservas: false,
                }),
              });
            }
            return Promise.resolve({ docs: [] });
          }),
          set: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        };
        const fakeFirestore = {
          collection: vi.fn(() => ({ doc: vi.fn(() => negocioRef) })),
          runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
            cb(fakeTransaction),
          ),
        };
        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        try {
          await servicio.actualizarServicioMio(usuarioNegocio, 'srv-1', {
            nombre: 'Corte Premium',
            descripcion: 'Corte con lavado',
            precio: 200,
            duracionMin: 40,
          });
          expect.unreachable('Debería haber lanzado ForbiddenException');
        } catch (error) {
          expect(error).toBeInstanceOf(ForbiddenException);
          const respuesta = (error as ForbiddenException).getResponse() as any;
          expect(respuesta.statusCode).toBe(403);
          expect(respuesta.message).toBe(
            'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
          );
        }

        expect(fakeTransaction.get).toHaveBeenCalledTimes(1);
        expect(fakeTransaction.get).toHaveBeenCalledWith(negocioRef);
        expect(fakeTransaction.set).not.toHaveBeenCalled();
        expect(fakeTransaction.update).not.toHaveBeenCalled();
        expect(fakeTransaction.delete).not.toHaveBeenCalled();
      });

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
            if (refOrQuery === 'negocioRef')
              return Promise.resolve(mockNegocioSnap);
            if (refOrQuery === 'servicioRef')
              return Promise.resolve(mockServicioSnap);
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
              if (target === 'servicioRef')
                return Promise.resolve(mockServicioSnap);
              if (target === 'queryActivos')
                return Promise.resolve(mockServiciosActivosSnap);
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
                if (target === 'servicioRef')
                  return Promise.resolve(mockServicioSnap);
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
      it('rechaza con 403 sin leer el servicio ni escribir si el negocio está desactivado (RN-08)', async () => {
        const servicioRef = { id: 'srv-1' };
        const serviciosRef = {
          doc: vi.fn(() => servicioRef),
          where: vi.fn(() => 'queryActivos'),
        };
        const negocioRef = {
          collection: vi.fn(() => serviciosRef),
        };
        const fakeTransaction = {
          get: vi.fn((target: any) => {
            if (target === negocioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({ activo: false, nombre: 'Barbería' }),
              });
            }
            if (target === servicioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({
                  nombre: 'Corte',
                  activo: false,
                  tuvoReservas: false,
                }),
              });
            }
            return Promise.resolve({ docs: [] });
          }),
          set: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        };
        const fakeFirestore = {
          collection: vi.fn(() => ({ doc: vi.fn(() => negocioRef) })),
          runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
            cb(fakeTransaction),
          ),
        };
        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        try {
          await servicio.cambiarEstadoServicio(usuarioNegocio, 'srv-1', {
            activo: true,
          });
          expect.unreachable('Debería haber lanzado ForbiddenException');
        } catch (error) {
          expect(error).toBeInstanceOf(ForbiddenException);
          const respuesta = (error as ForbiddenException).getResponse() as any;
          expect(respuesta.statusCode).toBe(403);
          expect(respuesta.message).toBe(
            'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
          );
        }

        expect(fakeTransaction.get).toHaveBeenCalledTimes(1);
        expect(fakeTransaction.get).toHaveBeenCalledWith(negocioRef);
        expect(fakeTransaction.set).not.toHaveBeenCalled();
        expect(fakeTransaction.update).not.toHaveBeenCalled();
        expect(fakeTransaction.delete).not.toHaveBeenCalled();
      });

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
          docs: [
            {
              id: 'srv-1',
              data: () => ({ nombre: 'Único Servicio', activo: true }),
            },
          ],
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
                if (target === servicioRef)
                  return Promise.resolve(mockServicioSnap);
                if (target === negocioRef)
                  return Promise.resolve(mockNegocioSnap);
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

        const res = await servicio.cambiarEstadoServicio(
          usuarioNegocio,
          'srv-1',
          {
            activo: false,
          },
        );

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
          docs: [
            {
              id: 'srv-1',
              data: () => ({ nombre: 'Servicio Uno', activo: false }),
            },
          ],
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
                if (target === servicioRef)
                  return Promise.resolve(mockServicioSnap);
                if (target === negocioRef)
                  return Promise.resolve(mockNegocioSnap);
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

        const res = await servicio.cambiarEstadoServicio(
          usuarioNegocio,
          'srv-1',
          {
            activo: true,
          },
        );

        expect(res.activo).toBe(true);
        expect(res.serviciosActivos).toBe(1);
        expect(res.visible).toBe(true);
      });
    });

    describe('eliminarServicio (DELETE /negocios/mio/servicios/:id)', () => {
      it('rechaza con 403 sin leer el servicio ni escribir si el negocio está desactivado (RN-08)', async () => {
        const servicioRef = { id: 'srv-1' };
        const serviciosRef = {
          doc: vi.fn(() => servicioRef),
          where: vi.fn(() => 'queryActivos'),
        };
        const negocioRef = {
          collection: vi.fn(() => serviciosRef),
        };
        const fakeTransaction = {
          get: vi.fn((target: any) => {
            if (target === negocioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({ activo: false, nombre: 'Barbería' }),
              });
            }
            if (target === servicioRef) {
              return Promise.resolve({
                exists: true,
                data: () => ({
                  nombre: 'Corte',
                  activo: false,
                  tuvoReservas: false,
                }),
              });
            }
            return Promise.resolve({ docs: [] });
          }),
          set: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        };
        const fakeFirestore = {
          collection: vi.fn(() => ({ doc: vi.fn(() => negocioRef) })),
          runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
            cb(fakeTransaction),
          ),
        };
        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        try {
          await servicio.eliminarServicio(usuarioNegocio, 'srv-1');
          expect.unreachable('Debería haber lanzado ForbiddenException');
        } catch (error) {
          expect(error).toBeInstanceOf(ForbiddenException);
          const respuesta = (error as ForbiddenException).getResponse() as any;
          expect(respuesta.statusCode).toBe(403);
          expect(respuesta.message).toBe(
            'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
          );
        }

        expect(fakeTransaction.get).toHaveBeenCalledTimes(1);
        expect(fakeTransaction.get).toHaveBeenCalledWith(negocioRef);
        expect(fakeTransaction.set).not.toHaveBeenCalled();
        expect(fakeTransaction.update).not.toHaveBeenCalled();
        expect(fakeTransaction.delete).not.toHaveBeenCalled();
      });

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
            {
              id: 'srv-1',
              data: () => ({ nombre: 'Servicio Sin Reservas', activo: true }),
            },
            {
              id: 'srv-2',
              data: () => ({ nombre: 'Servicio Dos', activo: true }),
            },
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
                if (target === servicioRef)
                  return Promise.resolve(mockServicioSnap);
                if (target === negocioRef)
                  return Promise.resolve(mockNegocioSnap);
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
                if (target === servicioRef)
                  return Promise.resolve(mockServicioSnap);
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
                if (target === servicioRef)
                  return Promise.resolve(mockServicioSnap);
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

  describe('crearServicio (MVP-07)', () => {
    const dtoServicio: CrearServicioDto = {
      nombre: 'Corte Clásico',
      descripcion: 'Corte tradicional de caballero con máquina y tijera',
      precio: 150,
      duracionMin: 30,
    };

    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-789',
      tipo: 'negocio',
    };

    it('responde 409 Conflict si el perfil del negocio está incompleto (RN-05, RN-10)', async () => {
      const negocioIncompletoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería Don Juan',
          telefono: '4771234567',
          perfilCompleto: false,
          // faltan descripcion, categoriaId, correoContacto, direccion
        }),
      };

      const fakeTransaction = {
        get: vi.fn().mockResolvedValue(negocioIncompletoDoc),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              doc: vi.fn(),
            }),
          }),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      try {
        await servicio.crearServicio(usuarioNegocio, dtoServicio);
        expect.unreachable('Debería haber lanzado ConflictException');
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        const respuesta = (error as ConflictException).getResponse() as any;
        expect(respuesta.statusCode).toBe(409);
        expect(respuesta.camposFaltantes).toContain('descripcion');
        expect(respuesta.camposFaltantes).toContain('categoriaId');
        expect(respuesta.camposFaltantes).toContain('correoContacto');
        expect(respuesta.camposFaltantes).toContain('direccion');
      }

      expect(fakeTransaction.set).not.toHaveBeenCalled();
      expect(fakeTransaction.update).not.toHaveBeenCalled();
    });

    it('responde 403 Forbidden si el negocio está desactivado', async () => {
      const negocioDesactivadoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería Don Juan',
          descripcion: 'Cortes y barba',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@donjuan.mx',
          direccion: { ...direccion },
          activo: false,
          perfilCompleto: true,
          serviciosActivos: 2,
        }),
      };

      const fakeTransaction = {
        get: vi.fn((target: any) => {
          if (target.tipo === 'query') {
            return Promise.resolve({ docs: [] });
          }
          return Promise.resolve(negocioDesactivadoDoc);
        }),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({ id: 'srv_bloqueado_1' }),
              where: vi.fn().mockReturnValue({ tipo: 'query' }),
            }),
          }),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      try {
        await servicio.crearServicio(usuarioNegocio, dtoServicio);
        expect.unreachable('Debería haber lanzado ForbiddenException');
      } catch (error) {
        expect(error).toBeInstanceOf(ForbiddenException);
        const respuesta = (error as ForbiddenException).getResponse() as any;
        expect(respuesta.statusCode).toBe(403);
        expect(respuesta.message).toContain('desactivado');
      }

      expect(fakeTransaction.set).not.toHaveBeenCalled();
      expect(fakeTransaction.update).not.toHaveBeenCalled();
    });

    it('permite registrar el servicio cuando el negocio está activo', async () => {
      const negocioActivoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería Don Juan',
          descripcion: 'Cortes y barba',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@donjuan.mx',
          direccion: { ...direccion },
          activo: true,
          perfilCompleto: true,
          serviciosActivos: 0,
        }),
      };

      const fakeTransaction = {
        get: vi.fn((target: any) => {
          if (target.tipo === 'query') {
            return Promise.resolve({ docs: [] });
          }
          return Promise.resolve(negocioActivoDoc);
        }),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({ id: 'srv_activo_1' }),
              where: vi.fn().mockReturnValue({ tipo: 'query' }),
            }),
          }),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.crearServicio(
        usuarioNegocio,
        dtoServicio,
      );

      expect(resultado.id).toBe('srv_activo_1');
      expect(fakeTransaction.set).toHaveBeenCalled();
      expect(fakeTransaction.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ visible: true }),
      );
    });

    it('guarda el servicio dentro del negocio que lo crea (RN-12, RN-17)', async () => {
      const negocioCompletoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería Don Juan',
          descripcion: 'Cortes y barba',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@donjuan.mx',
          direccion: { ...direccion },
          activo: true,
          perfilCompleto: true,
          serviciosActivos: 0,
        }),
      };

      const nuevoServicioDocRef = { id: 'srv_dentro_del_negocio' };

      const collectionSpy = vi.fn();
      const docSpy = vi.fn();
      const subcollectionSpy = vi.fn();

      const fakeNegocioDocRef = {
        collection: vi.fn((nombre: string) => {
          subcollectionSpy(nombre);
          return {
            doc: vi.fn(() => nuevoServicioDocRef),
            where: vi.fn().mockReturnValue({ tipo: 'query' }),
          };
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((nombre: string) => {
          collectionSpy(nombre);
          return {
            doc: vi.fn((id: string) => {
              docSpy(id);
              return fakeNegocioDocRef;
            }),
          };
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb({
            get: vi.fn((target: any) => {
              if (target.tipo === 'query') {
                return Promise.resolve({ docs: [] });
              }
              return Promise.resolve(negocioCompletoDoc);
            }),
            set: vi.fn(),
            update: vi.fn(),
          }),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await servicio.crearServicio(usuarioNegocio, dtoServicio);

      // El servicio se crea en negocios/{uid}/servicios/{id}
      expect(collectionSpy).toHaveBeenCalledWith('negocios');
      expect(docSpy).toHaveBeenCalledWith('negocio-789');
      expect(subcollectionSpy).toHaveBeenCalledWith('servicios');
    });

    it('crea exitosamente el servicio con activo true y tuvoReservas false, actualiza serviciosActivos (+1), visible true y palabrasClave (RN-17, RN-18, RN-19, RN-20)', async () => {
      const negocioCompletoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería Don Juan',
          descripcion: 'Cortes y barba',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@donjuan.mx',
          direccion: { ...direccion },
          activo: true,
          perfilCompleto: true,
          serviciosActivos: 0,
        }),
      };

      const serviciosExistentesSnap = {
        docs: [],
      };

      const nuevoServicioDocRef = {
        id: 'srv_nuevo_123',
      };

      const fakeTransaction = {
        get: vi.fn((target: any) => {
          if (target.tipo === 'query') {
            return Promise.resolve(serviciosExistentesSnap);
          }
          return Promise.resolve(negocioCompletoDoc);
        }),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeServiciosCol = {
        doc: vi.fn().mockReturnValue(nuevoServicioDocRef),
        where: vi.fn().mockReturnValue({ tipo: 'query' }),
      };

      const fakeNegocioDocRef = {
        collection: vi.fn().mockReturnValue(fakeServiciosCol),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue(fakeNegocioDocRef),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.crearServicio(
        usuarioNegocio,
        dtoServicio,
      );

      expect(resultado.id).toBe('srv_nuevo_123');
      expect(resultado.nombre).toBe('Corte Clásico');
      expect(resultado.descripcion).toBe(
        'Corte tradicional de caballero con máquina y tijera',
      );
      expect(resultado.precio).toBe(150);
      expect(resultado.duracionMin).toBe(30);
      expect(resultado.activo).toBe(true);
      expect(resultado.tuvoReservas).toBe(false);

      // Verificar persistencia del servicio
      expect(fakeTransaction.set).toHaveBeenCalledWith(
        nuevoServicioDocRef,
        expect.objectContaining({
          nombre: 'Corte Clásico',
          precio: 150,
          duracionMin: 30,
          activo: true,
          tuvoReservas: false,
        }),
      );

      // Verificar actualización transaccional del negocio (serviciosActivos: 1, visible: true, palabrasClave)
      expect(fakeTransaction.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          serviciosActivos: 1,
          visible: true,
          palabrasClave: expect.arrayContaining([
            'barberia',
            'don',
            'juan',
            'corte',
            'clasico',
          ]),
        }),
      );
    });

    it('acepta un precio de 0 (RN-19)', async () => {
      const negocioCompletoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Consultoría Estética',
          descripcion: 'Asesoría de imagen',
          categoriaId: 'estetica-facial-corporal',
          telefono: '4771234567',
          correoContacto: 'contacto@estetica.mx',
          direccion: { ...direccion },
          activo: true,
          perfilCompleto: true,
          serviciosActivos: 0,
        }),
      };

      const fakeTransaction = {
        get: vi.fn((target: any) => {
          if (target.tipo === 'query') {
            return Promise.resolve({ docs: [] });
          }
          return Promise.resolve(negocioCompletoDoc);
        }),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({ id: 'srv_gratis_1' }),
              where: vi.fn().mockReturnValue({ tipo: 'query' }),
            }),
          }),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.crearServicio(usuarioNegocio, {
        nombre: 'Diagnóstico Gratuito',
        descripcion: 'Evaluación previa sin costo',
        precio: 0,
        duracionMin: 15,
      });

      expect(resultado.precio).toBe(0);
      expect(fakeTransaction.set).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ precio: 0 }),
      );
    });

    it('permite registrar múltiples servicios acumulando las palabras clave (RN-12, RN-17)', async () => {
      const negocioCompletoDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería VIP',
          descripcion: 'Salón de caballeros',
          categoriaId: 'cabello-barba',
          telefono: '4771234567',
          correoContacto: 'contacto@vip.mx',
          direccion: { ...direccion },
          activo: true,
          perfilCompleto: true,
          serviciosActivos: 1,
        }),
      };

      const servicioExistenteDoc = {
        data: () => ({ nombre: 'Corte Caballero', activo: true }),
      };

      const fakeTransaction = {
        get: vi.fn((target: any) => {
          if (target.tipo === 'query') {
            return Promise.resolve({ docs: [servicioExistenteDoc] });
          }
          return Promise.resolve(negocioCompletoDoc);
        }),
        set: vi.fn(),
        update: vi.fn(),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({ id: 'srv_2' }),
              where: vi.fn().mockReturnValue({ tipo: 'query' }),
            }),
          }),
        }),
        runTransaction: vi.fn((cb: (t: any) => Promise<any>) =>
          cb(fakeTransaction),
        ),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.crearServicio(usuarioNegocio, {
        nombre: 'Afeitado y Barba',
        descripcion: 'Afeitado clásico con toalla caliente',
        precio: 120,
        duracionMin: 25,
      });

      expect(resultado.nombre).toBe('Afeitado y Barba');
      expect(fakeTransaction.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          serviciosActivos: 2,
          visible: true,
          palabrasClave: expect.arrayContaining([
            'barberia',
            'vip',
            'corte',
            'caballero',
            'afeitado',
            'y',
            'barba',
          ]),
        }),
      );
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
        // Aditivo (HU-N27): un servicio sin el campo se lee como [].
        imagenes: [],
        // Aditivo (HU-N28, HU-N34): un servicio sin los campos se lee como null.
        categoriaServicio: null,
        categoriaPersonalizada: null,
      });

      // No se devuelven campos extra (tuvoReservas, creadoEn, actualizadoEn)
      expect(Object.keys(resultado[1]).sort()).toEqual([
        'activo',
        'categoriaPersonalizada',
        'categoriaServicio',
        'descripcion',
        'duracionMin',
        'id',
        'imagenes',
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

      expect(fakeServiciosCol.where).toHaveBeenCalledWith(
        'activo',
        '==',
        false,
      );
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

      await expect(servicio.listarMisServicios(usuarioCliente)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });
  describe('obtenerNegocioPublico (MVP-15, Issue #44)', () => {
    it('devuelve el perfil público con horario completo y aceptaReservas: true cuando el negocio es visible y tiene horario', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-visible-1',
        data: () => ({
          nombre: 'Barbería El Bigote',
          descripcion: 'Cortes clásicos y afeitado tradicional',
          categoriaId: 'cabello-barba',
          direccion: { ...direccion },
          telefono: '4771234567',
          correoContacto: 'contacto@elbigote.mx',
          visible: true,
          activo: true,
          tieneHorario: true,
          aceptaReservas: true,
        }),
      };

      const mockHorarioDoc = {
        exists: true,
        data: () => ({
          lunes: { abre: '09:00', cierra: '18:00' },
          martes: { abre: '09:00', cierra: '18:00' },
          miercoles: { abre: '09:00', cierra: '18:00' },
          jueves: { abre: '09:00', cierra: '18:00' },
          viernes: { abre: '09:00', cierra: '18:00' },
          sabado: { abre: '10:00', cierra: '14:00' },
          domingo: null,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'horario') {
                    return {
                      doc: vi.fn(() => ({
                        get: vi.fn().mockResolvedValue(mockHorarioDoc),
                      })),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado =
        await servicio.obtenerNegocioPublico('negocio-visible-1');

      expect(resultado.id).toBe('negocio-visible-1');
      expect(resultado.nombre).toBe('Barbería El Bigote');
      expect(resultado.descripcion).toBe(
        'Cortes clásicos y afeitado tradicional',
      );
      expect(resultado.categoriaId).toBe('cabello-barba');
      expect(resultado.categoria).toBe('cabello-barba');
      expect(resultado.direccion).toEqual(direccion);
      expect(resultado.telefono).toBe('4771234567');
      expect(resultado.correoContacto).toBe('contacto@elbigote.mx');
      expect(resultado.aceptaReservas).toBe(true);
      expect(resultado.horario.lunes).toEqual({
        abre: '09:00',
        cierra: '18:00',
      });
      expect(resultado.horario.sabado).toEqual({
        abre: '10:00',
        cierra: '14:00',
      });
      expect(resultado.horario.domingo).toBeNull();
    });

    it('devuelve null en el día de descanso y respeta los días configurados', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-descanso',
        data: () => ({
          nombre: 'Estética Luz',
          categoriaId: 'estetica-facial-corporal',
          telefono: '4779876543',
          visible: true,
          tieneHorario: true,
          aceptaReservas: true,
        }),
      };

      const mockHorarioDoc = {
        exists: true,
        data: () => ({
          lunes: null,
          martes: { abre: '10:00', cierra: '19:00' },
          miercoles: { abre: '10:00', cierra: '19:00' },
          jueves: { abre: '10:00', cierra: '19:00' },
          viernes: { abre: '10:00', cierra: '19:00' },
          sabado: null,
          domingo: null,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(mockHorarioDoc),
              }),
            }),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado =
        await servicio.obtenerNegocioPublico('negocio-descanso');
      expect(resultado.horario.lunes).toBeNull();
      expect(resultado.horario.martes).toEqual({
        abre: '10:00',
        cierra: '19:00',
      });
      expect(resultado.horario.sabado).toBeNull();
      expect(resultado.horario.domingo).toBeNull();
    });

    it('devuelve aceptaReservas: false si el negocio tiene pausadas las reservas (aceptaReservas: false)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-pausado',
        data: () => ({
          nombre: 'Spa Relax',
          categoriaId: 'estetica-facial-corporal',
          telefono: '4775551234',
          visible: true,
          tieneHorario: true,
          aceptaReservas: false,
        }),
      };

      const mockHorarioDoc = {
        exists: true,
        data: () => ({
          lunes: { abre: '09:00', cierra: '18:00' },
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(mockHorarioDoc),
              }),
            }),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.obtenerNegocioPublico('negocio-pausado');
      expect(resultado.aceptaReservas).toBe(false);
    });

    it('devuelve todos los días en null y aceptaReservas: false si aún no tiene horario configurado', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-sin-horario',
        data: () => ({
          nombre: 'Gimnasio Fit',
          categoriaId: 'fitness',
          telefono: '4771112233',
          visible: true,
          tieneHorario: false,
          aceptaReservas: true,
        }),
      };

      const mockHorarioDoc = {
        exists: false,
        data: () => null,
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
            collection: vi.fn().mockReturnValue({
              doc: vi.fn().mockReturnValue({
                get: vi.fn().mockResolvedValue(mockHorarioDoc),
              }),
            }),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.obtenerNegocioPublico(
        'negocio-sin-horario',
      );
      expect(resultado.aceptaReservas).toBe(false);
      expect(resultado.horario.lunes).toBeNull();
      expect(resultado.horario.martes).toBeNull();
      expect(resultado.horario.miercoles).toBeNull();
      expect(resultado.horario.jueves).toBeNull();
      expect(resultado.horario.viernes).toBeNull();
      expect(resultado.horario.sabado).toBeNull();
      expect(resultado.horario.domingo).toBeNull();
    });

    it('lanza 404 NotFound si el negocio no existe en Firestore', async () => {
      const mockNegocioDoc = {
        exists: false,
        data: () => null,
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerNegocioPublico('negocio-inexistente'),
      ).rejects.toThrow(NotFoundException);
    });

    it('rechaza el perfil desactivado aunque sea visible (RN-08, RN-14)', async () => {
      const documento = {
        exists: true,
        id: 'desactivado',
        data: () => ({ visible: true, activo: false }),
      };
      const get = vi.fn().mockResolvedValue(documento);
      const servicio = new NegociosService({
        firestore: () => ({
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              get,
              collection: vi.fn().mockReturnValue({
                doc: vi.fn().mockReturnValue({
                  get: vi.fn().mockResolvedValue({ exists: false }),
                }),
              }),
            }),
          }),
        }),
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerNegocioPublico('desactivado'),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Negocio no encontrado o no está disponible.',
      });
    });

    it('lanza 404 NotFound si el negocio existe pero visible es false (RN-11)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-no-visible',
        data: () => ({
          nombre: 'Negocio Oculto',
          visible: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerNegocioPublico('negocio-no-visible'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('listarServiciosPublicos (MVP-16, Issue #45)', () => {
    it('devuelve solo los servicios activos ordenados alfabéticamente por nombre', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-1',
        data: () => ({
          nombre: 'Barbería VIP',
          visible: true,
        }),
      };

      const mockServiciosDocs = [
        {
          id: 'srv-2',
          data: () => ({
            nombre: 'Corte Clásico',
            precio: 150,
            duracionMin: 30,
            activo: true,
          }),
        },
        {
          id: 'srv-1',
          data: () => ({
            nombre: 'Afeitado Tradicional',
            precio: 100,
            duracionMin: 20,
            activo: true,
          }),
        },
        {
          id: 'srv-3',
          data: () => ({
            nombre: 'Tinte de Barba',
            precio: 200,
            duracionMin: 45,
            activo: true,
          }),
        },
      ];

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'servicios') {
                    return {
                      where: vi.fn((campo: string, op: string, valor: any) => {
                        if (
                          campo === 'activo' &&
                          op === '==' &&
                          valor === true
                        ) {
                          return {
                            get: vi.fn().mockResolvedValue({
                              docs: mockServiciosDocs,
                            }),
                          };
                        }
                        return { get: vi.fn().mockResolvedValue({ docs: [] }) };
                      }),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarServiciosPublicos('negocio-1');

      expect(resultado).toHaveLength(3);
      expect(resultado[0].nombre).toBe('Afeitado Tradicional');
      expect(resultado[0].precio).toBe(100);
      expect(resultado[0].duracionMin).toBe(20);
      expect(resultado[1].nombre).toBe('Corte Clásico');
      expect(resultado[2].nombre).toBe('Tinte de Barba');
      expect((resultado[0] as any).descripcion).toBeUndefined();
    });

    it('devuelve array vacío si el negocio es visible pero no tiene servicios activos', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-sin-servicios',
        data: () => ({
          nombre: 'Spa Nuevo',
          visible: true,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'servicios') {
                    return {
                      where: vi.fn().mockReturnValue({
                        get: vi.fn().mockResolvedValue({ docs: [] }),
                      }),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.listarServiciosPublicos(
        'negocio-sin-servicios',
      );
      expect(resultado).toEqual([]);
    });

    it('lanza 404 NotFoundException si el negocio no existe', async () => {
      const mockNegocioDoc = {
        exists: false,
        data: () => null,
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.listarServiciosPublicos('negocio-inexistente'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio existe pero visible es false (RN-11)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-oculto',
        data: () => ({
          nombre: 'Negocio Oculto',
          visible: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.listarServiciosPublicos('negocio-oculto'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio está desactivado aunque visible sea true (RN-08)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-inactivo',
        data: () => ({
          nombre: 'Negocio Inactivo',
          visible: true,
          activo: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.listarServiciosPublicos('negocio-inactivo'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('obtenerDetalleServicioPublico (MVP-16, Issue #45)', () => {
    it('devuelve el detalle del servicio con descripción si el negocio es visible y el servicio está activo', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-1',
        data: () => ({
          nombre: 'Barbería VIP',
          visible: true,
        }),
      };

      const mockServicioDoc = {
        exists: true,
        id: 'srv-corte-1',
        data: () => ({
          nombre: 'Corte Clásico',
          descripcion: 'Corte de tijera con lavado y peinado con cera',
          precio: 180,
          duracionMin: 35,
          activo: true,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'servicios') {
                    return {
                      doc: vi.fn(() => ({
                        get: vi.fn().mockResolvedValue(mockServicioDoc),
                      })),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.obtenerDetalleServicioPublico(
        'negocio-1',
        'srv-corte-1',
      );

      expect(resultado.id).toBe('srv-corte-1');
      expect(resultado.nombre).toBe('Corte Clásico');
      expect(resultado.descripcion).toBe(
        'Corte de tijera con lavado y peinado con cera',
      );
      expect(resultado.precio).toBe(180);
      expect(resultado.duracionMin).toBe(35);
    });

    it('lanza 404 NotFoundException si el negocio no existe', async () => {
      const mockNegocioDoc = {
        exists: false,
        data: () => null,
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerDetalleServicioPublico('negocio-inexistente', 'srv-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio existe pero visible es false (RN-11)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-no-visible',
        data: () => ({
          nombre: 'Negocio No Visible',
          visible: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerDetalleServicioPublico('negocio-no-visible', 'srv-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio está desactivado aunque visible sea true (RN-08)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-inactivo',
        data: () => ({
          nombre: 'Negocio Inactivo',
          visible: true,
          activo: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({
            get: vi.fn().mockResolvedValue(mockNegocioDoc),
          }),
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerDetalleServicioPublico('negocio-inactivo', 'srv-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio es visible pero el servicio no existe', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-1',
        data: () => ({
          nombre: 'Barbería VIP',
          visible: true,
        }),
      };

      const mockServicioDoc = {
        exists: false,
        data: () => null,
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'servicios') {
                    return {
                      doc: vi.fn(() => ({
                        get: vi.fn().mockResolvedValue(mockServicioDoc),
                      })),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerDetalleServicioPublico('negocio-1', 'srv-inexistente'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza 404 NotFoundException si el negocio es visible pero el servicio está inactivo (activo: false) (RN-16, RN-21)', async () => {
      const mockNegocioDoc = {
        exists: true,
        id: 'negocio-1',
        data: () => ({
          nombre: 'Barbería VIP',
          visible: true,
        }),
      };

      const mockServicioDoc = {
        exists: true,
        id: 'srv-inactivo',
        data: () => ({
          nombre: 'Servicio Inactivo Antiguo',
          descripcion: 'Ya no se ofrece',
          precio: 100,
          duracionMin: 20,
          activo: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                collection: vi.fn((subCol: string) => {
                  if (subCol === 'servicios') {
                    return {
                      doc: vi.fn(() => ({
                        get: vi.fn().mockResolvedValue(mockServicioDoc),
                      })),
                    };
                  }
                  return {};
                }),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.obtenerDetalleServicioPublico('negocio-1', 'srv-inactivo'),
      ).rejects.toThrow(NotFoundException);
    });
  });
  describe('actualizarRecepcionReservas (MVP-12, Issue #37)', () => {
    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-123',
      tipo: 'negocio',
    };

    const usuarioCliente: UsuarioAutenticado = {
      uid: 'cliente-456',
      tipo: 'cliente',
    };

    it('pausa la recepción de reservas (aceptaReservas: false) sin alterar visible ni serviciosActivos', async () => {
      const mockNegocioDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería El Bigote',
          activo: true,
          visible: true,
          serviciosActivos: 3,
          aceptaReservas: true,
        }),
      };

      const updateMock = vi.fn().mockResolvedValue(undefined);

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                update: updateMock,
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.actualizarRecepcionReservas(
        usuarioNegocio,
        {
          aceptaReservas: false,
        },
      );

      expect(resultado).toEqual({ aceptaReservas: false });
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          aceptaReservas: false,
          actualizadoEn: expect.anything(),
        }),
      );
      // Verifica que no se enviaron otros campos como visible o serviciosActivos
      const camposActualizados = Object.keys(updateMock.mock.calls[0][0]);
      expect(camposActualizados).toEqual(['aceptaReservas', 'actualizadoEn']);
    });

    it('reanuda la recepción de reservas (aceptaReservas: true)', async () => {
      const mockNegocioDoc = {
        exists: true,
        data: () => ({
          nombre: 'Barbería El Bigote',
          activo: true,
          visible: true,
          serviciosActivos: 3,
          aceptaReservas: false,
        }),
      };

      const updateMock = vi.fn().mockResolvedValue(undefined);

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                update: updateMock,
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.actualizarRecepcionReservas(
        usuarioNegocio,
        {
          aceptaReservas: true,
        },
      );

      expect(resultado).toEqual({ aceptaReservas: true });
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          aceptaReservas: true,
          actualizadoEn: expect.anything(),
        }),
      );
    });

    it('crea el documento con set si aún no existe en Firestore', async () => {
      const mockNegocioDoc = {
        exists: false,
        data: () => null,
      };

      const setMock = vi.fn().mockResolvedValue(undefined);

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
                set: setMock,
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      const resultado = await servicio.actualizarRecepcionReservas(
        usuarioNegocio,
        {
          aceptaReservas: false,
        },
      );

      expect(resultado).toEqual({ aceptaReservas: false });
      expect(setMock).toHaveBeenCalledWith(
        expect.objectContaining({
          uidDueno: 'negocio-123',
          aceptaReservas: false,
        }),
      );
    });

    it('lanza 403 Forbidden si la cuenta es de tipo cliente (RN-07)', async () => {
      const servicio = new NegociosService({} as unknown as FirebaseService);

      await expect(
        servicio.actualizarRecepcionReservas(usuarioCliente, {
          aceptaReservas: false,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lanza 403 Forbidden si el negocio está desactivado (activo: false) (RN-08)', async () => {
      const mockNegocioDoc = {
        exists: true,
        data: () => ({
          nombre: 'Negocio Inactivo',
          activo: false,
        }),
      };

      const fakeFirestore = {
        collection: vi.fn((colName: string) => {
          if (colName === 'negocios') {
            return {
              doc: vi.fn(() => ({
                get: vi.fn().mockResolvedValue(mockNegocioDoc),
              })),
            };
          }
          return {};
        }),
      };

      const servicio = new NegociosService({
        firestore: () => fakeFirestore,
      } as unknown as FirebaseService);

      await expect(
        servicio.actualizarRecepcionReservas(usuarioNegocio, {
          aceptaReservas: false,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Bloqueos (MVP-11, Issue #36)', () => {
    const usuarioNegocio: UsuarioAutenticado = {
      uid: 'negocio-123',
      tipo: 'negocio',
    };

    const usuarioCliente: UsuarioAutenticado = {
      uid: 'cliente-456',
      tipo: 'cliente',
    };

    const fechaReferencia = new Date('2026-11-01T00:00:00.000Z');

    describe('crearBloqueo', () => {
      it('Forma 1 (Fecha completa): crea bloqueo de 00:00 a 00:00 del día siguiente en UTC (+6h para Mexico_City)', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        const mockReservasSnapshot = { docs: [] };
        const setMock = vi.fn().mockResolvedValue(undefined);
        const docRefMock = { id: 'blk-fecha-completa', set: setMock };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn((subCol: string) => {
                    if (subCol === 'bloqueos') {
                      return {
                        doc: vi.fn(() => docRefMock),
                      };
                    }
                    return {};
                  }),
                })),
              };
            }
            if (colName === 'reservas') {
              return {
                where: vi.fn().mockReturnThis(),
                get: vi.fn().mockResolvedValue(mockReservasSnapshot),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const resultado = await servicio.crearBloqueo(
          usuarioNegocio,
          { fechaInicio: '2026-11-02' },
          fechaReferencia,
        );

        expect(resultado.id).toBe('blk-fecha-completa');
        expect(resultado.inicio).toBe('2026-11-02T06:00:00.000Z');
        expect(resultado.fin).toBe('2026-11-03T06:00:00.000Z');
        expect(resultado.motivo).toBeNull();
        expect(setMock).toHaveBeenCalledWith(
          expect.objectContaining({
            activo: true,
            motivo: null,
          }),
        );
      });

      it('Forma 2 (Rango de fechas): crea bloqueo de 00:00 de fechaInicio a 00:00 del día después de fechaFin con motivo', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        const mockReservasSnapshot = { docs: [] };
        const setMock = vi.fn().mockResolvedValue(undefined);
        const docRefMock = { id: 'blk-rango', set: setMock };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn((subCol: string) => {
                    if (subCol === 'bloqueos') {
                      return {
                        doc: vi.fn(() => docRefMock),
                      };
                    }
                    return {};
                  }),
                })),
              };
            }
            if (colName === 'reservas') {
              return {
                where: vi.fn().mockReturnThis(),
                get: vi.fn().mockResolvedValue(mockReservasSnapshot),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const resultado = await servicio.crearBloqueo(
          usuarioNegocio,
          {
            fechaInicio: '2026-11-02',
            fechaFin: '2026-11-04',
            motivo: 'Vacaciones',
          },
          fechaReferencia,
        );

        expect(resultado.id).toBe('blk-rango');
        expect(resultado.inicio).toBe('2026-11-02T06:00:00.000Z');
        expect(resultado.fin).toBe('2026-11-05T06:00:00.000Z');
        expect(resultado.motivo).toBe('Vacaciones');
      });

      it('Forma 3 (Horas dentro de una fecha): crea bloqueo con las horas convertidas a UTC', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        const mockReservasSnapshot = { docs: [] };
        const setMock = vi.fn().mockResolvedValue(undefined);
        const docRefMock = { id: 'blk-horas', set: setMock };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn((subCol: string) => {
                    if (subCol === 'bloqueos') {
                      return {
                        doc: vi.fn(() => docRefMock),
                      };
                    }
                    return {};
                  }),
                })),
              };
            }
            if (colName === 'reservas') {
              return {
                where: vi.fn().mockReturnThis(),
                get: vi.fn().mockResolvedValue(mockReservasSnapshot),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const resultado = await servicio.crearBloqueo(
          usuarioNegocio,
          {
            fechaInicio: '2026-11-02',
            horaInicio: '14:00',
            horaFin: '15:00',
          },
          fechaReferencia,
        );

        expect(resultado.id).toBe('blk-horas');
        expect(resultado.inicio).toBe('2026-11-02T20:00:00.000Z');
        expect(resultado.fin).toBe('2026-11-02T21:00:00.000Z');
      });

      it('responde 409 ConflictException con la lista de reservas traslapadas y no crea el bloqueo', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        // Reserva activa (pendiente) de 20:30 a 21:30 UTC
        const mockReservaDoc = {
          id: 'res-1',
          data: () => ({
            folio: 'SRV-ABC123',
            inicio: new Date('2026-11-02T20:30:00.000Z'),
            fin: new Date('2026-11-02T21:30:00.000Z'),
            servicio: { nombre: 'Corte Clásico' },
            estado: 'pendiente',
          }),
        };

        const mockReservasSnapshot = { docs: [mockReservaDoc] };
        const setMock = vi.fn();

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn(() => ({
                    doc: vi.fn(() => ({ set: setMock })),
                  })),
                })),
              };
            }
            if (colName === 'reservas') {
              return {
                where: vi.fn().mockReturnThis(),
                get: vi.fn().mockResolvedValue(mockReservasSnapshot),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        // Bloqueo de 14:00 a 15:00 local (20:00 a 21:00 UTC) -> se traslapa con la reserva (20:30 a 21:30 UTC)
        try {
          await servicio.crearBloqueo(
            usuarioNegocio,
            {
              fechaInicio: '2026-11-02',
              horaInicio: '14:00',
              horaFin: '15:00',
            },
            fechaReferencia,
          );
          expect.unreachable('Debería haber lanzado ConflictException');
        } catch (error) {
          expect(error).toBeInstanceOf(ConflictException);
          const respuesta = (error as ConflictException).getResponse() as any;
          expect(respuesta.statusCode).toBe(409);
          expect(respuesta.reservas).toHaveLength(1);
          expect(respuesta.reservas[0]).toEqual({
            id: 'res-1',
            folio: 'SRV-ABC123',
            inicio: '2026-11-02T20:30:00.000Z',
            fin: '2026-11-02T21:30:00.000Z',
            servicio: { nombre: 'Corte Clásico' },
            estado: 'pendiente',
          });
          expect(setMock).not.toHaveBeenCalled();
        }
      });

      it('no lanza 409 si la reserva termina exactamente cuando inicia el bloqueo o empieza cuando termina', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        // Reserva que termina justo a las 20:00 UTC
        const mockReservaDoc = {
          id: 'res-contigua',
          data: () => ({
            folio: 'SRV-CONTIGUO',
            inicio: new Date('2026-11-02T19:00:00.000Z'),
            fin: new Date('2026-11-02T20:00:00.000Z'),
            servicio: { nombre: 'Corte Rápido' },
            estado: 'confirmada',
          }),
        };

        const setMock = vi.fn().mockResolvedValue(undefined);
        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn(() => ({
                    doc: vi.fn(() => ({ id: 'blk-ok', set: setMock })),
                  })),
                })),
              };
            }
            if (colName === 'reservas') {
              return {
                where: vi.fn().mockReturnThis(),
                get: vi.fn().mockResolvedValue({ docs: [mockReservaDoc] }),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const res = await servicio.crearBloqueo(
          usuarioNegocio,
          {
            fechaInicio: '2026-11-02',
            horaInicio: '14:00', // 20:00 UTC
            horaFin: '15:00',
          },
          fechaReferencia,
        );

        expect(res.id).toBe('blk-ok');
        expect(setMock).toHaveBeenCalled();
      });

      it('lanza 403 Forbidden si el usuario es cliente', async () => {
        const servicio = new NegociosService({} as unknown as FirebaseService);
        await expect(
          servicio.crearBloqueo(usuarioCliente, { fechaInicio: '2026-11-02' }),
        ).rejects.toThrow(ForbiddenException);
      });

      it('lanza 403 Forbidden si el negocio está desactivado (activo: false) (RN-08)', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: false }),
        };

        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              get: vi.fn().mockResolvedValue(mockNegocioDoc),
            }),
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.crearBloqueo(
            usuarioNegocio,
            { fechaInicio: '2026-11-02' },
            fechaReferencia,
          ),
        ).rejects.toThrow(ForbiddenException);
      });

      it('lanza 400 BadRequest si el período termina en el pasado', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true, zonaHoraria: 'America/Mexico_City' }),
        };

        const fakeFirestore = {
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({
              get: vi.fn().mockResolvedValue(mockNegocioDoc),
            }),
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const ahora = new Date('2026-11-10T00:00:00.000Z');
        await expect(
          servicio.crearBloqueo(
            usuarioNegocio,
            { fechaInicio: '2026-11-02' },
            ahora,
          ),
        ).rejects.toThrow(BadRequestException);
      });
    });

    describe('listarMisBloqueos', () => {
      it('devuelve los bloqueos activos que todavía no terminan, ordenados cronológicamente por inicio', async () => {
        const ahora = new Date('2026-11-02T12:00:00.000Z');

        const docs = [
          {
            id: 'blk-2',
            data: () => ({
              inicio: new Date('2026-11-05T06:00:00.000Z'),
              fin: new Date('2026-11-06T06:00:00.000Z'),
              motivo: 'Congreso',
              activo: true,
            }),
          },
          {
            id: 'blk-1',
            data: () => ({
              inicio: new Date('2026-11-03T06:00:00.000Z'),
              fin: new Date('2026-11-04T06:00:00.000Z'),
              motivo: null,
              activo: true,
            }),
          },
          {
            id: 'blk-pasado',
            data: () => ({
              inicio: new Date('2026-11-01T06:00:00.000Z'),
              fin: new Date('2026-11-02T06:00:00.000Z'), // ya terminó antes de las 12:00
              motivo: 'Pasado',
              activo: true,
            }),
          },
        ];

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  collection: vi.fn((subCol: string) => {
                    if (subCol === 'bloqueos') {
                      return {
                        where: vi.fn().mockReturnThis(),
                        get: vi.fn().mockResolvedValue({ docs }),
                      };
                    }
                    return {};
                  }),
                })),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        const resultado = await servicio.listarMisBloqueos(
          usuarioNegocio,
          ahora,
        );

        expect(resultado).toHaveLength(2);
        expect(resultado[0].id).toBe('blk-1');
        expect(resultado[1].id).toBe('blk-2');
        expect(resultado[0].inicio).toBe('2026-11-03T06:00:00.000Z');
      });

      it('lanza 403 Forbidden si el usuario es cliente', async () => {
        const servicio = new NegociosService({} as unknown as FirebaseService);
        await expect(
          servicio.listarMisBloqueos(usuarioCliente, fechaReferencia),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('quitarBloqueo', () => {
      it('desactiva el bloqueo (activo: false, actualizadoEn) exitosamente', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true }),
        };

        const mockBloqueoDoc = {
          exists: true,
          data: () => ({ activo: true }),
        };

        const updateMock = vi.fn().mockResolvedValue(undefined);

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn((subCol: string) => {
                    if (subCol === 'bloqueos') {
                      return {
                        doc: vi.fn(() => ({
                          get: vi.fn().mockResolvedValue(mockBloqueoDoc),
                          update: updateMock,
                        })),
                      };
                    }
                    return {};
                  }),
                })),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await servicio.quitarBloqueo(usuarioNegocio, 'blk-123');

        expect(updateMock).toHaveBeenCalledWith(
          expect.objectContaining({
            activo: false,
          }),
        );
      });

      it('lanza 404 NotFound si el bloqueo no existe en este negocio', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true }),
        };

        const mockBloqueoDoc = {
          exists: false,
          data: () => null,
        };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn(() => ({
                    doc: vi.fn(() => ({
                      get: vi.fn().mockResolvedValue(mockBloqueoDoc),
                    })),
                  })),
                })),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.quitarBloqueo(usuarioNegocio, 'blk-inexistente'),
        ).rejects.toThrow(NotFoundException);
      });

      it('lanza 404 NotFound si el bloqueo ya estaba inactivo', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: true }),
        };

        const mockBloqueoDoc = {
          exists: true,
          data: () => ({ activo: false }),
        };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                  collection: vi.fn(() => ({
                    doc: vi.fn(() => ({
                      get: vi.fn().mockResolvedValue(mockBloqueoDoc),
                    })),
                  })),
                })),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.quitarBloqueo(usuarioNegocio, 'blk-ya-inactivo'),
        ).rejects.toThrow(NotFoundException);
      });

      it('lanza 403 Forbidden si el negocio está desactivado (RN-08)', async () => {
        const mockNegocioDoc = {
          exists: true,
          data: () => ({ activo: false }),
        };

        const fakeFirestore = {
          collection: vi.fn((colName: string) => {
            if (colName === 'negocios') {
              return {
                doc: vi.fn(() => ({
                  get: vi.fn().mockResolvedValue(mockNegocioDoc),
                })),
              };
            }
            return {};
          }),
        };

        const servicio = new NegociosService({
          firestore: () => fakeFirestore,
        } as unknown as FirebaseService);

        await expect(
          servicio.quitarBloqueo(usuarioNegocio, 'blk-123'),
        ).rejects.toThrow(ForbiddenException);
      });

      it('lanza 403 Forbidden si el usuario es cliente', async () => {
        const servicio = new NegociosService({} as unknown as FirebaseService);
        await expect(
          servicio.quitarBloqueo(usuarioCliente, 'blk-123'),
        ).rejects.toThrow(ForbiddenException);
      });
    });
  });
});

describe('HU-N104 ubicación del negocio', () => {
  it('C3 crea el documento con mapa numérico al guardar por primera vez', async () => {
    const db = new FirestoreEnMemoria();
    const servicio = new NegociosService({
      firestore: () => db,
    } as unknown as FirebaseService);
    const respuesta = await servicio.actualizarPerfilMio(
      { uid: 'nuevo', tipo: 'negocio' },
      { ubicacion: { lat: 21.1234567, lng: -101.1234567 } },
    );
    expect(db.almacen.get('negocios/nuevo')?.ubicacion).toEqual({
      lat: 21.123457,
      lng: -101.123457,
    });
    expect(respuesta.ubicacion).toEqual({ lat: 21.123457, lng: -101.123457 });
  });
  it.each([NaN, Infinity, -Infinity])(
    'C4 rechaza números no finitos %s en ambas coordenadas',
    (invalido) => {
      for (const campo of ['lat', 'lng']) {
        const errores = validateSync(
          plainToInstance(UbicacionDto, {
            lat: 21,
            lng: -101,
            [campo]: invalido,
          }),
        );
        expect(
          errores.find((error) => error.property === campo)?.constraints
            ?.isNumber,
        ).toMatch(/número finito/);
      }
    },
  );
});

describe('HU-C93 ubicación y geohash del perfil', () => {
  const usuario: UsuarioAutenticado = { uid: 'geo', tipo: 'negocio' };
  function preparar(existe = true) {
    const db = new FirestoreEnMemoria();
    if (existe)
      db.sembrar('negocios/geo', {
        nombre: 'Negocio',
        descripcion: 'Servicios',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'correo@ejemplo.mx',
        direccion,
        activo: true,
        visible: true,
        tieneHorario: true,
        ubicacion: { lat: 21, lng: -101 },
        geohash: codificarGeohash(21, -101),
      });
    db.sembrar('negocios/geo/servicios/s1', { nombre: 'Corte', activo: true });
    return {
      db,
      servicio: new NegociosService({
        firestore: () => db,
      } as unknown as FirebaseService),
    };
  }
  it.each([true, false])(
    'guarda geohash de coordenadas redondeadas, documento existente: %s',
    async (existe) => {
      const { db, servicio } = preparar(existe);
      const respuesta = await servicio.actualizarPerfilMio(usuario, {
        ubicacion: { lat: 21.1234567, lng: -101.6789019 },
      });
      expect(db.almacen.get('negocios/geo')).toMatchObject({
        ubicacion: { lat: 21.123457, lng: -101.678902 },
        geohash: codificarGeohash(21.123457, -101.678902),
      });
      expect(respuesta).not.toHaveProperty('geohash');
    },
  );
  it('actualiza geohash y lo conserva al omitir ubicación o reenviar dirección igual', async () => {
    const { db, servicio } = preparar();
    const anterior = db.almacen.get('negocios/geo')!.geohash;
    await servicio.actualizarPerfilMio(usuario, {
      ubicacion: { lat: 20, lng: -100 },
    });
    expect(db.almacen.get('negocios/geo')!.geohash).toBe(
      codificarGeohash(20, -100),
    );
    expect(db.almacen.get('negocios/geo')!.geohash).not.toBe(anterior);
    await servicio.actualizarPerfilMio(usuario, { direccion });
    expect(db.almacen.get('negocios/geo')!.geohash).toBe(
      codificarGeohash(20, -100),
    );
    await servicio.actualizarPerfilMio(usuario, { descripcion: 'Actualizada' });
    expect(db.almacen.get('negocios/geo')!.geohash).toBe(
      codificarGeohash(20, -100),
    );
  });
  it.each([true, false])(
    'borra geohash al borrar pin o cambiar dirección, null explícito: %s',
    async (explicito) => {
      const { db, servicio } = preparar();
      await servicio.actualizarPerfilMio(
        usuario,
        explicito
          ? { ubicacion: null }
          : { direccion: { ...direccion, calle: 'Nueva calle' } },
      );
      expect(db.almacen.get('negocios/geo')).toMatchObject({
        ubicacion: null,
        geohash: null,
      });
    },
  );
  it('no expone geohash en los perfiles propio ni público', async () => {
    const { servicio } = preparar();
    expect(await servicio.obtenerPerfilMio(usuario)).not.toHaveProperty(
      'geohash',
    );
    expect(await servicio.obtenerNegocioPublico('geo')).not.toHaveProperty(
      'geohash',
    );
  });
});

describe('HU-C93 consulta de rangos de geohash', () => {
  it('usa visible, orderBy y ambos cursores por celda, deduplica e conserva distancia cero', async () => {
    const ubicacion = { lat: 0, lng: 0 };
    const consulta = {
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      startAt: vi.fn().mockReturnThis(),
      endAt: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        docs: [
          {
            id: 'n1',
            data: () => ({
              nombre: 'Negocio',
              visible: true,
              ubicacion,
              geohash: codificarGeohash(0, 0),
              tieneHorario: false,
              aceptaReservas: true,
            }),
          },
        ],
      }),
    };
    const servicio = new NegociosService({
      firestore: () => ({ collection: () => consulta }),
    } as unknown as FirebaseService);
    const resultado = await servicio.listarCercanos({
      lat: 0,
      lng: 0,
      radioKm: 5,
    });
    expect(resultado.items).toHaveLength(1);
    expect(resultado.items[0]).toMatchObject({
      id: 'n1',
      ubicacion: { lat: 0, lng: 0 },
      distanciaKm: 0,
      aceptaReservas: false,
    });
    expect(resultado.items[0]).not.toHaveProperty('geohash');
    expect(consulta.where).toHaveBeenCalledWith('visible', '==', true);
    expect(consulta.orderBy).toHaveBeenCalledWith('geohash');
    expect(consulta.startAt.mock.calls.length).toBe(
      consulta.get.mock.calls.length,
    );
    expect(consulta.endAt.mock.calls.length).toBe(
      consulta.get.mock.calls.length,
    );
    expect(consulta.startAt.mock.calls.length).toBeGreaterThan(1);
    for (let i = 0; i < consulta.startAt.mock.calls.length; i++)
      expect(consulta.endAt.mock.calls[i][0]).toBe(
        consulta.startAt.mock.calls[i][0] + '~',
      );
  });

  it('incluye ubicacion limpia sin geohash y coincide con obtenerNegocioPublico', async () => {
    const db = new FirestoreEnMemoria();
    db.sembrar('negocios/n1', {
      nombre: 'Barbería Norte',
      categoriaId: 'cabello-barba',
      activo: true,
      visible: true,
      tieneHorario: true,
      aceptaReservas: true,
      ubicacion: { lat: 21.123456, lng: -101.678901, extra: 'no-exponer' },
      geohash: codificarGeohash(21.123456, -101.678901),
    });
    const servicio = new NegociosService({
      firestore: () => db,
    } as unknown as FirebaseService);

    const cercanos = await servicio.listarCercanos({
      lat: 21.123456,
      lng: -101.678901,
      radioKm: 5,
    });
    const perfilPublico = await servicio.obtenerNegocioPublico('n1');

    expect(cercanos.items).toHaveLength(1);
    expect(cercanos.items[0].ubicacion).toEqual({
      lat: 21.123456,
      lng: -101.678901,
    });
    expect(cercanos.items[0].ubicacion).toEqual(perfilPublico.ubicacion);
    expect(cercanos.items[0]).not.toHaveProperty('geohash');
    expect(Object.keys(cercanos.items[0]).sort()).toEqual([
      'aceptaReservas',
      'categoriaId',
      'distanciaKm',
      'fotos',
      'id',
      'nombre',
      'ubicacion',
    ]);
  });

  it('tolera ubicaciones inválidas o ausentes sin romper la lista y normaliza a null en perfil público', async () => {
    const db = new FirestoreEnMemoria();
    const hash = codificarGeohash(21.12, -101.68);
    db.sembrar('negocios/valido', {
      nombre: 'Válido',
      categoriaId: 'cabello-barba',
      activo: true,
      visible: true,
      tieneHorario: true,
      aceptaReservas: true,
      ubicacion: { lat: 21.12, lng: -101.68 },
      geohash: hash,
    });
    db.sembrar('negocios/invalida', {
      nombre: 'Inválida',
      categoriaId: 'cabello-barba',
      activo: true,
      visible: true,
      ubicacion: { lat: 'no-numero', lng: -101.68 },
      geohash: hash,
    });
    db.sembrar('negocios/ausente', {
      nombre: 'Ausente',
      categoriaId: 'cabello-barba',
      activo: true,
      visible: true,
      geohash: hash,
    });
    const servicio = new NegociosService({
      firestore: () => db,
    } as unknown as FirebaseService);

    const resultado = await servicio.listarCercanos({
      lat: 21.12,
      lng: -101.68,
      radioKm: 5,
    });
    expect(resultado.items).toHaveLength(1);
    expect(resultado.items[0]).toMatchObject({
      id: 'valido',
      ubicacion: { lat: 21.12, lng: -101.68 },
      distanciaKm: 0,
    });
    expect(resultado.items[0]).not.toHaveProperty('geohash');
    expect(
      (await servicio.obtenerNegocioPublico('invalida')).ubicacion,
    ).toBeNull();
    expect(
      (await servicio.obtenerNegocioPublico('ausente')).ubicacion,
    ).toBeNull();
  });
});
