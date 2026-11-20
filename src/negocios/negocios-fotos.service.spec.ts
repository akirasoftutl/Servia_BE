import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { SupabaseService } from '../comun/supabase/supabase.service.js';
import {
  construirUrlFoto,
  rutaDesdeUrlFoto,
} from '../comun/supabase/supabase-url.util.js';
import { MAX_FOTO_BYTES, quitarExif } from './fotos-imagen.util.js';
import { NegociosService } from './negocios.service.js';

const NEGOCIO: UsuarioAutenticado = { uid: 'n1', tipo: 'negocio' };
const CLIENTE: UsuarioAutenticado = { uid: 'c1', tipo: 'cliente' };
const URL_SUPABASE = 'https://proyecto.supabase.co';
const BUCKET = 'fotos-negocios';

class StorageFalso {
  readonly archivos = new Map<
    string,
    { contenido: Buffer; contentType: string }
  >();
  readonly eliminados: string[] = [];

  verificarConfigurado(): void {}

  async subir(
    ruta: string,
    contenido: Buffer,
    contentType: string,
  ): Promise<string> {
    await new Promise<void>((resolver) => setImmediate(resolver));
    this.archivos.set(ruta, {
      contenido: Buffer.from(contenido),
      contentType,
    });
    return construirUrlFoto(URL_SUPABASE, BUCKET, ruta);
  }

  async borrar(ruta: string | null): Promise<void> {
    if (!ruta) return;
    await new Promise<void>((resolver) => setImmediate(resolver));
    this.eliminados.push(ruta);
    this.archivos.delete(ruta);
  }

  rutaDesdeUrl(url: string): string | null {
    return rutaDesdeUrlFoto(url, BUCKET);
  }
}

function jpegValido(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9,
  ]);
}

function pngValido(): Buffer {
  const firma = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const iend = Buffer.alloc(12);
  iend.write('IEND', 4, 'ascii');
  return Buffer.concat([firma, iend]);
}

function webpValido(): Buffer {
  const encabezado = Buffer.alloc(12);
  encabezado.write('RIFF', 0, 'ascii');
  encabezado.writeUInt32LE(4, 4);
  encabezado.write('WEBP', 8, 'ascii');
  return encabezado;
}

function crearServicio(
  db: FirestoreEnMemoria,
  storage: StorageFalso,
): NegociosService {
  return new NegociosService(
    { firestore: () => db } as unknown as FirebaseService,
    storage as unknown as SupabaseService,
  );
}

function sembrarNegocio(
  db: FirestoreEnMemoria,
  uid: string,
  datos: Record<string, any> = {},
): void {
  db.sembrar(`negocios/${uid}`, {
    uidDueno: uid,
    activo: true,
    visible: true,
    fotos: { portada: null, galeria: [] },
    ...datos,
  });
}

