import { describe, expect, it } from 'vitest';
import { ALFABETO_FOLIO, FORMATO_FOLIO, generarFolio } from './folio.util.js';

describe('generarFolio', () => {
  it('genera SRV- y 6 caracteres sin 0, O, 1 ni I', () => {
    for (let i = 0; i < 500; i++) {
      const folio = generarFolio();
      expect(folio).toMatch(FORMATO_FOLIO);
      expect(folio.slice(4)).not.toMatch(/[0O1I]/);
    }
  });

  it('el alfabeto no incluye caracteres confundibles', () => {
    expect(ALFABETO_FOLIO).not.toMatch(/[0O1I]/);
    expect(new Set(ALFABETO_FOLIO).size).toBe(ALFABETO_FOLIO.length);
  });

  it('usa todo el alfabeto, incluidos los extremos', () => {
    expect(generarFolio(() => 0)).toBe('SRV-AAAAAA');
    expect(generarFolio((maximo) => maximo - 1)).toBe('SRV-999999');
  });
});
