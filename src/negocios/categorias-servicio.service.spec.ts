import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import {
  CATEGORIAS_SERVICIO_INICIALES,
  MAX_CATEGORIA_PERSONALIZADA,
} from './categorias-servicio.util.js';
import { CATEGORIAS_INICIALES, NegociosService } from './negocios.service.js';

const NEGOCIO: UsuarioAutenticado = { uid: 'n1', tipo: 'negocio' };
const IMAGENES = [{ id: 'img1', url: 'https://cdn.example/img1.jpg' }];

const SERVICIO_BASE = {
  nombre: 'Corte',
  descripcion: 'Corte clásico',
  precio: 100,
  duracionMin: 30,
};

function preparar() {
  const db = new FirestoreEnMemoria();
  db.sembrar('categoriasServicio/corte-caballero', {
    categoriaId: 'cabello-barba',
    nombre: 'Corte de caballero',
    orden: 1,
    activo: true,
  });
  db.sembrar('categoriasServicio/color-alaciado', {
    categoriaId: 'cabello-barba',
    nombre: 'Color y alaciado',
    orden: 2,
    activo: true,
  });
  db.sembrar('categoriasServicio/yoga-pilates', {
    categoriaId: 'fitness',
    nombre: 'Yoga y pilates',
    orden: 1,
    activo: true,
  });
  db.sembrar('categoriasServicio/vieja', {
    categoriaId: 'cabello-barba',
    nombre: 'Vieja',
    orden: 3,
    activo: false,
  });
  db.sembrar('negocios/n1', {
    uidDueno: 'n1',
    nombre: 'Barbería',
    descripcion: 'La mejor',
    categoriaId: 'cabello-barba',
    telefono: '4771234567',
    correoContacto: 'b@example.com',
    direccion: {
      calle: 'Calle 1',
      numeroExterior: '1',
      colonia: 'Centro',
      codigoPostal: '37000',
      municipio: 'León',
      estado: 'Guanajuato',
    },
    activo: true,
    visible: true,
    perfilCompleto: true,
    serviciosActivos: 1,
    palabrasClave: [],
  });
  // Servicio anterior a la función: sin los campos de categoría (sin migración).
  db.sembrar('negocios/n1/servicios/viejo', {
    ...SERVICIO_BASE,
    activo: true,
    tuvoReservas: false,
    imagenes: IMAGENES,
  });
  db.sembrar('negocios/n2', { activo: true, visible: true });
  db.sembrar('negocios/n2/servicios/ajeno', {
    ...SERVICIO_BASE,
    activo: true,
  });
  const servicio = new NegociosService({
    firestore: () => db,
  } as unknown as FirebaseService);
  return { db, servicio };
}

const servicioDe = (db: FirestoreEnMemoria, id = 'viejo') =>
  db.almacen.get(`negocios/n1/servicios/${id}`);
const actualizar = (
  servicio: NegociosService,
  extra: Record<string, unknown>,
  id = 'viejo',
) =>
  servicio.actualizarServicioMio(NEGOCIO, id, {
    ...SERVICIO_BASE,
    ...extra,
  } as never);
const crear = (servicio: NegociosService, extra: Record<string, unknown>) =>
  servicio.crearServicio(NEGOCIO, { ...SERVICIO_BASE, ...extra } as never);

describe('Catálogo inicial de categorías de servicio (T18)', () => {
  it('cada categoría del negocio tiene de 3 a 5 categorías de servicio, con ids únicos y orden consecutivo', () => {
    const ids = new Set<string>();
    for (const categoria of CATEGORIAS_INICIALES) {
      const propias = CATEGORIAS_SERVICIO_INICIALES.filter(
        (c) => c.categoriaId === categoria.id,
      );
      expect(propias.length).toBeGreaterThanOrEqual(3);
      expect(propias.length).toBeLessThanOrEqual(5);
      expect(propias.map((c) => c.orden)).toEqual(
        propias.map((_, indice) => indice + 1),
      );
    }
    for (const c of CATEGORIAS_SERVICIO_INICIALES) {
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      expect(c.activo).toBe(true);
      expect(CATEGORIAS_INICIALES.some((n) => n.id === c.categoriaId)).toBe(
        true,
      );
    }
  });
});

