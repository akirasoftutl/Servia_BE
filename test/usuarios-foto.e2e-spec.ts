import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { MAX_FOTO_BYTES } from '../src/comun/imagenes/fotos-imagen.util.js';
import { SupabaseService } from '../src/comun/supabase/supabase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';
import {
  jpegValido,
  pngValido,
  StorageFalso,
  webpValido,
} from './storage-falso.js';

// HTTP, guards, multer, ValidationPipe, controlador y servicios reales;
// Firestore en memoria y Supabase simulado (sin credenciales reales).
describe('Foto de perfil del cliente por HTTP (HU-C11, T18)', () => {
  let app: INestApplication;
  let db: FirestoreEnMemoria;
  // Una sola instancia: Nest la recibe al compilar; cada prueba la deja limpia.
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

  beforeEach(() => {
    db = new FirestoreEnMemoria();
    storage.archivos.clear();
    storage.eliminados.length = 0;
    storage.configurado = true;
    for (const uid of ['c1', 'c2']) {
      db.sembrar(`usuarios/${uid}`, {
        tipo: 'cliente',
        nombre: `Cliente ${uid}`,
        correo: `${uid}@example.com`,
        telefono: '4771234567',
        activo: true,
      });
    }
    db.sembrar('usuarios/negocio-1', {
      tipo: 'negocio',
      nombre: 'Barbería',
      correo: 'b@example.com',
      telefono: '4779999999',
      activo: true,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const RUTA = '/usuarios/yo/foto';
  const como = (token: string) => ({ Authorization: `Bearer ${token}` });
  const subir = (
    token: string,
    contenido: Buffer,
    nombre = 'foto.jpg',
    tipo = 'image/jpeg',
  ) =>
    request(app.getHttpServer())
      .post(RUTA)
      .set(como(token))
      .attach('archivo', contenido, { filename: nombre, contentType: tipo });
  const fotoDe = (uid: string) => db.almacen.get(`usuarios/${uid}`)?.foto;

  describe('POST /usuarios/yo/foto', () => {
    it('201 con { id, url }, anota usuarios/{uid}.foto y guarda el archivo', async () => {
      const respuesta = await subir('c1', jpegValido()).expect(201);

      expect(Object.keys(respuesta.body).sort()).toEqual(['id', 'url']);
      expect(fotoDe('c1')).toEqual(respuesta.body);
      expect([...storage.archivos.keys()]).toEqual([
        `clientes/c1/${respuesta.body.id}.jpg`,
      ]);
      expect(respuesta.body.url).toContain(`/storage/v1/object/public/`);
    });

    it('acepta PNG y WebP según su contenido real, no su nombre', async () => {
      await subir('c1', pngValido(), 'x.jpg', 'image/jpeg').expect(201);
      const r = await subir('c2', webpValido(), 'x.png', 'image/png').expect(
        201,
      );
      expect(storage.archivos.has(`clientes/c2/${r.body.id}.webp`)).toBe(true);
    });

    it('la segunda foto reemplaza a la primera y el archivo anterior desaparece', async () => {
      const primera = await subir('c1', jpegValido()).expect(201);
      const segunda = await subir('c1', pngValido()).expect(201);

      expect(segunda.body.id).not.toBe(primera.body.id);
      expect([...storage.archivos.keys()]).toEqual([
        `clientes/c1/${segunda.body.id}.png`,
      ]);
      expect(fotoDe('c1')).toEqual(segunda.body);
    });

    it('400 con un PDF renombrado .jpg, sin escribir nada', async () => {
      const respuesta = await subir(
        'c1',
        Buffer.from('%PDF-1.7 no soy una imagen'),
        'foto.jpg',
        'image/jpeg',
      ).expect(400);

      expect(respuesta.body.message).toBe(
        'El archivo debe ser una imagen JPEG, PNG o WebP válida.',
      );
      expect(storage.archivos.size).toBe(0);
      expect(fotoDe('c1')).toBeUndefined();
    });

    it('413 con más de 5 MB, con mensaje en español y sin escribir nada', async () => {
      const grande = Buffer.concat([
        jpegValido(),
        Buffer.alloc(MAX_FOTO_BYTES),
      ]);
      const respuesta = await subir('c1', grande).expect(413);

      expect(respuesta.body.message).toBe(
        'La foto supera el tamaño máximo de 5 MB.',
      );
      expect(storage.archivos.size).toBe(0);
      expect(fotoDe('c1')).toBeUndefined();
    });

    it('400 sin archivo, sin escribir nada', async () => {
      const respuesta = await request(app.getHttpServer())
        .post(RUTA)
        .set(como('c1'))
        .field('otro', 'valor')
        .expect(400);

      expect(respuesta.body.message).toBe(
        'Falta el archivo de la foto (campo "archivo").',
      );
      expect(storage.archivos.size).toBe(0);
    });

    it('503 sin Supabase configurado y el perfil no cambia', async () => {
      storage.configurado = false;
      const respuesta = await subir('c1', jpegValido()).expect(503);

      expect(respuesta.body.message).toBe(
        'Supabase Storage no está configurado en el servidor.',
      );
      expect(storage.archivos.size).toBe(0);
      expect(fotoDe('c1')).toBeUndefined();
    });

    it('401 sin token o con token inválido; no se escribe nada', async () => {
      await request(app.getHttpServer())
        .post(RUTA)
        .attach('archivo', jpegValido(), 'foto.jpg')
        .expect(401);
      await subir('invalido', jpegValido()).expect(401);
      expect(storage.archivos.size).toBe(0);
    });

    it('403 a una cuenta de negocio (RN-09), sin escribir nada', async () => {
      await subir('negocio-1', jpegValido()).expect(403);
      expect(storage.archivos.size).toBe(0);
      expect(fotoDe('negocio-1')).toBeUndefined();
    });

    it('cada cliente solo toca su foto: un uid en el cuerpo o la URL no cambia el destino (RN-04)', async () => {
      const ajena = { id: 'x', url: 'https://x/clientes/c2/x.jpg' };
      db.almacen.set('usuarios/c2', {
        ...db.almacen.get('usuarios/c2'),
        foto: ajena,
      });

      await request(app.getHttpServer())
        .post(`${RUTA}?uid=c2`)
        .set(como('c1'))
        .field('uid', 'c2')
        .attach('archivo', jpegValido(), 'foto.jpg')
        .expect(201);

      expect(fotoDe('c2')).toEqual(ajena);
      expect(fotoDe('c1')).toBeDefined();
      expect([...storage.archivos.keys()][0]).toMatch(/^clientes\/c1\//);
    });
  });

  describe('DELETE /usuarios/yo/foto', () => {
    it('204, quita el campo foto y borra el archivo; repetirlo también da 204', async () => {
      await subir('c1', jpegValido()).expect(201);

      await request(app.getHttpServer())
        .delete(RUTA)
        .set(como('c1'))
        .expect(204);
      expect(storage.archivos.size).toBe(0);
      expect(db.almacen.get('usuarios/c1')).not.toHaveProperty('foto');

      await request(app.getHttpServer())
        .delete(RUTA)
        .set(como('c1'))
        .expect(204);
    });

    it('204 para un cliente que nunca tuvo foto', async () => {
      await request(app.getHttpServer())
        .delete(RUTA)
        .set(como('c2'))
        .expect(204);
      expect(storage.eliminados).toEqual([]);
    });

    it('no toca la foto de otro cliente', async () => {
      const delOtro = await subir('c2', jpegValido()).expect(201);

      await request(app.getHttpServer())
        .delete(RUTA)
        .set(como('c1'))
        .expect(204);

      expect(fotoDe('c2')).toEqual(delOtro.body);
      expect(storage.archivos.size).toBe(1);
    });

    it('401 sin token y 403 a una cuenta de negocio', async () => {
      await request(app.getHttpServer()).delete(RUTA).expect(401);
      await request(app.getHttpServer())
        .delete(RUTA)
        .set(como('negocio-1'))
        .expect(403);
    });
  });

  describe('GET y PATCH /usuarios/yo', () => {
    it('GET devuelve foto null sin foto y { id, url } con foto', async () => {
      const antes = await request(app.getHttpServer())
        .get('/usuarios/yo')
        .set(como('c1'))
        .expect(200);
      expect(antes.body.foto).toBeNull();

      const subida = await subir('c1', jpegValido()).expect(201);
      const despues = await request(app.getHttpServer())
        .get('/usuarios/yo')
        .set(como('c1'))
        .expect(200);
      expect(despues.body).toEqual({
        nombre: 'Cliente c1',
        correo: 'c1@example.com',
        telefono: '4771234567',
        foto: subida.body,
      });
    });

    it('GET de un cliente nunca trae la foto de otro', async () => {
      await subir('c2', jpegValido()).expect(201);
      const r = await request(app.getHttpServer())
        .get('/usuarios/yo')
        .set(como('c1'))
        .expect(200);
      expect(r.body.foto).toBeNull();
    });

    it('PATCH conserva la foto y la incluye en la respuesta', async () => {
      const subida = await subir('c1', jpegValido()).expect(201);
      const r = await request(app.getHttpServer())
        .patch('/usuarios/yo')
        .set(como('c1'))
        .send({ nombre: 'Juan Pablo' })
        .expect(200);

      expect(r.body.foto).toEqual(subida.body);
      expect(fotoDe('c1')).toEqual(subida.body);
    });
  });
});
