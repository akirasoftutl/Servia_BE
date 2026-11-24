import {
  BadRequestException,
  ConflictException,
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
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { MAX_FOTO_BYTES } from '../comun/imagenes/fotos-imagen.util.js';
import { construirUrlFoto } from '../comun/supabase/supabase-url.util.js';
import type { SupabaseService } from '../comun/supabase/supabase.service.js';
import { ImagenesServicioService } from './imagenes-servicio.service.js';
import {
  MAX_IMAGENES_SERVICIO,
  normalizarImagenesServicio,
} from './imagenes-servicio.util.js';

const NEGOCIO: UsuarioAutenticado = { uid: 'n1', tipo: 'negocio' };
const CLIENTE: UsuarioAutenticado = { uid: 'c1', tipo: 'cliente' };

function preparar(
  opciones: { negocio?: Record<string, unknown>; servicio?: boolean } = {},
) {
  const db = new FirestoreEnMemoria();
  const storage = new StorageFalso();
  db.sembrar('negocios/n1', {
    activo: true,
    visible: true,
    ...opciones.negocio,
  });
  if (opciones.servicio !== false) {
    db.sembrar('negocios/n1/servicios/s1', {
      nombre: 'Corte',
      precio: 100,
      duracionMin: 30,
      activo: true,
    });
  }
  // Un servicio y un negocio ajenos que nunca deben tocarse (RN-15).
  db.sembrar('negocios/n2', { activo: true, visible: true });
  db.sembrar('negocios/n2/servicios/ajeno', { nombre: 'Ajeno', activo: true });
  const servicio = new ImagenesServicioService(
    { firestore: () => db } as unknown as FirebaseService,
    storage as unknown as SupabaseService,
  );
  return { db, storage, servicio };
}

const archivo = (buffer = jpegValido()) => ({ buffer, size: buffer.length });
const imagenesDe = (
  db: FirestoreEnMemoria,
  ruta = 'negocios/n1/servicios/s1',
) => db.almacen.get(ruta)?.imagenes;

describe('normalizarImagenesServicio', () => {
  it('lee un servicio sin el campo como [] y descarta entradas malformadas', () => {
    expect(normalizarImagenesServicio(undefined)).toEqual([]);
    expect(normalizarImagenesServicio('x')).toEqual([]);
    expect(
      normalizarImagenesServicio([
        { id: 'a', url: 'https://x/a.jpg', ruta: 'interna' },
        { id: '', url: 'https://x/b.jpg' },
        { id: 'c' },
        null,
      ]),
    ).toEqual([{ id: 'a', url: 'https://x/a.jpg' }]);
  });
});

describe('ImagenesServicioService.subir', () => {
  it('sube una imagen, la guarda en la ruta del servicio y anota { id, url }', async () => {
    const { db, storage, servicio } = preparar();

    const imagen = await servicio.subir(NEGOCIO, 's1', archivo());

    const ruta = `negocios/n1/servicios/s1/${imagen.id}.jpg`;
    expect(Object.keys(imagen).sort()).toEqual(['id', 'url']);
    expect(imagen.url).toBe(construirUrlFoto(URL_SUPABASE, BUCKET, ruta));
    expect(storage.archivos.get(ruta)?.contentType).toBe('image/jpeg');
    expect(imagenesDe(db)).toEqual([imagen]);
  });

  it('acepta PNG y WebP por su contenido real y conserva el orden de subida', async () => {
    const { db, storage, servicio } = preparar();

    const a = await servicio.subir(NEGOCIO, 's1', archivo(pngValido()));
    const b = await servicio.subir(NEGOCIO, 's1', archivo(webpValido()));

    expect(storage.archivos.has(`negocios/n1/servicios/s1/${a.id}.png`)).toBe(
      true,
    );
    expect(storage.archivos.has(`negocios/n1/servicios/s1/${b.id}.webp`)).toBe(
      true,
    );
    expect(imagenesDe(db)).toEqual([a, b]);
  });

  it('la constante del tope es 3 y la cuarta responde 409 sin escribir nada', async () => {
    expect(MAX_IMAGENES_SERVICIO).toBe(3);
    const { db, storage, servicio } = preparar();
    for (let i = 0; i < MAX_IMAGENES_SERVICIO; i++) {
      await servicio.subir(NEGOCIO, 's1', archivo());
    }
    const antes = structuredClone(db.almacen.get('negocios/n1/servicios/s1'));
    const subidos = storage.archivos.size;
    storage.eliminados.length = 0;

    await expect(servicio.subir(NEGOCIO, 's1', archivo())).rejects.toThrowError(
      new ConflictException(
        'El servicio ya tiene 3 imágenes. Elimina una antes de subir otra.',
      ),
    );

    expect(db.almacen.get('negocios/n1/servicios/s1')).toEqual(antes);
    expect(storage.archivos.size).toBe(subidos);
    // Ni siquiera se sube el archivo para borrarlo después.
    expect(storage.eliminados).toEqual([]);
  });

  it('dos subidas simultáneas con 2 imágenes dejan exactamente 3 y ningún archivo huérfano', async () => {
    const { db, storage, servicio } = preparar();
    await servicio.subir(NEGOCIO, 's1', archivo());
    await servicio.subir(NEGOCIO, 's1', archivo());

    const resultados = await Promise.allSettled([
      servicio.subir(NEGOCIO, 's1', archivo()),
      servicio.subir(NEGOCIO, 's1', archivo()),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazada = resultados.find((r) => r.status === 'rejected');
    expect((rechazada as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(imagenesDe(db)).toHaveLength(3);
    expect(storage.archivos.size).toBe(3);
  });

  it('tres subidas simultáneas desde cero no pasan de 3', async () => {
    const { db, storage, servicio } = preparar();

    const resultados = await Promise.allSettled(
      Array.from({ length: 5 }, () => servicio.subir(NEGOCIO, 's1', archivo())),
    );

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(imagenesDe(db)).toHaveLength(3);
    expect(storage.archivos.size).toBe(3);
  });

  it('un servicio inactivo también admite imágenes (propuesta por confirmar)', async () => {
    const { db, servicio } = preparar();
    db.almacen.get('negocios/n1/servicios/s1')!.activo = false;

    await servicio.subir(NEGOCIO, 's1', archivo());

    expect(imagenesDe(db)).toHaveLength(1);
  });

  it('un archivo que no es imagen responde 400 y uno de más de 5 MB, 413, sin escribir nada', async () => {
    const { db, storage, servicio } = preparar();
    const pdf = Buffer.from('%PDF-1.7 renombrado a .jpg');
    const grande = Buffer.concat([jpegValido(), Buffer.alloc(MAX_FOTO_BYTES)]);

    await expect(
      servicio.subir(NEGOCIO, 's1', { ...archivo(pdf), originalname: 'a.jpg' }),
    ).rejects.toThrowError(
      new BadRequestException(
        'El archivo debe ser una imagen JPEG, PNG o WebP válida.',
      ),
    );
    await expect(
      servicio.subir(NEGOCIO, 's1', archivo(grande)),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(servicio.subir(NEGOCIO, 's1', undefined)).rejects.toThrow(
      BadRequestException,
    );

    expect(storage.archivos.size).toBe(0);
    expect(imagenesDe(db)).toBeUndefined();
  });

  it('responde 404 si el servicio no existe y 404 si es de otro negocio, sin tocar nada', async () => {
    const { db, storage, servicio } = preparar();
    const ajenoAntes = structuredClone(
      db.almacen.get('negocios/n2/servicios/ajeno'),
    );

    await expect(
      servicio.subir(NEGOCIO, 'no-existe', archivo()),
    ).rejects.toThrowError(
      new NotFoundException('El servicio no existe en este negocio.'),
    );
    // 'ajeno' existe, pero en n2: para n1 es inexistente.
    await expect(
      servicio.subir(NEGOCIO, 'ajeno', archivo()),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(db.almacen.get('negocios/n2/servicios/ajeno')).toEqual(ajenoAntes);
    expect(db.almacen.has('negocios/n1/servicios/ajeno')).toBe(false);
    expect(storage.archivos.size).toBe(0);
  });

  it('responde 403 a una cuenta de cliente y a un negocio desactivado (RN-07, RN-08)', async () => {
    const { storage, servicio } = preparar();
    await expect(
      servicio.subir(CLIENTE, 's1', archivo()),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const desactivado = preparar({ negocio: { activo: false } });
    await expect(
      desactivado.servicio.subir(NEGOCIO, 's1', archivo()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.archivos.size).toBe(0);
    expect(desactivado.storage.archivos.size).toBe(0);
  });

  it('sin Supabase configurado responde 503 antes de subir o escribir nada', async () => {
    const { db, storage, servicio } = preparar();
    storage.configurado = false;

    await expect(
      servicio.subir(NEGOCIO, 's1', archivo()),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(storage.archivos.size).toBe(0);
    expect(imagenesDe(db)).toBeUndefined();
  });

  it('si Firestore falla después de subir, borra el archivo', async () => {
    const { db, storage, servicio } = preparar();
    const original = db.runTransaction.bind(db);
    let llamadas = 0;
    // La comprobación previa pasa; la transacción que anota la imagen falla.
    db.runTransaction = ((operacion: Parameters<typeof original>[0]) => {
      if (++llamadas === 2) throw new Error('Firestore caído');
      return original(operacion);
    }) as typeof db.runTransaction;

    await expect(servicio.subir(NEGOCIO, 's1', archivo())).rejects.toThrow(
      'Firestore caído',
    );

    db.runTransaction = original;
    expect(storage.archivos.size).toBe(0);
    expect(storage.eliminados).toHaveLength(1);
  });

  it('si el servicio se elimina durante la subida responde 404 y borra el archivo', async () => {
    const { db, storage, servicio } = preparar();
    const subir = storage.subir.bind(storage);
    storage.subir = async (...args) => {
      const url = await subir(...args);
      db.almacen.delete('negocios/n1/servicios/s1');
      return url;
    };

    await expect(
      servicio.subir(NEGOCIO, 's1', archivo()),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(storage.archivos.size).toBe(0);
  });
});

describe('ImagenesServicioService.eliminar', () => {
  it('quita la imagen del servicio y borra su archivo, sin tocar las demás', async () => {
    const { db, storage, servicio } = preparar();
    const a = await servicio.subir(NEGOCIO, 's1', archivo());
    const b = await servicio.subir(NEGOCIO, 's1', archivo(pngValido()));

    await servicio.eliminar(NEGOCIO, 's1', a.id);

    expect(imagenesDe(db)).toEqual([b]);
    expect(storage.archivos.has(`negocios/n1/servicios/s1/${a.id}.jpg`)).toBe(
      false,
    );
    expect(storage.archivos.has(`negocios/n1/servicios/s1/${b.id}.png`)).toBe(
      true,
    );
  });

  it('tras quitar una se puede subir otra aunque hubiera 3', async () => {
    const { db, servicio } = preparar();
    const subidas = [];
    for (let i = 0; i < 3; i++) {
      subidas.push(await servicio.subir(NEGOCIO, 's1', archivo()));
    }
    await servicio.eliminar(NEGOCIO, 's1', subidas[1].id);
    await servicio.subir(NEGOCIO, 's1', archivo());

    expect(imagenesDe(db)).toHaveLength(3);
  });

  it('responde 404 si la imagen no existe, si el servicio no existe o si son de otro negocio', async () => {
    const { db, storage, servicio } = preparar();
    const ajena = {
      id: 'img-ajena',
      url: construirUrlFoto(
        URL_SUPABASE,
        BUCKET,
        'negocios/n2/servicios/ajeno/img-ajena.jpg',
      ),
    };
    db.almacen.get('negocios/n2/servicios/ajeno')!.imagenes = [ajena];
    storage.archivos.set('negocios/n2/servicios/ajeno/img-ajena.jpg', {
      contenido: jpegValido(),
      contentType: 'image/jpeg',
    });
    const propia = await servicio.subir(NEGOCIO, 's1', archivo());

    await expect(
      servicio.eliminar(NEGOCIO, 's1', 'no-existe'),
    ).rejects.toThrowError(
      new NotFoundException('La imagen no existe en este servicio.'),
    );
    await expect(
      servicio.eliminar(NEGOCIO, 'no-existe', propia.id),
    ).rejects.toThrowError(
      new NotFoundException('El servicio no existe en este negocio.'),
    );
    // Servicio ajeno: n1 no puede quitar la imagen de n2 (RN-15).
    await expect(
      servicio.eliminar(NEGOCIO, 'ajeno', 'img-ajena'),
    ).rejects.toBeInstanceOf(NotFoundException);
    // Imagen ajena con el servicio propio: tampoco.
    await expect(
      servicio.eliminar(NEGOCIO, 's1', 'img-ajena'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(db.almacen.get('negocios/n2/servicios/ajeno')?.imagenes).toEqual([
      ajena,
    ]);
    expect(
      storage.archivos.has('negocios/n2/servicios/ajeno/img-ajena.jpg'),
    ).toBe(true);
    expect(imagenesDe(db)).toEqual([propia]);
  });

  it('no borra archivos fuera de la carpeta del servicio aunque la URL guardada apunte a otro lado', async () => {
    const { db, storage, servicio } = preparar();
    const ruta = 'negocios/n2/servicios/ajeno/secreto.jpg';
    storage.archivos.set(ruta, {
      contenido: jpegValido(),
      contentType: 'image/jpeg',
    });
    db.almacen.get('negocios/n1/servicios/s1')!.imagenes = [
      { id: 'x', url: construirUrlFoto(URL_SUPABASE, BUCKET, ruta) },
    ];

    await servicio.eliminar(NEGOCIO, 's1', 'x');

    expect(imagenesDe(db)).toEqual([]);
    expect(storage.archivos.has(ruta)).toBe(true);
  });

  it('403 a un cliente y 503 sin Supabase, sin cambiar nada', async () => {
    const { db, storage, servicio } = preparar();
    const imagen = await servicio.subir(NEGOCIO, 's1', archivo());

    await expect(
      servicio.eliminar(CLIENTE, 's1', imagen.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    storage.configurado = false;
    await expect(
      servicio.eliminar(NEGOCIO, 's1', imagen.id),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(imagenesDe(db)).toEqual([imagen]);
    expect(storage.archivos.size).toBe(1);
  });
});
