import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { AutocompletarQueryDto } from './autocompletar-query.dto.js';

async function validar(consulta: Record<string, unknown>) {
  const instancia = plainToInstance(AutocompletarQueryDto, consulta);
  const errores = await validate(instancia, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instancia, errores };
}

describe('AutocompletarQueryDto (Servia_BE#61)', () => {
  it('acepta q de 3 a 100 caracteres y la recorta', async () => {
    const { instancia, errores } = await validar({
      q: '  Blvd López Mateos  ',
      sesion: 'abc',
    });
    expect(errores).toHaveLength(0);
    expect(instancia.q).toBe('Blvd López Mateos');

    for (const q of ['abc', 'a'.repeat(100), `  ${'a'.repeat(100)}  `]) {
      expect((await validar({ q, sesion: 's' })).errores).toHaveLength(0);
    }
  });

  for (const [caso, q] of [
    ['2 letras', 'ab'],
    ['2 letras con espacios', '   ab   '],
    ['101 caracteres', 'a'.repeat(101)],
  ] as const) {
    it(`rechaza q con ${caso}`, async () => {
      const { errores } = await validar({ q, sesion: 's' });
      expect(errores).toHaveLength(1);
      expect(errores[0].property).toBe('q');
      expect(errores[0].constraints).toHaveProperty(
        'isLength',
        'La búsqueda q debe tener de 3 a 100 caracteres.',
      );
    });
  }

  for (const [caso, consulta] of [
    ['ausente', { sesion: 's' }],
    ['solo espacios', { q: '     ', sesion: 's' }],
  ] as const) {
    it(`rechaza q ${caso} como obligatoria`, async () => {
      const { errores } = await validar(consulta);
      expect(errores.map((e) => e.property)).toEqual(['q']);
      expect(errores[0].constraints).toHaveProperty(
        'isNotEmpty',
        'La búsqueda q es obligatoria.',
      );
    });
  }

  it('rechaza q que no es texto (parámetro repetido)', async () => {
    const { errores } = await validar({ q: ['abc', 'def'], sesion: 's' });
    expect(errores[0].constraints).toHaveProperty(
      'isString',
      'La búsqueda q debe ser un texto.',
    );
  });

  for (const [caso, sesion] of [
    ['ausente', undefined],
    ['vacía', ''],
    ['solo espacios', '   '],
  ] as const) {
    it(`rechaza sesion ${caso}`, async () => {
      const { errores } = await validar({ q: 'abc', sesion });
      expect(errores.map((e) => e.property)).toEqual(['sesion']);
      expect(errores[0].constraints).toHaveProperty(
        'isNotEmpty',
        'El parámetro sesion es obligatorio.',
      );
    });
  }

  it('acepta sesion de 36 caracteres y un UUID v4', async () => {
    for (const sesion of [
      'a'.repeat(36),
      '6f1c2a8e-3b4d-4e5f-9a0b-1c2d3e4f5a6b',
      'Abc_123-xyz',
    ]) {
      expect((await validar({ q: 'abc', sesion })).errores).toHaveLength(0);
    }
  });

  for (const [caso, sesion] of [
    ['de 37 caracteres', 'a'.repeat(37)],
    ['con espacio interno', 'abc def'],
    ['con acento', 'sesión'],
    ['con +', 'abc+def'],
    ['con /', 'abc/def'],
    ['con =', 'abc='],
  ] as const) {
    it(`rechaza sesion ${caso}`, async () => {
      const { errores } = await validar({ q: 'abc', sesion });
      expect(errores.map((e) => e.property)).toEqual(['sesion']);
      expect(errores[0].constraints).toHaveProperty(
        'matches',
        'El parámetro sesion debe tener de 1 a 36 caracteres: solo letras sin acento, números, guion (-) y guion bajo (_).',
      );
    });
  }
});
