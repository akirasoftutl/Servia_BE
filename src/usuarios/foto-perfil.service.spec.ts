import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import {
  BUCKET,
  jpegValido,
  pngValido,
  StorageFalso,
  URL_SUPABASE,
  webpValido,
} from '../../test/storage-falso.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { MAX_FOTO_BYTES } from '../comun/imagenes/fotos-imagen.util.js';
import type { SupabaseService } from '../comun/supabase/supabase.service.js';
import { construirUrlFoto } from '../comun/supabase/supabase-url.util.js';
import { FotoPerfilService } from './foto-perfil.service.js';

const urlDe = (ruta: string) => construirUrlFoto(URL_SUPABASE, BUCKET, ruta);

function crear(db = new FirestoreEnMemoria(), storage = new StorageFalso()) {
  const servicio = new FotoPerfilService(
    { firestore: () => db } as unknown as FirebaseService,
    storage as unknown as SupabaseService,
  );
  return { servicio, db, storage };
}

function sembrarCliente(
  db: FirestoreEnMemoria,
  uid = 'c1',
  extra: Record<string, unknown> = {},
) {
  db.sembrar(`usuarios/${uid}`, {
    tipo: 'cliente',
    nombre: 'Juan Pérez',
    correo: 'juan@example.com',
    telefono: '4771234567',
    activo: true,
    ...extra,
  });
}

const archivo = (buffer: Buffer) => ({ buffer, size: buffer.length });

