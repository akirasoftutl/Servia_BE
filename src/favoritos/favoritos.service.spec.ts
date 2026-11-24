import 'reflect-metadata';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  MAX_FAVORITOS_NEGOCIOS,
  MENSAJE_FAVORITOS_LLENOS,
  MENSAJE_NEGOCIO_NO_DISPONIBLE,
} from './favoritos.constantes.js';
import { FavoritosController } from './favoritos.controller.js';
import { FavoritosService } from './favoritos.service.js';

const visible = (extra: Record<string, unknown> = {}) => ({
  nombre: 'Barbería',
  activo: true,
  visible: true,
  perfilCompleto: true,
  categoriaId: 'cabello-barba',
  tieneHorario: true,
  aceptaReservas: true,
  serviciosActivos: 1,
  telefono: '4771112233',
  correoContacto: 'privado@negocio.mx',
  uidDueno: 'dueno-secreto',
  ubicacion: { lat: 21.1, lng: -101.6 },
  ...extra,
});

describe('Favoritos de negocios BE#111 (HU-C81 a C83, RN-46)', () => {
  let db: FirestoreEnMemoria;
  let servicio: FavoritosService;
  beforeEach(() => {
    db = new FirestoreEnMemoria();
    servicio = new FavoritosService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  const favoritosDe = (uid: string) =>
    db.documentos(`usuarios/${uid}/favoritos`);
  const sembrarFavorito = (uid: string, id: string, ms: number) =>
    db.sembrar(`usuarios/${uid}/favoritos/${id}`, {
      negocioId: id,
      creadoEn: Timestamp.fromMillis(ms),
    });

  describe('agregar', () => {
    it('guarda { negocioId, creadoEn } en la cuenta indicada y repetirlo no duplica ni cambia creadoEn', async () => {
      db.sembrar('negocios/n1', visible());
      await servicio.agregar('c1', 'n1');
      const [unico] = favoritosDe('c1');
      expect(unico.ruta).toBe('usuarios/c1/favoritos/n1');
      expect(Object.keys(unico.datos).sort()).toEqual([
        'creadoEn',
        'negocioId',
      ]);
      expect(unico.datos.negocioId).toBe('n1');
      const original = unico.datos.creadoEn;
      const version = db.version('usuarios/c1/favoritos/n1');

      await servicio.agregar('c1', 'n1');
      expect(favoritosDe('c1')).toHaveLength(1);
      expect(favoritosDe('c1')[0].datos.creadoEn).toBe(original);
      expect(db.version('usuarios/c1/favoritos/n1')).toBe(version);
    });

    it.each([
      ['no existe', undefined],
      ['visible false', visible({ visible: false })],
      [
        'visible ausente',
        (() => {
          const { visible: _omitido, ...resto } = visible();
          return resto;
        })(),
      ],
      ['desactivado con visible desactualizado', visible({ activo: false })],
    ])(
      '404 con el mensaje de negocio público si %s, sin escribir',
      async (_caso, datos) => {
        if (datos) db.sembrar('negocios/n1', datos);
        const error = await servicio.agregar('c1', 'n1').catch((e) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect(error.message).toBe(MENSAJE_NEGOCIO_NO_DISPONIBLE);
        expect(favoritosDe('c1')).toHaveLength(0);
      },
    );

    it.each(['', ' ', '.', '..', 'a/b', '../x', '__todo__'])(
      '404 con id inválido %j sin tocar Firestore',
      async (id) => {
        const error = await servicio.agregar('c1', id).catch((e) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect(error.message).toBe(MENSAJE_NEGOCIO_NO_DISPONIBLE);
        expect(db.lecturas).toHaveLength(0);
        expect(db.almacen.size).toBe(0);
      },
    );

    it('un negocio que deja de ser visible ya guardado no se puede volver a agregar (404)', async () => {
      db.sembrar('negocios/n1', visible());
      await servicio.agregar('c1', 'n1');
      db.sembrar('negocios/n1', visible({ visible: false }));
      await expect(servicio.agregar('c1', 'n1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    describe(`tope de ${MAX_FAVORITOS_NEGOCIOS} (propuesta por confirmar)`, () => {
      const llenar = (uid: string, cantidad: number) => {
        for (let i = 0; i < cantidad; i++) {
          db.sembrar(`negocios/lleno${i}`, visible());
          sembrarFavorito(uid, `lleno${i}`, 1000 + i);
        }
      };
      it('con el tope guardado, uno nuevo responde 409 con el mensaje y no escribe', async () => {
        llenar('c1', MAX_FAVORITOS_NEGOCIOS);
        db.sembrar('negocios/nuevo', visible());
        const error = await servicio.agregar('c1', 'nuevo').catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.message).toBe(MENSAJE_FAVORITOS_LLENOS);
        expect(MENSAJE_FAVORITOS_LLENOS).toBe(
          `Llegaste al máximo de ${MAX_FAVORITOS_NEGOCIOS} favoritos. Quita alguno para agregar otro.`,
        );
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_NEGOCIOS);
        expect(favoritosDe('c1').some((f) => f.ruta.endsWith('/nuevo'))).toBe(
          false,
        );
      });

      it('con el tope guardado, repetir uno ya guardado no falla ni escribe', async () => {
        llenar('c1', MAX_FAVORITOS_NEGOCIOS);
        const version = db.version('usuarios/c1/favoritos/lleno0');
        await expect(servicio.agregar('c1', 'lleno0')).resolves.toBeUndefined();
        expect(db.version('usuarios/c1/favoritos/lleno0')).toBe(version);
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_NEGOCIOS);
      });

      it('con uno menos del tope sí deja agregar el último y el siguiente falla', async () => {
        llenar('c1', MAX_FAVORITOS_NEGOCIOS - 1);
        db.sembrar('negocios/ultimo', visible());
        db.sembrar('negocios/extra', visible());
        await servicio.agregar('c1', 'ultimo');
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_NEGOCIOS);
        await expect(servicio.agregar('c1', 'extra')).rejects.toBeInstanceOf(
          ConflictException,
        );
      });

      it('el tope es por cliente: otro cliente sigue pudiendo agregar', async () => {
        llenar('c1', MAX_FAVORITOS_NEGOCIOS);
        db.sembrar('negocios/nuevo', visible());
        await servicio.agregar('c2', 'nuevo');
        expect(favoritosDe('c2')).toHaveLength(1);
      });

      it('un negocio inexistente gana al tope: 404 y no 409', async () => {
        llenar('c1', MAX_FAVORITOS_NEGOCIOS);
        await expect(servicio.agregar('c1', 'fantasma')).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });
    });
  });

  describe('quitar', () => {
    it('borra solo el favorito propio, es idempotente y no toca los de otro cliente', async () => {
      sembrarFavorito('c1', 'n1', 1);
      sembrarFavorito('c1', 'n2', 2);
      sembrarFavorito('c2', 'n1', 3);
      await servicio.quitar('c1', 'n1');
      expect(favoritosDe('c1').map((f) => f.ruta)).toEqual([
        'usuarios/c1/favoritos/n2',
      ]);
      expect(favoritosDe('c2')).toHaveLength(1);
      await expect(servicio.quitar('c1', 'n1')).resolves.toBeUndefined();
      await expect(servicio.quitar('c1', 'nunca')).resolves.toBeUndefined();
    });

    it('quita aunque el negocio ya no exista o no sea visible', async () => {
      sembrarFavorito('c1', 'borrado', 1);
      db.sembrar('negocios/oculto', visible({ visible: false }));
      sembrarFavorito('c1', 'oculto', 2);
      await servicio.quitar('c1', 'borrado');
      await servicio.quitar('c1', 'oculto');
      expect(favoritosDe('c1')).toHaveLength(0);
    });

    it.each(['..', '.', 'a/b', ' '])(
      'id inválido %j responde sin error ni acceso a Firestore',
      async (id) => {
        await expect(servicio.quitar('c1', id)).resolves.toBeUndefined();
        expect(db.lecturas).toHaveLength(0);
      },
    );
  });

  describe('listar', () => {
    it('vacío si no hay favoritos', async () => {
      await expect(servicio.listar('c1')).resolves.toEqual({ items: [] });
    });

    it('devuelve del más reciente al más antiguo solo id, nombre, categoriaId, fotos y aceptaReservas', async () => {
      db.sembrar('negocios/a', visible({ nombre: 'A' }));
      db.sembrar(
        'negocios/b',
        visible({ nombre: 'B', categoriaId: undefined, aceptaReservas: false }),
      );
      db.sembrar('negocios/c', visible({ nombre: 'C', tieneHorario: false }));
      sembrarFavorito('c1', 'a', 1000);
      sembrarFavorito('c1', 'c', 3000);
      sembrarFavorito('c1', 'b', 2000);
      const { items } = await servicio.listar('c1');
      expect(items.map((i) => i.id)).toEqual(['c', 'b', 'a']);
      expect(items.map((i) => i.aceptaReservas)).toEqual([false, false, true]);
      expect(items[1].categoriaId).toBeNull();
      for (const item of items) {
        expect(Object.keys(item).sort()).toEqual([
          'aceptaReservas',
          'categoriaId',
          'fotos',
          'id',
          'nombre',
        ]);
      }
      expect(JSON.stringify(items)).not.toMatch(
        /privado@negocio|4771112233|dueno-secreto|ubicacion|serviciosActivos/,
      );
    });

    it('omite negocios inexistentes, no visibles o desactivados sin borrar el favorito, y reaparecen al volver a ser visibles', async () => {
      db.sembrar('negocios/ok', visible());
      db.sembrar('negocios/oculto', visible({ visible: false }));
      db.sembrar(
        'negocios/sinserv',
        visible({ visible: false, serviciosActivos: 0 }),
      );
      db.sembrar('negocios/desact', visible({ activo: false }));
      ['ok', 'oculto', 'sinserv', 'desact', 'fantasma'].forEach((id, i) =>
        sembrarFavorito('c1', id, 1000 + i),
      );
      expect((await servicio.listar('c1')).items.map((i) => i.id)).toEqual([
        'ok',
      ]);
      expect(favoritosDe('c1')).toHaveLength(5);

      db.sembrar('negocios/oculto', visible());
      expect((await servicio.listar('c1')).items.map((i) => i.id)).toEqual([
        'oculto',
        'ok',
      ]);
    });

    it('RN-46: cada cliente solo ve los suyos', async () => {
      db.sembrar('negocios/a', visible({ nombre: 'A' }));
      db.sembrar('negocios/b', visible({ nombre: 'B' }));
      sembrarFavorito('c1', 'a', 1);
      sembrarFavorito('c2', 'b', 2);
      expect((await servicio.listar('c1')).items.map((i) => i.id)).toEqual([
        'a',
      ]);
      expect((await servicio.listar('c2')).items.map((i) => i.id)).toEqual([
        'b',
      ]);
      expect((await servicio.listar('c3')).items).toEqual([]);
    });
  });

  describe('controlador', () => {
    it('es privado y solo para clientes (guard global + @SoloCliente)', () => {
      expect(
        Reflect.getMetadata(TIPO_CUENTA_REQUERIDO, FavoritosController),
      ).toBe('cliente');
      expect(
        Reflect.getMetadata(ES_PUBLICO, FavoritosController),
      ).toBeUndefined();
      for (const metodo of ['listar', 'agregar', 'quitar'] as const) {
        expect(
          Reflect.getMetadata(
            ES_PUBLICO,
            FavoritosController.prototype[metodo],
          ),
        ).toBeUndefined();
      }
    });

    it('usa el uid de la sesión, nunca otro dato', async () => {
      db.sembrar('negocios/n1', visible());
      const controlador = new FavoritosController(servicio);
      await controlador.agregar({ uid: 'c9', tipo: 'cliente' } as never, 'n1');
      expect(favoritosDe('c9')).toHaveLength(1);
      await controlador.quitar({ uid: 'c9', tipo: 'cliente' } as never, 'n1');
      expect(favoritosDe('c9')).toHaveLength(0);
    });
  });
});
