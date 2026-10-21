import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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
        direccion: 'Centro 456',
      });

      expect(updateMock).toHaveBeenCalled();
      expect(respuesta.nombre).toBe('Barbería Real');
      expect(respuesta.perfilCompleto).toBe(true);
      expect(respuesta.camposFaltantes).toEqual([]);
      expect(respuesta.palabrasClave).toContain('barberia');
      expect(respuesta.palabrasClave).toContain('real');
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
          direccion: 'Centro 123',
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
          direccion: 'Centro 789',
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
          direccion: 'Centro 789',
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
          direccion: 'Centro 789',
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
          direccion: 'Centro 789',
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
          direccion: 'Centro 123',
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
          direccion: 'Zona Norte 100',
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
});
