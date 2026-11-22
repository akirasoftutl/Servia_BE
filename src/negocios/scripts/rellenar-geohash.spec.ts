import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseService } from '../../comun/firebase/firebase.service.js';
import { FirestoreEnMemoria } from '../../../test/firestore-en-memoria.js';
import { codificarGeohash } from '../geohash.util.js';
import { rellenarGeohash } from './rellenar-geohash.js';

describe('HU-C93 relleno de geohash e índice', () => {
  it('C7 rellena solo ubicaciones válidas sin geohash, pagina y es idempotente', async () => {
    const db = new FirestoreEnMemoria();
    for (let i = 0; i < 205; i++)
      db.sembrar(`negocios/n${String(i).padStart(3, '0')}`, {
        nombre: 'Legado',
        ubicacion: { lat: 21, lng: -101 },
      });
    db.sembrar('negocios/null', {
      ubicacion: { lat: 21, lng: -101 },
      geohash: null,
    });
    db.sembrar('negocios/vacio', {
      ubicacion: { lat: 21, lng: -101 },
      geohash: '',
    });
    const omitidos = {
      existente: {
        ubicacion: { lat: 20, lng: -100 },
        geohash: 'conservar',
        nombre: 'Igual',
      },
      sinUbicacion: { nombre: 'Sin ubicación' },
      pinNull: { ubicacion: null },
      invalido: { ubicacion: { lat: 91, lng: -101 } },
      textual: { ubicacion: { lat: '21', lng: -101 } },
    };
    for (const [id, datos] of Object.entries(omitidos))
      db.sembrar(`negocios/${id}`, datos);
    const servicio = { firestore: () => db } as unknown as FirebaseService;
    expect(await rellenarGeohash(servicio)).toBe(207);
    expect(db.almacen.get('negocios/n204')).toEqual({
      nombre: 'Legado',
      ubicacion: { lat: 21, lng: -101 },
      geohash: codificarGeohash(21, -101),
    });
    for (const [id, datos] of Object.entries(omitidos))
      expect(db.almacen.get(`negocios/${id}`)).toEqual(datos);
    const versiones = [...db.versiones];
    expect(await rellenarGeohash(servicio)).toBe(0);
    expect([...db.versiones]).toEqual(versiones);
  });
  it('C7 relee el estado actual para no sobrescribir cambios concurrentes', async () => {
    const db = new FirestoreEnMemoria();
    db.sembrar('negocios/n1', { ubicacion: { lat: 21, lng: -101 } });
    const original = db.runTransaction.bind(db);
    vi.spyOn(db, 'runTransaction').mockImplementation(async (operacion) => {
      db.sembrar('negocios/n1', {
        ubicacion: { lat: 20, lng: -100 },
        geohash: 'nuevo',
      });
      return original(operacion);
    });
    expect(
      await rellenarGeohash({
        firestore: () => db,
      } as unknown as FirebaseService),
    ).toBe(0);
    expect(db.almacen.get('negocios/n1')!.geohash).toBe('nuevo');
  });
  it('C8 declara el índice compuesto usado por la consulta pública', () => {
    const config = JSON.parse(
      readFileSync(
        new URL('../../../firestore.indexes.json', import.meta.url),
        'utf8',
      ),
    );
    expect(config.indexes).toContainEqual({
      collectionGroup: 'negocios',
      queryScope: 'COLLECTION',
      fields: [
        { fieldPath: 'visible', order: 'ASCENDING' },
        { fieldPath: 'geohash', order: 'ASCENDING' },
      ],
    });
  });
});
