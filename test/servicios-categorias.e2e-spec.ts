import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

// HTTP, guards, ValidationPipe, controladores y servicios reales; Firestore en
// memoria. Categorías por servicio (HU-N28, HU-N31 a HU-N34, T18), BE#120.
describe('Categorías por servicio por HTTP (T18)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (token: string) => {
            if (token === 'invalido') throw new Error('token inválido');
            return {
              uid: token,
              tipo: token.startsWith('negocio') ? 'negocio' : 'cliente',
            };
          },
        }),
        firestore: () => db,
      })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: exceptionFactoryValidacion,
      }),
    );
    await app.init();
  });

  const IMAGENES = [{ id: 'img1', url: 'https://cdn.example/img1.jpg' }];
  const SERVICIO = {
    nombre: 'Corte',
    descripcion: 'Corte clásico',
    precio: 100,
    duracionMin: 30,
  };

  beforeEach(() => {
    db = new FirestoreEnMemoria();
    for (const [id, categoriaId, nombre, orden] of [
      ['corte-caballero', 'cabello-barba', 'Corte de caballero', 1],
      ['color-alaciado', 'cabello-barba', 'Color y alaciado', 2],
      ['yoga-pilates', 'fitness', 'Yoga y pilates', 1],
    ] as const) {
      db.sembrar(`categoriasServicio/${id}`, {
        categoriaId,
        nombre,
        orden,
        activo: true,
      });
    }
    db.sembrar('categoriasServicio/vieja', {
      categoriaId: 'cabello-barba',
      nombre: 'Vieja',
      orden: 9,
      activo: false,
    });
    db.sembrar('categorias/cabello-barba', {
      nombre: 'Cuidado del Cabello y Barba',
      orden: 1,
      activo: true,
    });
    for (const uid of ['negocio-1', 'negocio-2']) {
      db.sembrar(`negocios/${uid}`, {
        uidDueno: uid,
        nombre: `Negocio ${uid}`,
        descripcion: 'Descripción',
        categoriaId: 'cabello-barba',
        telefono: '4771234567',
        correoContacto: 'n@example.com',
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
      db.sembrar(`negocios/${uid}/servicios/srv1`, {
        ...SERVICIO,
        activo: true,
        tuvoReservas: false,
        imagenes: IMAGENES,
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const como = (token: string) => ({ Authorization: `Bearer ${token}` });
  const guardado = (uid = 'negocio-1', id = 'srv1') =>
    db.almacen.get(`negocios/${uid}/servicios/${id}`);

  describe('GET /categorias-servicio', () => {
    it('200 público (sin token) con el catálogo de la categoría, ordenado y solo { id, nombre, categoriaId, orden }', async () => {
      const r = await http()
        .get('/categorias-servicio?categoriaId=cabello-barba')
        .expect(200);
      expect(r.body).toEqual([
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

    it('sin categoriaId devuelve todas las activas', async () => {
      const r = await http().get('/categorias-servicio').expect(200);
      expect(r.body.map((c: { id: string }) => c.id)).toEqual([
        'corte-caballero',
        'yoga-pilates',
        'color-alaciado',
      ]);
    });

    it('404 con una categoría del negocio que no existe, en español', async () => {
      const r = await http()
        .get('/categorias-servicio?categoriaId=no-existe')
        .expect(404);
      expect(r.body.message).toMatch(/categoría/i);
    });

    it('GET /categorias no cambia: sigue siendo la categoría del negocio (D7)', async () => {
      db.almacen.delete('categorias/cabello-barba');
      const r = await http().get('/categorias').expect(200);
      expect(r.body).toHaveLength(5);
      expect(r.body[0]).toEqual({
        id: 'cabello-barba',
        nombre: 'Cuidado del Cabello y Barba',
        orden: 1,
        activo: true,
      });
      expect(Object.keys(r.body[0]).sort()).toEqual([
        'activo',
        'id',
        'nombre',
        'orden',
      ]);
    });
  });

  describe('POST y PUT /negocios/mio/servicios', () => {
    it('POST 201 con categoría del catálogo la guarda y la devuelve con nombre', async () => {
      const r = await http()
        .post('/negocios/mio/servicios')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, categoriaServicioId: 'corte-caballero' })
        .expect(201);
      expect(r.body.categoriaServicio).toEqual({
        id: 'corte-caballero',
        nombre: 'Corte de caballero',
      });
      expect(r.body.categoriaPersonalizada).toBeNull();
      expect(guardado('negocio-1', r.body.id)?.categoriaServicioId).toBe(
        'corte-caballero',
      );
    });

    it('PUT 200 asigna, devuelve el nombre y conserva las imágenes; null la quita', async () => {
      const r = await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, categoriaServicioId: 'color-alaciado' })
        .expect(200);
      expect(r.body.categoriaServicio).toEqual({
        id: 'color-alaciado',
        nombre: 'Color y alaciado',
      });
      expect(r.body.imagenes).toEqual(IMAGENES);
      expect(guardado()?.imagenes).toEqual(IMAGENES);

      const quitada = await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, categoriaServicioId: null })
        .expect(200);
      expect(quitada.body.categoriaServicio).toBeNull();
      expect(guardado()?.categoriaServicioId).toBeNull();
      expect(guardado()?.imagenes).toEqual(IMAGENES);
    });

    it.each([
      ['de otra categoría del negocio', 'yoga-pilates'],
      ['inexistente', 'fantasma'],
      ['inactiva', 'vieja'],
    ])('PUT 400 con una categoría %s y no escribe', async (_c, id) => {
      const antes = { ...guardado() };
      const r = await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, nombre: 'Cambiado', categoriaServicioId: id })
        .expect(400);
      expect(r.body.message).toMatch(/categoría/i);
      expect(guardado()).toEqual(antes);
    });

    it('PUT guarda una personalizada; 400 con ambas, con más de 40 caracteres o solo espacios', async () => {
      await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, categoriaPersonalizada: '  Novias ' })
        .expect(200)
        .expect((r) => {
          expect(r.body.categoriaPersonalizada).toBe('Novias');
          expect(r.body.categoriaServicio).toBeNull();
        });
      const antes = { ...guardado() };
      for (const cuerpo of [
        {
          categoriaServicioId: 'corte-caballero',
          categoriaPersonalizada: 'Otra',
        },
        { categoriaPersonalizada: 'a'.repeat(41) },
        { categoriaPersonalizada: '   ' },
      ]) {
        await http()
          .put('/negocios/mio/servicios/srv1')
          .set(como('negocio-1'))
          .send({ ...SERVICIO, ...cuerpo })
          .expect(400);
      }
      expect(guardado()).toEqual(antes);
    });

    it('POST 400 con ambas a la vez y no crea el servicio', async () => {
      await http()
        .post('/negocios/mio/servicios')
        .set(como('negocio-1'))
        .send({
          ...SERVICIO,
          categoriaServicioId: 'corte-caballero',
          categoriaPersonalizada: 'Novias',
        })
        .expect(400);
      expect(db.documentos('negocios/negocio-1/servicios')).toHaveLength(1);
    });

    it('401 sin token, 403 con cuenta de cliente y 404 con un servicio de otro negocio (RN-15)', async () => {
      const cuerpo = { ...SERVICIO, categoriaServicioId: 'corte-caballero' };
      await http().put('/negocios/mio/servicios/srv1').send(cuerpo).expect(401);
      await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('cliente-1'))
        .send(cuerpo)
        .expect(403);
      await http()
        .put('/negocios/mio/servicios/no-es-mio')
        .set(como('negocio-1'))
        .send(cuerpo)
        .expect(404);
      expect(guardado('negocio-2')?.categoriaServicioId).toBeUndefined();
    });
  });

  describe('Lecturas', () => {
    it('un servicio sin los campos devuelve null en las rutas del negocio y en las públicas', async () => {
      for (const ruta of [
        '/negocios/mio/servicios/srv1',
        '/negocios/negocio-1/servicios/srv1',
      ]) {
        const r = await http().get(ruta).set(como('negocio-1')).expect(200);
        expect(r.body.categoriaServicio).toBeNull();
        expect(r.body.categoriaPersonalizada).toBeNull();
        expect(r.body.imagenes).toEqual(IMAGENES);
      }
      const lista = await http()
        .get('/negocios/mio/servicios')
        .set(como('negocio-1'))
        .expect(200);
      expect(lista.body[0]).toMatchObject({
        categoriaServicio: null,
        categoriaPersonalizada: null,
      });
      const publica = await http()
        .get('/negocios/negocio-1/servicios')
        .expect(200);
      expect(publica.body[0]).toMatchObject({
        categoriaServicio: null,
        categoriaPersonalizada: null,
      });
    });

    it('las rutas públicas sin token traen la categoría solo de servicios activos de negocios visibles', async () => {
      db.sembrar('negocios/negocio-1/servicios/srv1', {
        ...SERVICIO,
        activo: true,
        categoriaServicioId: 'corte-caballero',
        categoriaPersonalizada: null,
      });
      db.sembrar('negocios/negocio-1/servicios/srv2', {
        ...SERVICIO,
        nombre: 'Peinado',
        activo: true,
        categoriaServicioId: null,
        categoriaPersonalizada: 'Novias',
      });
      db.sembrar('negocios/negocio-1/servicios/srv3', {
        ...SERVICIO,
        nombre: 'Apagado',
        activo: false,
        categoriaServicioId: 'corte-caballero',
      });
      const lista = await http()
        .get('/negocios/negocio-1/servicios')
        .expect(200);
      expect(lista.body.map((s: { id: string }) => s.id)).toEqual([
        'srv1',
        'srv2',
      ]);
      expect(lista.body[0].categoriaServicio).toEqual({
        id: 'corte-caballero',
        nombre: 'Corte de caballero',
      });
      expect(lista.body[1].categoriaPersonalizada).toBe('Novias');
      const detalle = await http()
        .get('/negocios/negocio-1/servicios/srv1')
        .expect(200);
      expect(detalle.body.categoriaServicio.nombre).toBe('Corte de caballero');
      expect(detalle.body.descripcion).toBe('Corte clásico');
      await http().get('/negocios/negocio-1/servicios/srv3').expect(404);

      db.sembrar('negocios/negocio-1', {
        ...db.almacen.get('negocios/negocio-1'),
        visible: false,
      });
      await http().get('/negocios/negocio-1/servicios').expect(404);
      await http().get('/negocios/negocio-1/servicios/srv1').expect(404);
    });
  });

  describe('Búsqueda global', () => {
    it('la categoría personalizada no entra en palabrasClave del negocio (MVP-14 no cambia)', async () => {
      const antes = [...(db.almacen.get('negocio-1')?.palabrasClave ?? [])];
      await http()
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({ ...SERVICIO, categoriaPersonalizada: 'Novias' })
        .expect(200);
      const palabras: string[] =
        db.almacen.get('negocios/negocio-1')?.palabrasClave ?? [];
      expect(palabras).toContain('corte');
      expect(palabras).not.toContain('novias');
      expect(antes).toEqual([]);
    });
  });
});
