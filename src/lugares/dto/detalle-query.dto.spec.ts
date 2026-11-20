import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { DetalleQueryDto } from './detalle-query.dto.js';

async function validar(consulta: Record<string, unknown>) {
  const instancia = plainToInstance(DetalleQueryDto, consulta);
  const errores = await validate(instancia, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instancia, errores };
}

describe('DetalleQueryDto (Servia_BE#96)', () => {
  it('acepta lugarId de 1 a 300 caracteres, lo recorta y acepta una sesion válida', async () => {
    const { instancia, errores } = await validar({
      lugarId: '  ChIJ_abc  ',
      sesion: ' sesion-1 ',
    });
    expect(errores).toHaveLength(0);
    expect(instancia.lugarId).toBe('ChIJ_abc');
    expect(instancia.sesion).toBe('sesion-1');
    for (const lugarId of ['a', 'a'.repeat(300)]) {
      expect((await validar({ lugarId, sesion: 's' })).errores).toHaveLength(0);
    }
  });

  for (const [caso, lugarId, restriccion] of [
    ['ausente', undefined, 'isNotEmpty'],
    ['vacío', '', 'isNotEmpty'],
    ['solo espacios', '   ', 'isNotEmpty'],
    ['de 301 caracteres', 'a'.repeat(301), 'isLength'],
    ['repetido', ['a', 'b'], 'isString'],
  ] as const) {
    it(`rechaza lugarId ${caso}`, async () => {
      const { errores } = await validar({ lugarId, sesion: 's' });
      expect(errores.map((e) => e.property)).toEqual(['lugarId']);
      expect(errores[0].constraints).toHaveProperty(restriccion);
    });
  }

  for (const [caso, sesion] of [
    ['ausente', undefined],
    ['solo espacios', '   '],
    ['de 37 caracteres', 'a'.repeat(37)],
    ['con espacio interno', 'abc def'],
    ['con +', 'abc+def'],
  ] as const) {
    it(`rechaza sesion ${caso}`, async () => {
      const { errores } = await validar({ lugarId: 'abc', sesion });
      expect(errores.map((e) => e.property)).toEqual(['sesion']);
    });
  }
});