describe('GET /categorias-servicio (listarCategoriasServicio)', () => {
  it('devuelve solo las activas de la categoría pedida, ordenadas y sin campos internos', async () => {
    const { servicio } = preparar();
    expect(await servicio.listarCategoriasServicio('cabello-barba')).toEqual([
      {
        id: 'corte-caballero',
        nombre: 'Corte de caballero',
        categoriaId: 'cabello-barba',
        orden: 1,
      },
      {
        id: 'color-alaciado',
        nombre: 'Color y alaciado',
        categoriaId: 'cabello-barba',
        orden: 2,
      },
    ]);
  });

  it('sin categoriaId devuelve todas las activas ordenadas', async () => {
    const { servicio } = preparar();
    const lista = await servicio.listarCategoriasServicio();
    expect(lista.map((c) => c.id)).toEqual([
      'corte-caballero',
      'yoga-pilates',
      'color-alaciado',
    ]);
  });

  it('una categoría del negocio inexistente responde 404 en español', async () => {
    const { servicio } = preparar();
    await expect(
      servicio.listarCategoriasServicio('no-existe'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      servicio.listarCategoriasServicio('no-existe'),
    ).rejects.toThrow(/categoría/i);
  });

  it('con el catálogo vacío lo siembra una sola vez (mismo mecanismo que categorias)', async () => {
    const db = new FirestoreEnMemoria();
    const servicio = new NegociosService({
      firestore: () => db,
    } as unknown as FirebaseService);
    const lista = await servicio.listarCategoriasServicio('fitness');
    const esperadas = CATEGORIAS_SERVICIO_INICIALES.filter(
      (c) => c.categoriaId === 'fitness',
    );
    expect(lista.map((c) => c.id)).toEqual(esperadas.map((c) => c.id));
    expect(db.documentos('categoriasServicio')).toHaveLength(
      CATEGORIAS_SERVICIO_INICIALES.length,
    );
  });
});

describe('crearServicio con categoría', () => {
  it('guarda la categoría del catálogo y devuelve id y nombre (nombre del catálogo, no copiado)', async () => {
    const { db, servicio } = preparar();
    const r = await crear(servicio, { categoriaServicioId: 'corte-caballero' });
    expect(r.categoriaServicio).toEqual({
      id: 'corte-caballero',
      nombre: 'Corte de caballero',
    });
    expect(r.categoriaPersonalizada).toBeNull();
    const guardado = servicioDe(db, r.id);
    expect(guardado?.categoriaServicioId).toBe('corte-caballero');
    expect(guardado?.categoriaPersonalizada).toBeNull();
    expect(guardado).not.toHaveProperty('categoriaServicio');
  });

  it('guarda una categoría personalizada recortada y no toca el catálogo', async () => {
    const { db, servicio } = preparar();
    const antes = db.documentos('categoriasServicio').length;
    const r = await crear(servicio, { categoriaPersonalizada: 'Novias' });
    expect(r.categoriaServicio).toBeNull();
    expect(r.categoriaPersonalizada).toBe('Novias');
    expect(servicioDe(db, r.id)?.categoriaServicioId).toBeNull();
    expect(db.documentos('categoriasServicio')).toHaveLength(antes);
  });

  it('sin los campos el servicio es válido y los lee como null', async () => {
    const { servicio } = preparar();
    const r = await crear(servicio, {});
    expect(r.categoriaServicio).toBeNull();
    expect(r.categoriaPersonalizada).toBeNull();
  });

  it.each([
    ['de otra categoría del negocio', 'yoga-pilates', /no pertenece/i],
    ['inexistente', 'fantasma', /no existe/i],
    ['inactiva', 'vieja', /no existe|inactiva|no está disponible/i],
  ])(
    'una categoría %s responde 400 y no escribe nada',
    async (_caso, categoriaServicioId, mensaje) => {
      const { db, servicio } = preparar();
      const antes = db.documentos('negocios/n1/servicios').length;
      const error = await crear(servicio, { categoriaServicioId }).catch(
        (e) => e,
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toMatch(mensaje);
      expect(error.message).not.toContain('categoriasServicio/');
      expect(db.documentos('negocios/n1/servicios')).toHaveLength(antes);
    },
  );

  it('categoría de catálogo y personalizada a la vez responde 400 y no escribe', async () => {
    const { db, servicio } = preparar();
    const antes = db.documentos('negocios/n1/servicios').length;
    await expect(
      crear(servicio, {
        categoriaServicioId: 'corte-caballero',
        categoriaPersonalizada: 'Novias',
      }),
    ).rejects.toThrow(/excluyentes|a la vez/i);
    expect(db.documentos('negocios/n1/servicios')).toHaveLength(antes);
  });

  it('categoriaServicioId con un valor y personalizada null sí es válido', async () => {
    const { servicio } = preparar();
    const r = await crear(servicio, {
      categoriaServicioId: 'corte-caballero',
      categoriaPersonalizada: null,
    });
    expect(r.categoriaServicio?.id).toBe('corte-caballero');
  });
});

describe('actualizarServicioMio con categoría', () => {
  it('asigna una categoría válida, la devuelve con su nombre y CONSERVA las imágenes (update, no set)', async () => {
    const { db, servicio } = preparar();
    const r = await actualizar(servicio, {
      categoriaServicioId: 'color-alaciado',
    });
    expect(r.categoriaServicio).toEqual({
      id: 'color-alaciado',
      nombre: 'Color y alaciado',
    });
    expect(r.imagenes).toEqual(IMAGENES);
    const guardado = servicioDe(db);
    expect(guardado?.categoriaServicioId).toBe('color-alaciado');
    expect(guardado?.imagenes).toEqual(IMAGENES);
    expect(guardado?.tuvoReservas).toBe(false);
  });

  it('ausente = no cambia; null = la quita', async () => {
    const { db, servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'color-alaciado' });
    const sinCambio = await actualizar(servicio, { nombre: 'Corte 2' });
    expect(sinCambio.categoriaServicio?.id).toBe('color-alaciado');
    expect(servicioDe(db)?.categoriaServicioId).toBe('color-alaciado');

    const quitada = await actualizar(servicio, { categoriaServicioId: null });
    expect(quitada.categoriaServicio).toBeNull();
    expect(servicioDe(db)?.categoriaServicioId).toBeNull();
    expect(servicioDe(db)?.imagenes).toEqual(IMAGENES);
  });

  it('personalizada: se guarda, se conserva si falta y null la quita', async () => {
    const { db, servicio } = preparar();
    const r = await actualizar(servicio, { categoriaPersonalizada: 'Novias' });
    expect(r.categoriaPersonalizada).toBe('Novias');
    const igual = await actualizar(servicio, {});
    expect(igual.categoriaPersonalizada).toBe('Novias');
    const quitada = await actualizar(servicio, {
      categoriaPersonalizada: null,
    });
    expect(quitada.categoriaPersonalizada).toBeNull();
    expect(servicioDe(db)?.categoriaPersonalizada).toBeNull();
  });

  it.each([
    ['de otra categoría del negocio', 'yoga-pilates'],
    ['inexistente', 'fantasma'],
    ['inactiva', 'vieja'],
  ])('una categoría %s responde 400 y no escribe', async (_caso, id) => {
    const { db, servicio } = preparar();
    const antes = { ...servicioDe(db) };
    await expect(
      actualizar(servicio, { nombre: 'Nuevo', categoriaServicioId: id }),
    ).rejects.toThrow(BadRequestException);
    expect(servicioDe(db)).toEqual(antes);
  });

  it('ambos campos con valor, o que el resultado deje los dos, responde 400 y no escribe', async () => {
    const { db, servicio } = preparar();
    await expect(
      actualizar(servicio, {
        categoriaServicioId: 'corte-caballero',
        categoriaPersonalizada: 'Novias',
      }),
    ).rejects.toThrow(BadRequestException);

    // El servicio ya tiene una personalizada: asignar una de catálogo sin
    // quitar la otra dejaría las dos.
    await actualizar(servicio, { categoriaPersonalizada: 'Novias' });
    const antes = { ...servicioDe(db) };
    await expect(
      actualizar(servicio, { categoriaServicioId: 'corte-caballero' }),
    ).rejects.toThrow(/excluyentes|a la vez/i);
    expect(servicioDe(db)).toEqual(antes);
    // Cambiar de una a otra es posible quitando explícitamente la anterior.
    const r = await actualizar(servicio, {
      categoriaServicioId: 'corte-caballero',
      categoriaPersonalizada: null,
    });
    expect(r.categoriaServicio?.id).toBe('corte-caballero');
    expect(r.categoriaPersonalizada).toBeNull();
  });

  it('un servicio de otro negocio responde 404 y no se toca (RN-15)', async () => {
    const { db, servicio } = preparar();
    const antes = { ...db.almacen.get('negocios/n2/servicios/ajeno') };
    await expect(
      actualizar(servicio, { categoriaServicioId: 'corte-caballero' }, 'ajeno'),
    ).rejects.toThrow(NotFoundException);
    expect(db.almacen.get('negocios/n2/servicios/ajeno')).toEqual(antes);
  });

  it('el límite de la personalizada es MAX_CATEGORIA_PERSONALIZADA', () => {
    expect(MAX_CATEGORIA_PERSONALIZADA).toBe(40);
  });
});

describe('Lecturas con categoría', () => {
  it('un servicio anterior sin los campos se lee con null en todas las rutas del negocio', async () => {
    const { servicio } = preparar();
    const uno = await servicio.obtenerServicioMio(NEGOCIO, 'viejo');
    expect(uno.categoriaServicio).toBeNull();
    expect(uno.categoriaPersonalizada).toBeNull();
    const [de] = await servicio.listarMisServicios(NEGOCIO);
    expect(de.categoriaServicio).toBeNull();
    expect(de.categoriaPersonalizada).toBeNull();
    const estado = await servicio.cambiarEstadoServicio(NEGOCIO, 'viejo', {
      activo: true,
    });
    expect(estado.categoriaServicio).toBeNull();
    expect(estado.categoriaPersonalizada).toBeNull();
    expect(estado.imagenes).toEqual(IMAGENES);
  });

  it('el nombre sale del catálogo al leer: renombrar la categoría cambia lo que se ve', async () => {
    const { db, servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'corte-caballero' });
    db.sembrar('categoriasServicio/corte-caballero', {
      categoriaId: 'cabello-barba',
      nombre: 'Corte para él',
      orden: 1,
      activo: true,
    });
    const uno = await servicio.obtenerServicioMio(NEGOCIO, 'viejo');
    expect(uno.categoriaServicio).toEqual({
      id: 'corte-caballero',
      nombre: 'Corte para él',
    });
    const [lista] = await servicio.listarMisServicios(NEGOCIO);
    expect(lista.categoriaServicio?.nombre).toBe('Corte para él');
    const publico = await servicio.obtenerDetalleServicioPublico('n1', 'viejo');
    expect(publico.categoriaServicio?.nombre).toBe('Corte para él');
  });

  it('cambiarEstadoServicio devuelve la categoría del servicio', async () => {
    const { servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'corte-caballero' });
    const r = await servicio.cambiarEstadoServicio(NEGOCIO, 'viejo', {
      activo: false,
    });
    expect(r.categoriaServicio?.id).toBe('corte-caballero');
  });

  it('las rutas públicas devuelven categoriaServicio y categoriaPersonalizada solo de servicios activos de negocios visibles', async () => {
    const { db, servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'corte-caballero' });
    db.sembrar('negocios/n1/servicios/novias', {
      ...SERVICIO_BASE,
      nombre: 'Peinado',
      activo: true,
      categoriaServicioId: null,
      categoriaPersonalizada: 'Novias',
    });
    db.sembrar('negocios/n1/servicios/apagado', {
      ...SERVICIO_BASE,
      nombre: 'Apagado',
      activo: false,
      categoriaServicioId: 'corte-caballero',
    });

    const lista = await servicio.listarServiciosPublicos('n1');
    expect(lista.map((s) => s.id).sort()).toEqual(['novias', 'viejo']);
    const viejo = lista.find((s) => s.id === 'viejo');
    expect(viejo?.categoriaServicio).toEqual({
      id: 'corte-caballero',
      nombre: 'Corte de caballero',
    });
    expect(viejo?.categoriaPersonalizada).toBeNull();
    expect(viejo?.imagenes).toEqual(IMAGENES);
    const novias = lista.find((s) => s.id === 'novias');
    expect(novias?.categoriaServicio).toBeNull();
    expect(novias?.categoriaPersonalizada).toBe('Novias');

    const detalle = await servicio.obtenerDetalleServicioPublico(
      'n1',
      'novias',
    );
    expect(detalle.categoriaPersonalizada).toBe('Novias');
    await expect(
      servicio.obtenerDetalleServicioPublico('n1', 'apagado'),
    ).rejects.toThrow(NotFoundException);

    db.sembrar('negocios/n1', {
      ...db.almacen.get('negocios/n1'),
      visible: false,
    });
    await expect(servicio.listarServiciosPublicos('n1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('Cambiar la categoría del negocio (PUT /negocios/mio)', () => {
  it('al cambiar de categoría quita categoriaServicioId de sus servicios y conserva la personalizada', async () => {
    const { db, servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'corte-caballero' });
    db.sembrar('negocios/n1/servicios/novias', {
      ...SERVICIO_BASE,
      activo: true,
      categoriaServicioId: null,
      categoriaPersonalizada: 'Novias',
    });
    db.sembrar('negocios/n1/servicios/otro', {
      ...SERVICIO_BASE,
      activo: false,
      categoriaServicioId: 'color-alaciado',
      categoriaPersonalizada: null,
    });
    db.sembrar('categorias/fitness', {
      nombre: 'Fitness y Acondicionamiento Físico',
      orden: 4,
      activo: true,
    });

    await servicio.actualizarPerfilMio(NEGOCIO, { categoriaId: 'fitness' });

    expect(db.almacen.get('negocios/n1')?.categoriaId).toBe('fitness');
    expect(servicioDe(db, 'viejo')?.categoriaServicioId).toBeNull();
    expect(servicioDe(db, 'viejo')?.imagenes).toEqual(IMAGENES);
    expect(servicioDe(db, 'otro')?.categoriaServicioId).toBeNull();
    expect(servicioDe(db, 'novias')?.categoriaPersonalizada).toBe('Novias');
  });

  it('si la categoría no cambia, los servicios conservan la suya', async () => {
    const { db, servicio } = preparar();
    await actualizar(servicio, { categoriaServicioId: 'corte-caballero' });
    db.sembrar('categorias/cabello-barba', {
      nombre: 'Cuidado del Cabello y Barba',
      orden: 1,
      activo: true,
    });
    await servicio.actualizarPerfilMio(NEGOCIO, {
      categoriaId: 'cabello-barba',
      nombre: 'Otro nombre',
    });
    expect(servicioDe(db)?.categoriaServicioId).toBe('corte-caballero');
  });
});
