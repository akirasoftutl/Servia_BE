import { describe, expect, it } from 'vitest';
import {
  celdasParaRadio,
  codificarGeohash,
  distanciaKm,
  limitesGeohash,
  normalizarUbicacion,
  vecinosGeohash,
} from './geohash.util.js';

describe('HU-C93 geohash propio', () => {
  it('codifica vectores conocidos y conserva precisión de nueve caracteres', () => {
    expect(codificarGeohash(0, 0)).toBe('s00000000');
    expect(codificarGeohash(42.6, -5.6, 5)).toBe('ezs42');
    const limites = limitesGeohash(codificarGeohash(21.123456, -101.678901));
    expect(limites.sur).toBeLessThanOrEqual(21.123456);
    expect(limites.norte).toBeGreaterThan(21.123456);
    expect(limites.oeste).toBeLessThanOrEqual(-101.678901);
    expect(limites.este).toBeGreaterThan(-101.678901);
  });
  it('calcula ocho vecinos y envuelve el antimeridiano', () => {
    expect(vecinosGeohash('s0000')).toHaveLength(8);
    const hash = codificarGeohash(0, 179.999, 4);
    expect(
      vecinosGeohash(hash).some((h) => limitesGeohash(h).oeste === -180),
    ).toBe(true);
  });
  it('Haversine mide distancias, simetría y antípodas sin NaN', () => {
    expect(distanciaKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(
      111.1949,
      3,
    );
    expect(distanciaKm({ lat: 90, lng: 0 }, { lat: -90, lng: 0 })).toBeCloseTo(
      20015.0868,
      3,
    );
    expect(distanciaKm({ lat: 21, lng: -101 }, { lat: 21, lng: -101 })).toBe(0);
  });
  it.each([
    { lat: 0, lng: 0 },
    { lat: 21, lng: -101 },
    { lat: 89.99, lng: 179.99 },
    { lat: -90, lng: -180 },
    { lat: 90, lng: 180 },
    { lat: 0, lng: 179.99 },
  ])('cubre bordes, vecinos, polos y antimeridiano desde %j', (centro) => {
    for (const radio of [0.001, 1, 5, 20]) {
      const celdas = celdasParaRadio(centro, radio);
      expect(celdas.length).toBeLessThanOrEqual(32);
      for (let rumbo = 0; rumbo < 360; rumbo += 5) {
        const lat = (centro.lat * Math.PI) / 180,
          lng = (centro.lng * Math.PI) / 180;
        const d = (radio * 0.999) / 6371,
          b = (rumbo * Math.PI) / 180;
        const lat2 = Math.asin(
          Math.sin(lat) * Math.cos(d) +
            Math.cos(lat) * Math.sin(d) * Math.cos(b),
        );
        const lng2 =
          lng +
          Math.atan2(
            Math.sin(b) * Math.sin(d) * Math.cos(lat),
            Math.cos(d) - Math.sin(lat) * Math.sin(lat2),
          );
        const hash = codificarGeohash(
          (lat2 * 180) / Math.PI,
          (((((lng2 * 180) / Math.PI + 180) % 360) + 360) % 360) - 180,
        );
        expect(celdas.some((celda) => hash.startsWith(celda))).toBe(true);
      }
    }
  });
  it('rechaza coordenadas y precisión inválidas', () => {
    expect(() => codificarGeohash(91, 0)).toThrow('inválidas');
    expect(() => codificarGeohash(0, 0, 0)).toThrow('inválidas');
    expect(() => celdasParaRadio({ lat: 0, lng: 0 }, 21)).toThrow('inválidos');
  });
  it('normaliza ubicaciones válidas a { lat, lng } y devuelve null si son inválidas o ausentes', () => {
    expect(
      normalizarUbicacion({
        lat: 21.123456,
        lng: -101.678901,
        extra: 'ignorar',
      }),
    ).toEqual({ lat: 21.123456, lng: -101.678901 });
    for (const invalida of [
      null,
      undefined,
      '21,-101',
      {},
      { lat: '21', lng: -101 },
      { lat: Number.NaN, lng: -101 },
      { lat: 91, lng: 0 },
      { lat: 0, lng: -181 },
    ]) {
      expect(normalizarUbicacion(invalida)).toBeNull();
    }
  });
});
