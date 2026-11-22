import { describe, expect, it } from 'vitest';
import { FirestoreEnMemoria } from './firestore-en-memoria.js';

describe('Cursores inclusivos de Firestore en memoria (HU-C93)', () => {
  it('preserva cursores al encadenar filtros, orden y límite e incluye todos los empates', async () => {
    const db = new FirestoreEnMemoria();
    for (const [id, geohash, visible] of [
      ['a', 'aaa', true],
      ['b', 'bbb', true],
      ['c', 'bbb', true],
      ['d', 'ccc', true],
      ['e', 'bbb', false],
    ] as const)
      db.sembrar(`negocios/${id}`, { geohash, visible });
    const consulta = db
      .collection('negocios')
      .startAt('bbb')
      .endAt('bbb')
      .where('visible', '==', true)
      .orderBy('geohash')
      .limit(10);
    expect((await consulta.get()).docs.map((doc) => doc.id)).toEqual([
      'b',
      'c',
    ]);
    expect(
      (
        await db
          .collection('negocios')
          .orderBy('geohash', 'desc')
          .startAt('ccc')
          .endAt('bbb')
          .get()
      ).docs.map((doc) => doc.id),
    ).toEqual(['d', 'b', 'c', 'e']);
  });
});
