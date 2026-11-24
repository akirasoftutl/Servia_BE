import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { MAX_FOTO_BYTES } from '../src/comun/imagenes/fotos-imagen.util.js';
import { SupabaseService } from '../src/comun/supabase/supabase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { MAX_IMAGENES_SERVICIO } from '../src/negocios/imagenes-servicio.util.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';
import {
  jpegValido,
  pngValido,
  StorageFalso,
  webpValido,
} from './storage-falso.js';

// HTTP, guards, multer, ValidationPipe, controlador y servicios reales;
// Firestore en memoria y Supabase simulado (sin credenciales reales).
// HU-N27 (negocio sube imágenes de un servicio) y HU-C32 (cliente las ve), BE#114.
describe('Imágenes de cada servicio por HTTP (HU-N27, HU-C32, T18)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  const storage = new StorageFalso();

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
      .overrideProvider(SupabaseService)
      .useValue(storage)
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

  const RESERVA = {
    negocioId: 'negocio-1',
    clienteId: 'c1',
    servicio: { id: 'srv1', nombre: 'Corte', precio: 100, duracionMin: 30 },
    estado: 'pendiente',
  };

  beforeEach(() => {
    db = new FirestoreEnMemoria();
    storage.archivos.clear();
    storage.eliminados.length = 0;
    storage.configurado = true;
    for (const uid of ['negocio-1', 'negocio-2']) {
      db.sembrar(`negocios/${uid}`, {
        uidDueno: uid,
        nombre: `Negocio ${uid}`,
        activo: true,
        visible: true,
        perfilCompleto: true,
        serviciosActivos: 1,
        palabrasClave: [],
      });
      db.sembrar(`negocios/${uid}/servicios/srv1`, {
        nombre: 'Corte',
        descripcion: 'Corte clásico',
        precio: 100,
        duracionMin: 30,
        activo: true,
        tuvoReservas: false,
      });
    }
    db.sembrar('reservas/r1', RESERVA);
  });

  afterAll(async () => {
    await app.close();
  });

  const como = (token: string) => ({ Authorization: `Bearer ${token}` });
  const rutaImagenes = (servicioId = 'srv1') =>
    `/negocios/mio/servicios/${servicioId}/imagenes`;
  const subir = (
    token: string,
    contenido: Buffer = jpegValido(),
    servicioId = 'srv1',
    nombre = 'foto.jpg',
  ) =>
    request(app.getHttpServer())
      .post(rutaImagenes(servicioId))
      .set(como(token))
      .attach('archivo', contenido, {
        filename: nombre,
        contentType: 'image/jpeg',
      });
  const quitar = (token: string, imagenId: string, servicioId = 'srv1') =>
    request(app.getHttpServer())
      .delete(`${rutaImagenes(servicioId)}/${imagenId}`)
      .set(como(token));
  const guardadas = (negocio = 'negocio-1', servicio = 'srv1') =>
    db.almacen.get(`negocios/${negocio}/servicios/${servicio}`)?.imagenes;

  describe('POST /negocios/mio/servicios/:servicioId/imagenes', () => {
    it('201 con { id, url } pública, anota el servicio y guarda el archivo en la ruta del servicio', async () => {
      const r = await subir('negocio-1').expect(201);

      expect(Object.keys(r.body).sort()).toEqual(['id', 'url']);
      expect(r.body.url).toContain('/storage/v1/object/public/');
      expect(guardadas()).toEqual([r.body]);
      expect([...storage.archivos.keys()]).toEqual([
        `negocios/negocio-1/servicios/srv1/${r.body.id}.jpg`,
      ]);
    });

    it('sube hasta 3 (JPEG, PNG y WebP) y la cuarta responde 409 sin escribir nada', async () => {
      await subir('negocio-1', jpegValido()).expect(201);
      await subir('negocio-1', pngValido(), 'srv1', 'x.jpg').expect(201);
      await subir('negocio-1', webpValido(), 'srv1', 'x.png').expect(201);
      const antes = structuredClone(
        db.almacen.get('negocios/negocio-1/servicios/srv1'),
      );
      storage.eliminados.length = 0;

      const r = await subir('negocio-1').expect(409);

      expect(MAX_IMAGENES_SERVICIO).toBe(3);
      expect(r.body.message).toBe(
        'El servicio ya tiene 3 imágenes. Elimina una antes de subir otra.',
      );
      expect(db.almacen.get('negocios/negocio-1/servicios/srv1')).toEqual(
        antes,
      );
      expect(storage.archivos.size).toBe(3);
      expect(storage.eliminados).toEqual([]);
    });

    it('subidas simultáneas por HTTP no superan el tope', async () => {
      const resultados = await Promise.all(
        Array.from({ length: 5 }, () => subir('negocio-1')),
      );

      expect(resultados.filter((r) => r.status === 201)).toHaveLength(3);
      expect(resultados.filter((r) => r.status === 409)).toHaveLength(2);
      expect(guardadas()).toHaveLength(3);
      expect(storage.archivos.size).toBe(3);
    });

    it('400 con un PDF renombrado .jpg, sin escribir nada', async () => {
      const r = await subir(
        'negocio-1',
        Buffer.from('%PDF-1.7 no soy una imagen'),
      ).expect(400);

      expect(r.body.message).toBe(
        'El archivo debe ser una imagen JPEG, PNG o WebP válida.',
      );
      expect(storage.archivos.size).toBe(0);
      expect(guardadas()).toBeUndefined();
    });

    it('413 con más de 5 MB, en español y sin escribir nada', async () => {
      const grande = Buffer.concat([
        jpegValido(),
        Buffer.alloc(MAX_FOTO_BYTES),
      ]);
      const r = await subir('negocio-1', grande).expect(413);

      expect(r.body.message).toBe('La foto supera el tamaño máximo de 5 MB.');
      expect(storage.archivos.size).toBe(0);
      expect(guardadas()).toBeUndefined();
    });

    it('400 sin archivo', async () => {
      const r = await request(app.getHttpServer())
        .post(rutaImagenes())
        .set(como('negocio-1'))
        .field('otro', 'valor')
        .expect(400);

      expect(r.body.message).toBe(
        'Falta el archivo de la foto (campo "archivo").',
      );
    });

    it('404 si el servicio no existe y 404 si es de otro negocio (RN-15); el ajeno no cambia', async () => {
      const r = await subir('negocio-1', jpegValido(), 'no-existe').expect(404);
      expect(r.body.message).toBe('El servicio no existe en este negocio.');

      db.sembrar('negocios/negocio-2/servicios/solo-del-2', {
        nombre: 'Otro',
        activo: true,
      });
      await subir('negocio-1', jpegValido(), 'solo-del-2').expect(404);

      expect(guardadas('negocio-2', 'solo-del-2')).toBeUndefined();
      expect(storage.archivos.size).toBe(0);
    });

    it('el uid del cuerpo o de la URL no cambia el negocio destino', async () => {
      const r = await request(app.getHttpServer())
        .post(`${rutaImagenes()}?uid=negocio-2`)
        .set(como('negocio-1'))
        .field('uid', 'negocio-2')
        .attach('archivo', jpegValido(), 'foto.jpg')
        .expect(201);

      expect(guardadas('negocio-2')).toBeUndefined();
      expect(guardadas('negocio-1')).toEqual([r.body]);
    });

    it('un servicio inactivo admite imágenes (por confirmar con el PO)', async () => {
      db.almacen.get('negocios/negocio-1/servicios/srv1')!.activo = false;
      await subir('negocio-1').expect(201);
    });

    it('401 sin token o inválido; 403 a un cliente y a un negocio desactivado; nada se escribe', async () => {
      await request(app.getHttpServer())
        .post(rutaImagenes())
        .attach('archivo', jpegValido(), 'foto.jpg')
        .expect(401);
      await subir('invalido').expect(401);
      await subir('cliente-1').expect(403);

      db.almacen.get('negocios/negocio-1')!.activo = false;
      await subir('negocio-1').expect(403);

      expect(storage.archivos.size).toBe(0);
      expect(guardadas()).toBeUndefined();
    });

    it('503 sin Supabase configurado y el servicio no cambia', async () => {
      storage.configurado = false;
      const r = await subir('negocio-1').expect(503);

      expect(r.body.message).toBe(
        'Supabase Storage no está configurado en el servidor.',
      );
      expect(storage.archivos.size).toBe(0);
      expect(guardadas()).toBeUndefined();
    });
  });

  describe('DELETE /negocios/mio/servicios/:servicioId/imagenes/:imagenId', () => {
    it('204, quita la imagen del servicio y borra el archivo', async () => {
      const a = await subir('negocio-1').expect(201);
      const b = await subir('negocio-1', pngValido()).expect(201);

      await quitar('negocio-1', a.body.id).expect(204);

      expect(guardadas()).toEqual([b.body]);
      expect([...storage.archivos.keys()]).toEqual([
        `negocios/negocio-1/servicios/srv1/${b.body.id}.png`,
      ]);
    });

    it('404 si la imagen no existe, si el servicio no existe o si son de otro negocio', async () => {
      const ajena = await subir('negocio-2').expect(201);
      const propia = await subir('negocio-1').expect(201);

      await quitar('negocio-1', 'no-existe').expect(404);
      await quitar('negocio-1', propia.body.id, 'no-existe').expect(404);
      // La imagen es de negocio-2: con el token de negocio-1 no existe (RN-15).
      await quitar('negocio-1', ajena.body.id).expect(404);

      expect(guardadas('negocio-2')).toEqual([ajena.body]);
      expect(guardadas('negocio-1')).toEqual([propia.body]);
      expect(storage.archivos.size).toBe(2);
    });

    it('401 sin token, 403 a un cliente y 503 sin Supabase', async () => {
      const a = await subir('negocio-1').expect(201);

      await request(app.getHttpServer())
        .delete(`${rutaImagenes()}/${a.body.id}`)
        .expect(401);
      await quitar('cliente-1', a.body.id).expect(403);
      storage.configurado = false;
      await quitar('negocio-1', a.body.id).expect(503);

      expect(guardadas()).toEqual([a.body]);
      expect(storage.archivos.size).toBe(1);
    });
  });

  describe('lectura del servicio', () => {
    it('las rutas propias devuelven imagenes: [] sin imágenes y las { id, url } con ellas', async () => {
      const antes = await request(app.getHttpServer())
        .get('/negocios/mio/servicios')
        .set(como('negocio-1'))
        .expect(200);
      expect(antes.body[0].imagenes).toEqual([]);
      const detalleAntes = await request(app.getHttpServer())
        .get('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .expect(200);
      expect(detalleAntes.body.imagenes).toEqual([]);

      const a = await subir('negocio-1').expect(201);
      const b = await subir('negocio-1', pngValido()).expect(201);

      const lista = await request(app.getHttpServer())
        .get('/negocios/mio/servicios')
        .set(como('negocio-1'))
        .expect(200);
      expect(lista.body[0].imagenes).toEqual([a.body, b.body]);
      const detalle = await request(app.getHttpServer())
        .get('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .expect(200);
      expect(detalle.body.imagenes).toEqual([a.body, b.body]);
      // Los campos anteriores siguen igual (contrato aditivo).
      expect(detalle.body).toMatchObject({
        id: 'srv1',
        nombre: 'Corte',
        descripcion: 'Corte clásico',
        precio: 100,
        duracionMin: 30,
        activo: true,
        tuvoReservas: false,
      });
    });

    it('editar el servicio (PUT) conserva las imágenes y las devuelve', async () => {
      const a = await subir('negocio-1').expect(201);

      const r = await request(app.getHttpServer())
        .put('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .send({
          nombre: 'Corte nuevo',
          descripcion: 'Corte clásico',
          precio: 120,
          duracionMin: 30,
        })
        .expect(200);

      expect(r.body.imagenes).toEqual([a.body]);
      expect(guardadas()).toEqual([a.body]);
    });

    it('las rutas públicas devuelven imagenes (lista y detalle) sin token, [] si no hay', async () => {
      const sin = await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios')
        .expect(200);
      expect(sin.body).toEqual([
        {
          id: 'srv1',
          nombre: 'Corte',
          precio: 100,
          duracionMin: 30,
          imagenes: [],
          // Aditivo (BE#120): sin categoría se lee como null.
          categoriaServicio: null,
          categoriaPersonalizada: null,
        },
      ]);

      const a = await subir('negocio-1').expect(201);
      const b = await subir('negocio-1', pngValido()).expect(201);

      const lista = await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios')
        .expect(200);
      expect(lista.body[0].imagenes).toEqual([a.body, b.body]);
      const detalle = await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios/srv1')
        .expect(200);
      expect(detalle.body).toEqual({
        id: 'srv1',
        nombre: 'Corte',
        descripcion: 'Corte clásico',
        precio: 100,
        duracionMin: 30,
        imagenes: [a.body, b.body],
        categoriaServicio: null,
        categoriaPersonalizada: null,
      });
    });

    it('lo público sigue mostrando solo servicios activos de negocios visibles (RN-11, RN-16, RN-21)', async () => {
      await subir('negocio-1').expect(201);
      db.almacen.get('negocios/negocio-1/servicios/srv1')!.activo = false;
      await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios/srv1')
        .expect(404);
      expect(
        (
          await request(app.getHttpServer()).get(
            '/negocios/negocio-1/servicios',
          )
        ).body,
      ).toEqual([]);

      db.almacen.get('negocios/negocio-1/servicios/srv1')!.activo = true;
      db.almacen.get('negocios/negocio-1')!.visible = false;
      await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios/srv1')
        .expect(404);
    });

    it('un servicio sin el campo imagenes (anterior a esta función) se lee como []', async () => {
      expect(guardadas()).toBeUndefined();
      const r = await request(app.getHttpServer())
        .get('/negocios/negocio-1/servicios/srv1')
        .expect(200);
      expect(r.body.imagenes).toEqual([]);
    });
  });

  describe('eliminar el servicio (DELETE /negocios/mio/servicios/:id)', () => {
    it('sin reservas borra el servicio y todos sus archivos, y ningún otro', async () => {
      await subir('negocio-1').expect(201);
      await subir('negocio-1', pngValido()).expect(201);
      const ajena = await subir('negocio-2').expect(201);

      await request(app.getHttpServer())
        .delete('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .expect(204);

      expect(db.almacen.has('negocios/negocio-1/servicios/srv1')).toBe(false);
      expect([...storage.archivos.keys()]).toEqual([
        `negocios/negocio-2/servicios/srv1/${ajena.body.id}.jpg`,
      ]);
    });

    it('con reservas responde 409 y conserva servicio, imágenes y archivos (D6)', async () => {
      const a = await subir('negocio-1').expect(201);
      db.almacen.get('negocios/negocio-1/servicios/srv1')!.tuvoReservas = true;

      await request(app.getHttpServer())
        .delete('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .expect(409);

      expect(guardadas()).toEqual([a.body]);
      expect(storage.archivos.size).toBe(1);
      expect(storage.eliminados).toEqual([]);
    });

    it('desactivar el servicio no borra nada (RN-24)', async () => {
      const a = await subir('negocio-1').expect(201);

      await request(app.getHttpServer())
        .patch('/negocios/mio/servicios/srv1/estado')
        .set(como('negocio-1'))
        .send({ activo: false })
        .expect(200);

      expect(guardadas()).toEqual([a.body]);
      expect(storage.archivos.size).toBe(1);
      expect(storage.eliminados).toEqual([]);
    });

    it('sin imágenes no necesita Supabase; con imágenes y sin Supabase responde 503 y no borra el servicio', async () => {
      storage.configurado = false;
      await request(app.getHttpServer())
        .delete('/negocios/mio/servicios/srv1')
        .set(como('negocio-1'))
        .expect(204);

      db.sembrar('negocios/negocio-2/servicios/con-imagen', {
        nombre: 'Con imagen',
        activo: true,
        tuvoReservas: false,
        imagenes: [{ id: 'i1', url: 'https://x/negocios/negocio-2/i1.jpg' }],
      });
      const r = await request(app.getHttpServer())
        .delete('/negocios/mio/servicios/con-imagen')
        .set(como('negocio-2'))
        .expect(503);
      expect(r.body.message).toBe(
        'Supabase Storage no está configurado en el servidor.',
      );
      expect(db.almacen.has('negocios/negocio-2/servicios/con-imagen')).toBe(
        true,
      );
    });
  });

  it('una reserva ya creada conserva su copia congelada del servicio, sin imágenes (D6)', async () => {
    const a = await subir('negocio-1').expect(201);
    await quitar('negocio-1', a.body.id).expect(204);
    await subir('negocio-1').expect(201);

    expect(db.almacen.get('reservas/r1')).toEqual(RESERVA);
  });
});