describe('NegociosService - fotos', () => {
  describe('subirFoto', () => {
    it('sube una portada JPEG, la guarda en Storage y anota id y url estable', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);
      const archivo = jpegValido();

      const foto = await servicio.subirFoto(
        NEGOCIO,
        { tipo: 'portada' },
        { buffer: archivo, size: archivo.length },
      );

      const ruta = `negocios/n1/${foto.id}.jpg`;
      expect(storage.archivos.has(ruta)).toBe(true);
      expect(storage.archivos.get(ruta)?.contentType).toBe('image/jpeg');
      expect(foto.url).toBe(construirUrlFoto(URL_SUPABASE, BUCKET, ruta));
      expect(foto.url).toContain('/storage/v1/object/public/');
      expect(foto.url).not.toContain('token=');

      const documento = db.almacen.get('negocios/n1');
      expect(documento?.fotos).toEqual({
        portada: foto,
        galeria: [],
      });
    });

    it('acepta PNG y WebP por su contenido real', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      const png = pngValido();
      const webp = webpValido();
      const fotoPng = await servicio.subirFoto(
        NEGOCIO,
        { tipo: 'galeria' },
        { buffer: png, size: png.length },
      );
      const fotoWebp = await servicio.subirFoto(
        NEGOCIO,
        { tipo: 'galeria' },
        { buffer: webp, size: webp.length },
      );

      expect(storage.archivos.has(`negocios/n1/${fotoPng.id}.png`)).toBe(true);
      expect(storage.archivos.has(`negocios/n1/${fotoWebp.id}.webp`)).toBe(
        true,
      );
    });

    it('reemplaza la portada anterior y borra el archivo viejo de Storage', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      const primera = await servicio.subirFoto(
        NEGOCIO,
        { tipo: 'portada' },
        { buffer: jpegValido(), size: jpegValido().length },
      );
      const rutaPrimera = `negocios/n1/${primera.id}.jpg`;
      const segunda = await servicio.subirFoto(
        NEGOCIO,
        { tipo: 'portada' },
        { buffer: pngValido(), size: pngValido().length },
      );
      const rutaSegunda = `negocios/n1/${segunda.id}.png`;

      expect(storage.eliminados).toContain(rutaPrimera);
      expect(storage.archivos.has(rutaPrimera)).toBe(false);
      expect(storage.archivos.has(rutaSegunda)).toBe(true);
      expect(db.almacen.get('negocios/n1')?.fotos.portada).toEqual(segunda);
    });

    it('permite hasta 5 fotos de galería y la sexta responde 409 sin dejar archivo', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      for (let indice = 0; indice < 5; indice++) {
        await servicio.subirFoto(
          NEGOCIO,
          { tipo: 'galeria' },
          { buffer: jpegValido(), size: jpegValido().length },
        );
      }

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'galeria' },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(db.almacen.get('negocios/n1')?.fotos.galeria).toHaveLength(5);
      expect(storage.archivos.size).toBe(5);
    });

    it('dos subidas simultáneas no dejan la galería con 6 fotos', async () => {
      const db = new FirestoreEnMemoria();
      const galeriaInicial = Array.from({ length: 4 }, (_, indice) => ({
        id: `vieja-${indice}`,
        url: construirUrlFoto(
          URL_SUPABASE,
          BUCKET,
          `negocios/n1/vieja-${indice}.jpg`,
        ),
      }));
      sembrarNegocio(db, 'n1', {
        fotos: { portada: null, galeria: galeriaInicial },
      });
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      const resultados = await Promise.allSettled([
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'galeria' },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'galeria' },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
      ]);

      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(
        1,
      );
      const rechazada = resultados.find((r) => r.status === 'rejected');
      expect(rechazada).toBeDefined();
      expect((rechazada as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
      expect(db.almacen.get('negocios/n1')?.fotos.galeria).toHaveLength(5);
      expect(storage.archivos.size).toBe(1);
    });

    it('responde 400 si el archivo no es una imagen aunque se llame .jpg', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);
      const falso = Buffer.from('esto no es una imagen');

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'portada' },
          { buffer: falso, size: falso.length, originalname: 'foto.jpg' },
        ),
      ).rejects.toThrow(
        'El archivo debe ser una imagen JPEG, PNG o WebP válida.',
      );

      expect(storage.archivos.size).toBe(0);
      expect(db.almacen.get('negocios/n1')?.fotos.portada).toBeNull();
    });

    it('responde 413 si el archivo supera 5 MB', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);
      const archivo = jpegValido();

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'portada' },
          { buffer: archivo, size: MAX_FOTO_BYTES + 1 },
        ),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);

      expect(storage.archivos.size).toBe(0);
    });

    it('responde 400 si falta el archivo o el tipo no es válido', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      await expect(
        servicio.subirFoto(NEGOCIO, { tipo: 'portada' }),
      ).rejects.toThrow('Falta el archivo de la foto');

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'otro' as any },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
      ).rejects.toThrow('El tipo de foto debe ser "portada" o "galeria".');
    });

    it('borra el archivo subido si Firestore falla después de guardarlo', async () => {
      const dbFalla = {
        collection: () => ({ doc: () => ({}) }),
        runTransaction: vi.fn().mockRejectedValue(new Error('Firestore caído')),
      };
      const storage = new StorageFalso();
      const servicio = new NegociosService(
        { firestore: () => dbFalla } as unknown as FirebaseService,
        storage as unknown as SupabaseService,
      );
      const archivo = jpegValido();

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'portada' },
          { buffer: archivo, size: archivo.length },
        ),
      ).rejects.toThrow('Firestore caído');

      expect(storage.archivos.size).toBe(0);
      expect(storage.eliminados).toHaveLength(1);
    });

    it('responde 503 si Supabase Storage no está configurado', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const servicio = new NegociosService({
        firestore: () => db,
      } as unknown as FirebaseService);

      await expect(
        servicio.subirFoto(
          NEGOCIO,
          { tipo: 'portada' },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('responde 403 si quien llama es un cliente (RN-15 por analogía)', async () => {
      const servicio = new NegociosService({
        firestore: () => ({}),
      } as unknown as FirebaseService);

      await expect(
        servicio.subirFoto(
          CLIENTE,
          { tipo: 'portada' },
          { buffer: jpegValido(), size: jpegValido().length },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('responde 404 y borra el archivo si el documento del negocio no existe', async () => {
      const db = new FirestoreEnMemoria();
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);
      const archivo = jpegValido();

      const promesa = servicio.subirFoto(
        NEGOCIO,
        { tipo: 'portada' },
        { buffer: archivo, size: archivo.length },
      );

      await expect(promesa).rejects.toBeInstanceOf(NotFoundException);
      await expect(promesa).rejects.toThrow(
        'La foto no existe en este negocio.',
      );
      expect(db.almacen.has('negocios/n1')).toBe(false);
      expect(storage.archivos.size).toBe(0);
      expect(storage.eliminados).toHaveLength(1);
    });
  });

  describe('eliminarFoto', () => {
    it('borra la portada del documento y el archivo de Storage', async () => {
      const db = new FirestoreEnMemoria();
      const portada = {
        id: 'portada-1',
        url: construirUrlFoto(
          URL_SUPABASE,
          BUCKET,
          'negocios/n1/portada-1.jpg',
        ),
      };
      sembrarNegocio(db, 'n1', {
        fotos: { portada, galeria: [] },
      });
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      await servicio.eliminarFoto(NEGOCIO, 'portada-1');

      expect(db.almacen.get('negocios/n1')?.fotos).toEqual({
        portada: null,
        galeria: [],
      });
      expect(storage.eliminados).toContain('negocios/n1/portada-1.jpg');
    });

    it('borra una foto de galería sin tocar las demás', async () => {
      const db = new FirestoreEnMemoria();
      const galeria = [
        {
          id: 'g1',
          url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/g1.jpg'),
        },
        {
          id: 'g2',
          url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/g2.png'),
        },
      ];
      sembrarNegocio(db, 'n1', { fotos: { portada: null, galeria } });
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      await servicio.eliminarFoto(NEGOCIO, 'g1');

      expect(db.almacen.get('negocios/n1')?.fotos.galeria).toEqual([
        galeria[1],
      ]);
      expect(storage.eliminados).toContain('negocios/n1/g1.jpg');
    });

    it('responde 404 si la foto no existe en el negocio propio', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      await expect(
        servicio.eliminarFoto(NEGOCIO, 'no-existe'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('un negocio no puede borrar una foto de otro negocio', async () => {
      const db = new FirestoreEnMemoria();
      const ajena = {
        id: 'foto-ajena',
        url: construirUrlFoto(
          URL_SUPABASE,
          BUCKET,
          'negocios/n2/foto-ajena.jpg',
        ),
      };
      sembrarNegocio(db, 'n1');
      sembrarNegocio(db, 'n2', {
        fotos: { portada: ajena, galeria: [] },
      });
      const storage = new StorageFalso();
      const servicio = crearServicio(db, storage);

      await expect(
        servicio.eliminarFoto(NEGOCIO, 'foto-ajena'),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(db.almacen.get('negocios/n2')?.fotos.portada).toEqual(ajena);
      expect(storage.eliminados).toHaveLength(0);
    });

    it('responde 403 si quien llama es un cliente', async () => {
      const servicio = new NegociosService({
        firestore: () => ({}),
      } as unknown as FirebaseService);

      await expect(
        servicio.eliminarFoto(CLIENTE, 'foto-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('responde 503 si Supabase Storage no está configurado', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const servicio = new NegociosService({
        firestore: () => db,
      } as unknown as FirebaseService);

      await expect(
        servicio.eliminarFoto(NEGOCIO, 'foto-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('lectura de fotos', () => {
    it('GET /negocios/mio incluye portada y galería', async () => {
      const db = new FirestoreEnMemoria();
      const fotos = {
        portada: {
          id: 'p1',
          url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/p1.jpg'),
        },
        galeria: [
          {
            id: 'g1',
            url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/g1.jpg'),
          },
        ],
      };
      sembrarNegocio(db, 'n1', { fotos });
      const servicio = crearServicio(db, new StorageFalso());

      const perfil = await servicio.obtenerPerfilMio(NEGOCIO);

      expect(perfil.fotos).toEqual(fotos);
    });

    it('GET /negocios/{id} incluye las fotos públicas sin rutas internas', async () => {
      const db = new FirestoreEnMemoria();
      const fotos = {
        portada: {
          id: 'p1',
          url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/p1.jpg'),
        },
        galeria: [
          {
            id: 'g1',
            url: construirUrlFoto(URL_SUPABASE, BUCKET, 'negocios/n1/g1.jpg'),
          },
        ],
      };
      sembrarNegocio(db, 'n1', { nombre: 'Barbería', fotos });
      const servicio = crearServicio(db, new StorageFalso());

      const publico = await servicio.obtenerNegocioPublico('n1');

      expect(publico.fotos).toEqual(fotos);
      expect(publico.fotos.portada).not.toHaveProperty('ruta');
      expect(publico.fotos.galeria[0]).not.toHaveProperty('ruta');
    });

    it('devuelve portada null y galería vacía si el negocio no tiene fotos', async () => {
      const db = new FirestoreEnMemoria();
      sembrarNegocio(db, 'n1');
      const servicio = crearServicio(db, new StorageFalso());

      await expect(servicio.obtenerPerfilMio(NEGOCIO)).resolves.toMatchObject({
        fotos: { portada: null, galeria: [] },
      });
      await expect(servicio.obtenerNegocioPublico('n1')).resolves.toMatchObject(
        {
          fotos: { portada: null, galeria: [] },
        },
      );
    });
  });

  describe('quitarExif', () => {
    it('quita el segmento APP1 con EXIF de un JPEG sin tocar el resto', () => {
      const datosExif = Buffer.from('Exif\0\0GPSDATA', 'binary');
      const app1 = Buffer.alloc(4 + datosExif.length);
      app1[0] = 0xff;
      app1[1] = 0xe1;
      app1.writeUInt16BE(2 + datosExif.length, 2);
      datosExif.copy(app1, 4);
      const jpeg = Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        app1,
        Buffer.from([0xff, 0xd9]),
      ]);

      const limpio = quitarExif(jpeg, 'jpeg');

      expect(limpio.includes(Buffer.from('Exif'))).toBe(false);
      expect(limpio.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(limpio.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    });

    it('quita el chunk eXIf de un PNG', () => {
      const firma = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      const chunk = (tipo: string, datos: Buffer) => {
        const salida = Buffer.alloc(12 + datos.length);
        salida.writeUInt32BE(datos.length, 0);
        salida.write(tipo, 4, 'ascii');
        datos.copy(salida, 8);
        return salida;
      };
      const png = Buffer.concat([
        firma,
        chunk('IHDR', Buffer.alloc(13)),
        chunk('eXIf', Buffer.from('GPS')),
        chunk('IEND', Buffer.alloc(0)),
      ]);

      const limpio = quitarExif(png, 'png');

      expect(limpio.includes(Buffer.from('eXIf'))).toBe(false);
      expect(limpio.includes(Buffer.from('IHDR'))).toBe(true);
      expect(limpio.includes(Buffer.from('IEND'))).toBe(true);
    });

    it('quita el chunk EXIF de un WebP y ajusta el tamaño RIFF', () => {
      const chunk = (tipo: string, datos: Buffer) => {
        const relleno = datos.length % 2;
        const salida = Buffer.alloc(8 + datos.length + relleno);
        salida.write(tipo, 0, 'ascii');
        salida.writeUInt32LE(datos.length, 4);
        datos.copy(salida, 8);
        return salida;
      };
      const vp8x = chunk('VP8X', Buffer.alloc(10));
      const exif = chunk('EXIF', Buffer.from('GPS'));
      const cuerpo = Buffer.concat([vp8x, exif]);
      const webp = Buffer.alloc(12 + cuerpo.length);
      webp.write('RIFF', 0, 'ascii');
      webp.writeUInt32LE(4 + cuerpo.length, 4);
      webp.write('WEBP', 8, 'ascii');
      cuerpo.copy(webp, 12);

      const limpio = quitarExif(webp, 'webp');

      expect(limpio.includes(Buffer.from('EXIF'))).toBe(false);
      expect(limpio.includes(Buffer.from('VP8X'))).toBe(true);
      expect(limpio.readUInt32LE(4)).toBe(limpio.length - 8);
    });

    it('limpia el bit EXIF (0x08) de VP8X al quitar el chunk EXIF de un WebP', () => {
      const chunk = (tipo: string, datos: Buffer) => {
        const relleno = datos.length % 2;
        const salida = Buffer.alloc(8 + datos.length + relleno);
        salida.write(tipo, 0, 'ascii');
        salida.writeUInt32LE(datos.length, 4);
        datos.copy(salida, 8);
        return salida;
      };
      const datosVp8x = Buffer.alloc(10);
      datosVp8x[0] = 0x10 | 0x08;
      const vp8x = chunk('VP8X', datosVp8x);
      const exif = chunk('EXIF', Buffer.from('GPS'));
      const cuerpo = Buffer.concat([vp8x, exif]);
      const webp = Buffer.alloc(12 + cuerpo.length);
      webp.write('RIFF', 0, 'ascii');
      webp.writeUInt32LE(4 + cuerpo.length, 4);
      webp.write('WEBP', 8, 'ascii');
      cuerpo.copy(webp, 12);

      const limpio = quitarExif(webp, 'webp');

      expect(limpio.includes(Buffer.from('EXIF'))).toBe(false);
      expect(limpio[12 + 8] & 0x08).toBe(0);
      expect(limpio[12 + 8] & 0x10).toBe(0x10);
      expect(webp[12 + 8] & 0x08).toBe(0x08);
    });
  });
});
