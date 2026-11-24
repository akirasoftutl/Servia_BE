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
  MAX_FAVORITOS_SERVICIOS,
  MENSAJE_FAVORITOS_SERVICIOS_LLENOS,
  MENSAJE_SERVICIO_NO_DISPONIBLE,
} from './favoritos.constantes.js';
import { FavoritosServiciosController } from './favoritos-servicios.controller.js';
import { FavoritosServiciosService } from './favoritos-servicios.service.js';

const negocio = (extra: Record<string, unknown> = {}) => ({
  nombre: 'Barbería',
  activo: true,
  visible: true,
  perfilCompleto: true,
  categoriaId: 'cabello-barba',
  tieneHorario: true,
  aceptaReservas: true,
  telefono: '4771112233',
  correoContacto: 'privado@negocio.mx',
  uidDueno: 'dueno-secreto',
  ubicacion: { lat: 21.1, lng: -101.6 },
  ...extra,
});
const servicioDe = (extra: Record<string, unknown> = {}) => ({
  nombre: 'Corte',
  descripcion: 'Corte clásico',
  precio: 150,
  duracionMin: 30,
  activo: true,
  ...extra,
});

describe('Favoritos de servicios BE#122 (HU-C84, T18, RN-46)', () => {
  let db: FirestoreEnMemoria;
  let servicio: FavoritosServiciosService;
  beforeEach(() => {
    db = new FirestoreEnMemoria();
    servicio = new FavoritosServiciosService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  const favoritosDe = (uid: string) =>
    db.documentos(`usuarios/${uid}/favoritosServicios`);
  const sembrarServicio = (
    n: string,
    s: string,
    extra: Record<string, unknown> = {},
  ) => db.sembrar(`negocios/${n}/servicios/${s}`, servicioDe(extra));
  const sembrarFavorito = (uid: string, n: string, s: string, ms: number) =>
    db.sembrar(`usuarios/${uid}/favoritosServicios/${n}_${s}`, {
      negocioId: n,
      servicioId: s,
      creadoEn: Timestamp.fromMillis(ms),
    });
  const sembrarCompleto = (n: string, s: string) => {
    db.sembrar(`negocios/${n}`, negocio());
    sembrarServicio(n, s);
  };

  describe('agregar', () => {
    it('guarda { negocioId, servicioId, creadoEn } en {negocioId}_{servicioId} de la cuenta indicada y repetirlo no duplica ni cambia creadoEn', async () => {
      sembrarCompleto('n1', 's1');
      await servicio.agregar('c1', 'n1', 's1');
      const [unico] = favoritosDe('c1');
      expect(unico.ruta).toBe('usuarios/c1/favoritosServicios/n1_s1');
      expect(Object.keys(unico.datos).sort()).toEqual([
        'creadoEn',
        'negocioId',
        'servicioId',
      ]);
      expect(unico.datos.negocioId).toBe('n1');
      expect(unico.datos.servicioId).toBe('s1');
      const original = unico.datos.creadoEn;
      const version = db.version('usuarios/c1/favoritosServicios/n1_s1');

      await servicio.agregar('c1', 'n1', 's1');
      expect(favoritosDe('c1')).toHaveLength(1);
      expect(favoritosDe('c1')[0].datos.creadoEn).toBe(original);
      expect(db.version('usuarios/c1/favoritosServicios/n1_s1')).toBe(version);
    });

    it('no escribe en la colección de favoritos de negocios', async () => {
      sembrarCompleto('n1', 's1');
      await servicio.agregar('c1', 'n1', 's1');
      expect(db.documentos('usuarios/c1/favoritos')).toHaveLength(0);
    });

    it('dos servicios del mismo negocio son dos favoritos distintos', async () => {
      sembrarCompleto('n1', 's1');
      sembrarServicio('n1', 's2');
      await servicio.agregar('c1', 'n1', 's1');
      await servicio.agregar('c1', 'n1', 's2');
      expect(favoritosDe('c1')).toHaveLength(2);
    });

    it.each([
      ['el negocio no existe', undefined, servicioDe()],
      ['el negocio no es visible', negocio({ visible: false }), servicioDe()],
      [
        'el negocio está desactivado con visible desactualizado',
        negocio({ activo: false }),
        servicioDe(),
      ],
      ['el servicio no existe', negocio(), undefined],
      ['el servicio está inactivo', negocio(), servicioDe({ activo: false })],
      [
        'el servicio no tiene el campo activo',
        negocio(),
        (() => {
          const { activo: _omitido, ...resto } = servicioDe();
          return resto;
        })(),
      ],
    ])(
      '404 con el mensaje de servicio público si %s, sin escribir',
      async (_caso, datosNegocio, datosServicio) => {
        if (datosNegocio) db.sembrar('negocios/n1', datosNegocio);
        if (datosServicio)
          db.sembrar('negocios/n1/servicios/s1', datosServicio);
        const error = await servicio.agregar('c1', 'n1', 's1').catch((e) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect(error.message).toBe(MENSAJE_SERVICIO_NO_DISPONIBLE);
        expect(MENSAJE_SERVICIO_NO_DISPONIBLE).toBe(
          'Servicio no encontrado o no está disponible.',
        );
        expect(favoritosDe('c1')).toHaveLength(0);
      },
    );

    it('un servicio de otro negocio no se puede agregar con el id de este negocio (404)', async () => {
      db.sembrar('negocios/n1', negocio());
      sembrarCompleto('n2', 's9');
      const error = await servicio.agregar('c1', 'n1', 's9').catch((e) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect(favoritosDe('c1')).toHaveLength(0);
    });

    it.each([
      ['', 's1'],
      [' ', 's1'],
      ['.', 's1'],
      ['..', 's1'],
      ['a/b', 's1'],
      ['__todo__', 's1'],
      ['n_1', 's1'],
      ['n1', ''],
      ['n1', ' '],
      ['n1', '.'],
      ['n1', '..'],
      ['n1', 'a/b'],
      ['n1', '__todo__'],
    ])('404 con ids inválidos (%j, %j) sin tocar Firestore', async (n, s) => {
      const error = await servicio.agregar('c1', n, s).catch((e) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.message).toBe(MENSAJE_SERVICIO_NO_DISPONIBLE);
      expect(db.lecturas).toHaveLength(0);
      expect(db.almacen.size).toBe(0);
    });

    it('un servicio que deja de estar disponible ya guardado no se puede volver a agregar (404)', async () => {
      sembrarCompleto('n1', 's1');
      await servicio.agregar('c1', 'n1', 's1');
      sembrarServicio('n1', 's1', { activo: false });
      await expect(servicio.agregar('c1', 'n1', 's1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(favoritosDe('c1')).toHaveLength(1);
    });

    describe(`tope de ${MAX_FAVORITOS_SERVICIOS} (propuesta por confirmar)`, () => {
      const llenar = (uid: string, cantidad: number) => {
        db.sembrar('negocios/lleno', negocio());
        for (let i = 0; i < cantidad; i++) {
          sembrarServicio('lleno', `s${i}`);
          sembrarFavorito(uid, 'lleno', `s${i}`, 1000 + i);
        }
      };
      it('con el tope guardado, uno nuevo responde 409 con el mensaje y no escribe', async () => {
        llenar('c1', MAX_FAVORITOS_SERVICIOS);
        sembrarServicio('lleno', 'nuevo');
        const error = await servicio
          .agregar('c1', 'lleno', 'nuevo')
          .catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.message).toBe(MENSAJE_FAVORITOS_SERVICIOS_LLENOS);
        expect(MENSAJE_FAVORITOS_SERVICIOS_LLENOS).toBe(
          `Llegaste al máximo de ${MAX_FAVORITOS_SERVICIOS} servicios favoritos. Quita alguno para agregar otro.`,
        );
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_SERVICIOS);
        expect(
          favoritosDe('c1').some((f) => f.ruta.endsWith('/lleno_nuevo')),
        ).toBe(false);
      });

      it('con el tope guardado, repetir uno ya guardado no falla ni escribe', async () => {
        llenar('c1', MAX_FAVORITOS_SERVICIOS);
        const version = db.version('usuarios/c1/favoritosServicios/lleno_s0');
        await expect(
          servicio.agregar('c1', 'lleno', 's0'),
        ).resolves.toBeUndefined();
        expect(db.version('usuarios/c1/favoritosServicios/lleno_s0')).toBe(
          version,
        );
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_SERVICIOS);
      });

      it('con uno menos del tope deja agregar el último y el siguiente falla', async () => {
        llenar('c1', MAX_FAVORITOS_SERVICIOS - 1);
        sembrarServicio('lleno', 'ultimo');
        sembrarServicio('lleno', 'extra');
        await servicio.agregar('c1', 'lleno', 'ultimo');
        expect(favoritosDe('c1')).toHaveLength(MAX_FAVORITOS_SERVICIOS);
        await expect(
          servicio.agregar('c1', 'lleno', 'extra'),
        ).rejects.toBeInstanceOf(ConflictException);
      });

      it('el tope es por cliente y aparte del de negocios', async () => {
        llenar('c1', MAX_FAVORITOS_SERVICIOS);
        sembrarServicio('lleno', 'nuevo');
        await servicio.agregar('c2', 'lleno', 'nuevo');
        expect(favoritosDe('c2')).toHaveLength(1);
        // 100 favoritos de negocios de c3 no cuentan para sus servicios.
        for (let i = 0; i < 100; i++) {
          db.sembrar(`usuarios/c3/favoritos/x${i}`, {
            negocioId: `x${i}`,
            creadoEn: Timestamp.fromMillis(i),
          });
        }
        await servicio.agregar('c3', 'lleno', 'nuevo');
        expect(favoritosDe('c3')).toHaveLength(1);
      });

      it('un servicio inexistente gana al tope: 404 y no 409', async () => {
        llenar('c1', MAX_FAVORITOS_SERVICIOS);
        await expect(
          servicio.agregar('c1', 'lleno', 'fantasma'),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
    });
  });

  describe('quitar', () => {
    it('borra solo el favorito propio, es idempotente y no toca los de otro cliente ni los de otros servicios', async () => {
      sembrarFavorito('c1', 'n1', 's1', 1);
      sembrarFavorito('c1', 'n1', 's2', 2);
      sembrarFavorito('c2', 'n1', 's1', 3);
      await servicio.quitar('c1', 'n1', 's1');
      expect(favoritosDe('c1').map((f) => f.ruta)).toEqual([
        'usuarios/c1/favoritosServicios/n1_s2',
      ]);
      expect(favoritosDe('c2')).toHaveLength(1);
      await expect(servicio.quitar('c1', 'n1', 's1')).resolves.toBeUndefined();
      await expect(
        servicio.quitar('c1', 'n1', 'nunca'),
      ).resolves.toBeUndefined();
    });

    it('quita aunque el servicio o el negocio ya no existan o no estén disponibles', async () => {
      sembrarFavorito('c1', 'borrado', 's1', 1);
      db.sembrar('negocios/oculto', negocio({ visible: false }));
      sembrarServicio('oculto', 's1');
      sembrarFavorito('c1', 'oculto', 's1', 2);
      db.sembrar('negocios/n3', negocio());
      sembrarServicio('n3', 's1', { activo: false });
      sembrarFavorito('c1', 'n3', 's1', 3);
      await servicio.quitar('c1', 'borrado', 's1');
      await servicio.quitar('c1', 'oculto', 's1');
      await servicio.quitar('c1', 'n3', 's1');
      expect(favoritosDe('c1')).toHaveLength(0);
    });

    it.each([
      ['..', 's1'],
      ['.', 's1'],
      ['a/b', 's1'],
      [' ', 's1'],
      ['n1', '..'],
      ['n1', 'a/b'],
      ['n_1', 's1'],
    ])(
      'ids inválidos (%j, %j) responden sin error ni acceso a Firestore',
      async (n, s) => {
        await expect(servicio.quitar('c1', n, s)).resolves.toBeUndefined();
        expect(db.lecturas).toHaveLength(0);
      },
    );
  });

  describe('listar', () => {
    it('vacío si no hay favoritos', async () => {
      await expect(servicio.listar('c1')).resolves.toEqual({ items: [] });
    });

    it('devuelve del más reciente al más antiguo solo servicioId, nombre, precio, duracionMin, negocioId, negocioNombre y aceptaReservas', async () => {
      db.sembrar('negocios/a', negocio({ nombre: 'Negocio A' }));
      db.sembrar(
        'negocios/b',
        negocio({ nombre: 'Negocio B', aceptaReservas: false }),
      );
      db.sembrar(
        'negocios/c',
        negocio({ nombre: 'Negocio C', tieneHorario: false }),
      );
      sembrarServicio('a', 's1', {
        nombre: 'Corte',
        precio: 150,
        duracionMin: 30,
      });
      sembrarServicio('b', 's2', {
        nombre: 'Barba',
        precio: 90,
        duracionMin: 20,
      });
      sembrarServicio('c', 's3', {
        nombre: 'Tinte',
        precio: 400,
        duracionMin: 60,
      });
      sembrarFavorito('c1', 'a', 's1', 1000);
      sembrarFavorito('c1', 'c', 's3', 3000);
      sembrarFavorito('c1', 'b', 's2', 2000);
      const { items } = await servicio.listar('c1');
      expect(items).toEqual([
        {
          servicioId: 's3',
          nombre: 'Tinte',
          precio: 400,
          duracionMin: 60,
          negocioId: 'c',
          negocioNombre: 'Negocio C',
          aceptaReservas: false,
        },
        {
          servicioId: 's2',
          nombre: 'Barba',
          precio: 90,
          duracionMin: 20,
          negocioId: 'b',
          negocioNombre: 'Negocio B',
          aceptaReservas: false,
        },
        {
          servicioId: 's1',
          nombre: 'Corte',
          precio: 150,
          duracionMin: 30,
          negocioId: 'a',
          negocioNombre: 'Negocio A',
          aceptaReservas: true,
        },
      ]);
      expect(JSON.stringify(items)).not.toMatch(
        /privado@negocio|4771112233|dueno-secreto|ubicacion|descripcion|Corte clásico/,
      );
    });

    it('omite servicios inactivos o inexistentes y negocios inexistentes, no visibles o desactivados sin borrar el favorito; reaparecen al volver a estar disponibles', async () => {
      sembrarCompleto('ok', 's1');
      sembrarCompleto('oculto', 's1');
      db.sembrar('negocios/oculto', negocio({ visible: false }));
      sembrarCompleto('desact', 's1');
      db.sembrar('negocios/desact', negocio({ activo: false }));
      sembrarCompleto('inactivo', 's1');
      sembrarServicio('inactivo', 's1', { activo: false });
      db.sembrar('negocios/sinserv', negocio());
      [
        ['ok', 's1'],
        ['oculto', 's1'],
        ['desact', 's1'],
        ['inactivo', 's1'],
        ['sinserv', 'fantasma'],
        ['fantasma', 's1'],
      ].forEach(([n, s], i) => sembrarFavorito('c1', n, s, 1000 + i));
      const ids = async () =>
        (await servicio.listar('c1')).items.map((i) => i.negocioId);
      expect(await ids()).toEqual(['ok']);
      expect(favoritosDe('c1')).toHaveLength(6);

      db.sembrar('negocios/oculto', negocio());
      sembrarServicio('inactivo', 's1', { activo: true });
      expect(await ids()).toEqual(['inactivo', 'oculto', 'ok']);
    });

    it('un servicio de otro negocio con el mismo id no se confunde', async () => {
      sembrarCompleto('a', 's1');
      sembrarServicio('a', 's1', { nombre: 'De A' });
      sembrarCompleto('b', 's1');
      sembrarServicio('b', 's1', { nombre: 'De B' });
      sembrarFavorito('c1', 'b', 's1', 1);
      const { items } = await servicio.listar('c1');
      expect(items.map((i) => [i.negocioId, i.nombre])).toEqual([
        ['b', 'De B'],
      ]);
    });

    it('RN-46: cada cliente solo ve los suyos', async () => {
      sembrarCompleto('a', 's1');
      sembrarCompleto('b', 's2');
      sembrarFavorito('c1', 'a', 's1', 1);
      sembrarFavorito('c2', 'b', 's2', 2);
      expect(
        (await servicio.listar('c1')).items.map((i) => i.servicioId),
      ).toEqual(['s1']);
      expect(
        (await servicio.listar('c2')).items.map((i) => i.servicioId),
      ).toEqual(['s2']);
      expect((await servicio.listar('c3')).items).toEqual([]);
    });

    it('sin N+1: todas las lecturas salen de un solo getAll (negocios sin repetir y servicios)', async () => {
      db.sembrar('negocios/a', negocio());
      db.sembrar('negocios/b', negocio());
      for (let i = 0; i < 5; i++) {
        sembrarServicio('a', `s${i}`);
        sembrarFavorito('c1', 'a', `s${i}`, i + 1);
      }
      sembrarServicio('b', 'x');
      sembrarFavorito('c1', 'b', 'x', 99);
      const original = db.getAll.bind(db);
      const tamanos: number[] = [];
      db.getAll = (async (...refs: Parameters<typeof db.getAll>) => {
        tamanos.push(refs.length);
        return original(...refs);
      }) as typeof db.getAll;
      const { items } = await servicio.listar('c1');
      expect(items).toHaveLength(6);
      expect(tamanos).toEqual([8]); // 2 negocios + 6 servicios
      expect(db.lecturas).toHaveLength(8); // nada fuera de getAll
    });

    it('no usa la colección de favoritos de negocios', async () => {
      sembrarCompleto('a', 's1');
      db.sembrar('usuarios/c1/favoritos/a', {
        negocioId: 'a',
        creadoEn: Timestamp.fromMillis(1),
      });
      expect((await servicio.listar('c1')).items).toEqual([]);
    });
  });

  describe('controlador', () => {
    it('es privado y solo para clientes (guard global + @SoloCliente)', () => {
      expect(
        Reflect.getMetadata(
          TIPO_CUENTA_REQUERIDO,
          FavoritosServiciosController,
        ),
      ).toBe('cliente');
      expect(
        Reflect.getMetadata(ES_PUBLICO, FavoritosServiciosController),
      ).toBeUndefined();
      for (const metodo of ['listar', 'agregar', 'quitar'] as const) {
        expect(
          Reflect.getMetadata(
            ES_PUBLICO,
            FavoritosServiciosController.prototype[metodo],
          ),
        ).toBeUndefined();
      }
    });

    it('usa el uid de la sesión, nunca otro dato', async () => {
      sembrarCompleto('n1', 's1');
      const controlador = new FavoritosServiciosController(servicio);
      const usuario = { uid: 'c9', tipo: 'cliente' } as never;
      await controlador.agregar(usuario, 'n1', 's1');
      expect(favoritosDe('c9')).toHaveLength(1);
      expect((await controlador.listar(usuario)).items).toHaveLength(1);
      await controlador.quitar(usuario, 'n1', 's1');
      expect(favoritosDe('c9')).toHaveLength(0);
    });
  });
});
