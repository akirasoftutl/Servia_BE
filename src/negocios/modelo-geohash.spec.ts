import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { codificarGeohash } from './geohash.util.js';

it('HU-C93 mantiene el ejemplo del modelo de datos consistente con ubicación y geohash', () => {
  const texto = readFileSync(
    new URL('../../docs/modelo-de-datos.md', import.meta.url),
    'utf8',
  );
  const seccion = texto.split('## 7. `negocios/{id}`')[1].split('## 8.')[0];
  const ejemplo = JSON.parse(
    seccion.split('### Ejemplo')[1].split('```json')[1].split('```')[0],
  );
  expect(ejemplo.geohash).toBe(
    codificarGeohash(ejemplo.ubicacion.lat, ejemplo.ubicacion.lng),
  );
  expect(seccion).toContain('npm run rellenar:geohash');
  expect(seccion).toContain('firebase deploy --only firestore');
});
