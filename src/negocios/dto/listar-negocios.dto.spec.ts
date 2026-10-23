import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ListarNegociosDto } from './listar-negocios.dto.js';

describe('ListarNegociosDto (C5)', () => {
  it('usa límite 20 sin parámetros', async () => {
    const dto = plainToInstance(ListarNegociosDto, {});
    expect(dto.limite).toBe(20);
    expect(await validate(dto)).toEqual([]);
  });
  it.each([0, 51, 1.5, 'abc'])('rechaza límite %s', async (limite) => {
    expect(
      (await validate(plainToInstance(ListarNegociosDto, { limite }))).length,
    ).toBeGreaterThan(0);
  });
  it.each(['', 'negocios/id', 123, '.', '..', '__x__', 'a'.repeat(1501)])(
    'rechaza cursor %s',
    async (cursor) => {
      expect(
        (await validate(plainToInstance(ListarNegociosDto, { cursor }))).length,
      ).toBeGreaterThan(0);
    },
  );
  it.each(['1', '50'])(
    'convierte y acepta límite %s y cursor válido',
    async (limite) => {
      const dto = plainToInstance(ListarNegociosDto, {
        limite,
        cursor: 'ultimo-id',
      });
      expect(dto.limite).toBe(Number(limite));
      expect(await validate(dto)).toEqual([]);
    },
  );
});
