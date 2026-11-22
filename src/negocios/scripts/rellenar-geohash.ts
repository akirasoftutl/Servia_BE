import {
  FieldPath,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { FirebaseService } from '../../comun/firebase/firebase.service.js';
import { codificarGeohash, esCoordenadas } from '../geohash.util.js';

/** HU-C93: idempotente, paginado y sin sustituir hashes existentes ni ubicaciones. */
export async function rellenarGeohash(
  firebase: FirebaseService,
): Promise<number> {
  const db = firebase.firestore();
  let ultimo: QueryDocumentSnapshot | undefined;
  let actualizados = 0;
  for (;;) {
    let consulta = db
      .collection('negocios')
      .orderBy(FieldPath.documentId())
      .limit(200);
    if (ultimo) consulta = consulta.startAfter(ultimo);
    const pagina = await consulta.get();
    for (const documento of pagina.docs) {
      // Releer dentro de la transacción evita sobrescribir un pin/hash editado mientras se rellena.
      const actualizado = await db.runTransaction(async (tx) => {
        const actual = await tx.get(documento.ref);
        const datos = actual.data();
        if (
          !datos ||
          !esCoordenadas(datos.ubicacion) ||
          (datos.geohash != null && datos.geohash !== '')
        )
          return false;
        tx.update(documento.ref, {
          geohash: codificarGeohash(datos.ubicacion.lat, datos.ubicacion.lng),
        });
        return true;
      });
      if (actualizado) actualizados++;
    }
    if (pagina.size < 200) return actualizados;
    ultimo = pagina.docs.at(-1);
  }
}
