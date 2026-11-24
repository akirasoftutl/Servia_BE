/** Geohash propio para HU-C93; no depende de servicios ni de bibliotecas nuevas. */
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const RADIO_TIERRA_KM = 6371;
const radianes = (grados: number) => (grados * Math.PI) / 180;
const grados = (rad: number) => (rad * 180) / Math.PI;
const envolver = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
export type Coordenadas = { lat: number; lng: number };

export function esCoordenadas(valor: unknown): valor is Coordenadas {
  if (!valor || typeof valor !== 'object') return false;
  const { lat, lng } = valor as Coordenadas;
  return (
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180
  );
}

export function normalizarUbicacion(valor: unknown): Coordenadas | null {
  return esCoordenadas(valor) ? { lat: valor.lat, lng: valor.lng } : null;
}

export function codificarGeohash(
  lat: number,
  lng: number,
  precision = 9,
): string {
  if (
    !esCoordenadas({ lat, lng }) ||
    !Number.isInteger(precision) ||
    precision < 1 ||
    precision > 9
  )
    throw new Error('Coordenadas o precisión de geohash inválidas.');
  const limites = [
    [-180, 180],
    [-90, 90],
  ];
  const punto = [lng, lat];
  let hash = '',
    valor = 0;
  for (let bit = 0; bit < precision * 5; bit++) {
    const eje = bit % 2;
    const mitad = (limites[eje][0] + limites[eje][1]) / 2;
    const alto = punto[eje] >= mitad;
    valor = valor * 2 + Number(alto);
    limites[eje][alto ? 0 : 1] = mitad;
    if (bit % 5 === 4) {
      hash += BASE32[valor];
      valor = 0;
    }
  }
  return hash;
}

export function limitesGeohash(hash: string): {
  sur: number;
  norte: number;
  oeste: number;
  este: number;
} {
  if (!/^[0-9bcdefghjkmnpqrstuvwxyz]{1,9}$/.test(hash))
    throw new Error('Geohash inválido.');
  const limites = [
    [-180, 180],
    [-90, 90],
  ];
  let bit = 0;
  for (const caracter of hash) {
    const valor = BASE32.indexOf(caracter);
    for (let mascara = 16; mascara >= 1; mascara /= 2) {
      const eje = bit++ % 2;
      limites[eje][valor & mascara ? 0 : 1] =
        (limites[eje][0] + limites[eje][1]) / 2;
    }
  }
  return {
    sur: limites[1][0],
    norte: limites[1][1],
    oeste: limites[0][0],
    este: limites[0][1],
  };
}

export function vecinosGeohash(hash: string): string[] {
  const { sur, norte, oeste, este } = limitesGeohash(hash);
  const vecinos = new Set<string>();
  for (const y of [-1, 0, 1])
    for (const x of [-1, 0, 1]) {
      const lat = (sur + norte) / 2 + y * (norte - sur);
      if ((x || y) && Math.abs(lat) <= 90)
        vecinos.add(
          codificarGeohash(
            lat,
            envolver((oeste + este) / 2 + x * (este - oeste)),
            hash.length,
          ),
        );
    }
  return [...vecinos];
}

export function distanciaKm(a: Coordenadas, b: Coordenadas): number {
  const h =
    Math.sin(radianes(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radianes(a.lat)) *
      Math.cos(radianes(b.lat)) *
      Math.sin(radianes(b.lng - a.lng) / 2) ** 2;
  return 2 * RADIO_TIERRA_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * Cubre la envolvente esférica del radio con prefijos, incluidos antimeridiano
 * y polos. La precisión se reduce hasta que cada dimensión cabe en una celda
 * (salvo longitud global en polos). Luego se enumeran TODAS las intersecciones;
 * nueve vecinos de precisión fija no bastan para radios de hasta 20 km.
 * Haversine debe filtrar los falsos positivos de esta envolvente.
 */
export function celdasParaRadio(
  centro: Coordenadas,
  radioKm: number,
): string[] {
  if (
    !esCoordenadas(centro) ||
    !Number.isFinite(radioKm) ||
    radioKm <= 0 ||
    radioKm > 20
  )
    throw new Error('Centro o radio inválidos.');
  const angular = radioKm / RADIO_TIERRA_KM;
  const sur = Math.max(-90, centro.lat - grados(angular));
  const norte = Math.min(90, centro.lat + grados(angular));
  const deltaLng =
    sur === -90 || norte === 90
      ? 180
      : grados(
          Math.asin(
            Math.min(1, Math.sin(angular) / Math.cos(radianes(centro.lat))),
          ),
        );
  const oeste = envolver(centro.lng - deltaLng);
  const este = envolver(centro.lng + deltaLng);
  const rangos =
    deltaLng === 180
      ? [[-180, 180]]
      : oeste <= este
        ? [[oeste, este]]
        : [
            [oeste, 180],
            [-180, este],
          ];
  let precision = 9;
  const dimensiones = (p: number) => ({
    ancho: 360 / 2 ** Math.ceil((p * 5) / 2),
    alto: 180 / 2 ** Math.floor((p * 5) / 2),
  });
  while (precision > 1) {
    const { ancho, alto } = dimensiones(precision);
    if (alto >= norte - sur && ancho >= deltaLng * 2) break;
    precision--;
  }
  const { ancho, alto } = dimensiones(precision);
  const fila = (lat: number) =>
    Math.min(180 / alto - 1, Math.floor((lat + 90) / alto));
  const columna = (lng: number) =>
    Math.min(360 / ancho - 1, Math.floor((lng + 180) / ancho));
  const celdas = new Set<string>();
  for (let y = fila(sur); y <= fila(norte); y++) {
    for (const [desde, hasta] of rangos) {
      for (let x = columna(desde); x <= columna(hasta); x++) {
        celdas.add(
          codificarGeohash(
            -90 + (y + 0.5) * alto,
            -180 + (x + 0.5) * ancho,
            precision,
          ),
        );
      }
    }
  }
  return [...celdas];
}
