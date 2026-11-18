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

  it('acepta sesion de 64 caracteres y rechaza la de 65', async () => {
    expect(
      (await validar({ q: 'abc', sesion: 'a'.repeat(64) })).errores,
    ).toHaveLength(0);
    const { errores } = await validar({ q: 'abc', sesion: 'a'.repeat(65) });
    expect(errores[0].constraints).toHaveProperty(
      'maxLength',
      'El parámetro sesion debe tener como máximo 64 caracteres.',
    );
  });
});