describe('FotoPerfilService (HU-C11, T18)', () => {
  describe('subir', () => {
    it('guarda el archivo en clientes/{uid}/{id}.jpg y anota { id, url } en usuarios/{uid}', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      const foto = await servicio.subir('c1', archivo(jpegValido()));

      const ruta = `clientes/c1/${foto.id}.jpg`;
      expect([...storage.archivos.keys()]).toEqual([ruta]);
      expect(storage.archivos.get(ruta)?.contentType).toBe('image/jpeg');
      expect(foto).toEqual({ id: foto.id, url: urlDe(ruta) });
      expect(db.almacen.get('usuarios/c1')?.foto).toEqual(foto);
      expect(db.almacen.get('usuarios/c1')?.nombre).toBe('Juan Pérez');
    });

    it('acepta PNG y WebP por su contenido real', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      const png = await servicio.subir('c1', archivo(pngValido()));
      const webp = await servicio.subir('c1', archivo(webpValido()));

      expect(storage.archivos.has(`clientes/c1/${webp.id}.webp`)).toBe(true);
      // La segunda reemplaza a la primera.
      expect(storage.archivos.has(`clientes/c1/${png.id}.png`)).toBe(false);
    });

    it('quita el EXIF antes de guardar', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);
      const conExif = Buffer.from([
        0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
        0xff, 0xd9,
      ]);

      const foto = await servicio.subir('c1', archivo(conExif));

      const guardado = storage.archivos.get(`clientes/c1/${foto.id}.jpg`);
      expect(guardado?.contenido.includes(Buffer.from('Exif'))).toBe(false);
    });

    it('reemplaza: la segunda foto borra el archivo anterior y no quedan huérfanos', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      const primera = await servicio.subir('c1', archivo(jpegValido()));
      const segunda = await servicio.subir('c1', archivo(pngValido()));

      expect(storage.eliminados).toEqual([`clientes/c1/${primera.id}.jpg`]);
      expect([...storage.archivos.keys()]).toEqual([
        `clientes/c1/${segunda.id}.png`,
      ]);
      expect(db.almacen.get('usuarios/c1')?.foto).toEqual(segunda);
    });

    it('dos subidas simultáneas dejan un solo archivo y el perfil apunta a él', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      const [a, b] = await Promise.all([
        servicio.subir('c1', archivo(jpegValido())),
        servicio.subir('c1', archivo(pngValido())),
      ]);

      const foto = db.almacen.get('usuarios/c1')?.foto as { id: string };
      expect([a.id, b.id]).toContain(foto.id);
      expect(storage.archivos.size).toBe(1);
      expect([...storage.archivos.keys()][0].includes(foto.id)).toBe(true);
    });

    it('si Firestore falla borra el archivo recién subido y conserva el anterior', async () => {
      const db = new FirestoreEnMemoria();
      const { servicio, storage } = crear(db);
      sembrarCliente(db);
      const previa = await servicio.subir('c1', archivo(jpegValido()));
      db.runTransaction = () => Promise.reject(new Error('Firestore caído'));

      await expect(servicio.subir('c1', archivo(pngValido()))).rejects.toThrow(
        'Firestore caído',
      );

      expect([...storage.archivos.keys()]).toEqual([
        `clientes/c1/${previa.id}.jpg`,
      ]);
      expect(db.almacen.get('usuarios/c1')?.foto).toMatchObject({
        id: previa.id,
      });
    });

    it.each([
      ['falta el archivo', undefined, BadRequestException],
      [
        'un PDF renombrado como imagen',
        archivo(Buffer.from('%PDF-1.7 contenido')),
        BadRequestException,
      ],
      [
        'más de 5 MB',
        archivo(Buffer.concat([jpegValido(), Buffer.alloc(MAX_FOTO_BYTES)])),
        PayloadTooLargeException,
      ],
    ])('rechaza %s y no escribe nada', async (_nombre, entrada, error) => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      await expect(servicio.subir('c1', entrada)).rejects.toBeInstanceOf(error);

      expect(storage.archivos.size).toBe(0);
      expect(db.almacen.get('usuarios/c1')).not.toHaveProperty('foto');
    });

    it('sin Supabase configurado responde 503 antes de tocar nada', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);
      storage.configurado = false;

      await expect(
        servicio.subir('c1', archivo(jpegValido())),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(storage.archivos.size).toBe(0);
      expect(db.lecturas).toHaveLength(0);
      expect(db.almacen.get('usuarios/c1')).not.toHaveProperty('foto');
    });

    it.each([
      ['no tiene perfil', undefined, NotFoundException],
      ['es de negocio (RN-09)', { tipo: 'negocio' }, ForbiddenException],
      ['está desactivada (RN-08)', { activo: false }, ForbiddenException],
    ])(
      'si la cuenta %s responde sin dejar el archivo en Storage',
      async (_nombre, extra, error) => {
        const { servicio, db, storage } = crear();
        if (extra) sembrarCliente(db, 'c1', extra);

        await expect(
          servicio.subir('c1', archivo(jpegValido())),
        ).rejects.toBeInstanceOf(error);

        expect(storage.archivos.size).toBe(0);
      },
    );

    it('solo toca el documento del uid recibido (RN-04)', async () => {
      const { servicio, db } = crear();
      sembrarCliente(db, 'c1');
      sembrarCliente(db, 'c2', {
        foto: { id: 'x', url: urlDe('clientes/c2/x.jpg') },
      });

      await servicio.subir('c1', archivo(jpegValido()));

      expect(db.almacen.get('usuarios/c2')?.foto).toEqual({
        id: 'x',
        url: urlDe('clientes/c2/x.jpg'),
      });
    });
  });

  describe('eliminar', () => {
    it('quita el campo foto y borra el archivo', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);
      await servicio.subir('c1', archivo(jpegValido()));

      await servicio.eliminar('c1');

      expect(storage.archivos.size).toBe(0);
      expect(db.almacen.get('usuarios/c1')).not.toHaveProperty('foto');
      expect(db.almacen.get('usuarios/c1')?.nombre).toBe('Juan Pérez');
    });

    it('es idempotente: sin foto no falla ni toca Storage', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);

      await expect(servicio.eliminar('c1')).resolves.toBeUndefined();
      await expect(servicio.eliminar('c1')).resolves.toBeUndefined();

      expect(storage.eliminados).toEqual([]);
    });

    it('repetirlo después de borrar también termina bien', async () => {
      const { servicio, db } = crear();
      sembrarCliente(db);
      await servicio.subir('c1', archivo(jpegValido()));

      await servicio.eliminar('c1');
      await expect(servicio.eliminar('c1')).resolves.toBeUndefined();
    });

    it('sin Supabase configurado responde 503 y no cambia el perfil', async () => {
      const { servicio, db, storage } = crear();
      const foto = { id: 'f1', url: urlDe('clientes/c1/f1.jpg') };
      sembrarCliente(db, 'c1', { foto });
      storage.configurado = false;

      await expect(servicio.eliminar('c1')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(db.almacen.get('usuarios/c1')?.foto).toEqual(foto);
    });

    it('una cuenta de negocio no puede usarlo (RN-09)', async () => {
      const { servicio, db } = crear();
      sembrarCliente(db, 'n1', { tipo: 'negocio' });

      await expect(servicio.eliminar('n1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('no borra archivos de otro cliente aunque la URL guardada apunte a ellos', async () => {
      const { servicio, db, storage } = crear();
      const ajena = urlDe('clientes/c2/ajena.jpg');
      storage.archivos.set('clientes/c2/ajena.jpg', {
        contenido: jpegValido(),
        contentType: 'image/jpeg',
      });
      sembrarCliente(db, 'c1', { foto: { id: 'f', url: ajena } });

      await servicio.eliminar('c1');

      expect(storage.archivos.has('clientes/c2/ajena.jpg')).toBe(true);
      expect(db.almacen.get('usuarios/c1')).not.toHaveProperty('foto');
    });
  });

  describe('borrarArchivo (contrato para eliminar la cuenta, BE#116)', () => {
    it('borra el archivo de la foto indicada sin tocar Firestore', async () => {
      const { servicio, db, storage } = crear();
      sembrarCliente(db);
      const foto = await servicio.subir('c1', archivo(jpegValido()));
      const lecturas = db.lecturas.length;

      await servicio.borrarArchivo('c1', foto);

      expect(storage.archivos.size).toBe(0);
      expect(db.lecturas.length).toBe(lecturas);
      expect(db.almacen.get('usuarios/c1')?.foto).toEqual(foto);
    });

    it.each([undefined, null, {}, 'texto', { id: 'a' }, { id: 'a', url: '' }])(
      'es un no-op si el valor de foto no es válido (%j)',
      async (valor) => {
        const { servicio, storage } = crear();
        await expect(
          servicio.borrarArchivo('c1', valor),
        ).resolves.toBeUndefined();
        expect(storage.eliminados).toEqual([]);
      },
    );

    it('ignora una URL que no sea de clientes/{uid}/', async () => {
      const { servicio, storage } = crear();
      await servicio.borrarArchivo('c1', {
        id: 'a',
        url: urlDe('negocios/n1/a.jpg'),
      });
      await servicio.borrarArchivo('c1', {
        id: 'a',
        url: urlDe('clientes/c2/a.jpg'),
      });
      await servicio.borrarArchivo('c1', {
        id: 'a',
        url: urlDe('clientes/c1/../c2/a.jpg'),
      });
      expect(storage.eliminados).toEqual([]);
    });

    const base = `${URL_SUPABASE}/storage/v1/object/public/${BUCKET}/`;

    it.each([
      ['..%2f', 'clientes/c1/..%2f..%2fnegocios%2fX%2fa.jpg'],
      ['%2e%2e%2f', 'clientes/c1/%2e%2e%2f%2e%2e%2fnegocios%2fX%2fa.jpg'],
      [
        'doble codificación',
        'clientes/c1/%252e%252e%252f%252e%252e%252fnegocios%252fX%252fa.jpg',
      ],
      ['barra invertida', 'clientes/c1/..%5cnegocios%5cX%5ca.jpg'],
      ['segmento punto', 'clientes/c1/%2e%2fa.jpg'],
      ['doble barra', 'clientes/c1/%2fa.jpg'],
      ['carácter de control', 'clientes/c1/a%00.jpg'],
    ])('no borra rutas con trucos de recorrido (%s)', async (_n, ruta) => {
      const { servicio, storage } = crear();
      await servicio.borrarArchivo('c1', { id: 'a', url: `${base}${ruta}` });
      expect(storage.eliminados).toEqual([]);
    });

    it('sigue borrando una ruta válida con caracteres codificados', async () => {
      const { servicio, storage } = crear();
      await servicio.borrarArchivo('c1', {
        id: 'a',
        url: `${base}clientes/c1/foto%20uno.jpg`,
      });
      expect(storage.eliminados).toEqual(['clientes/c1/foto uno.jpg']);
    });
  });
});
