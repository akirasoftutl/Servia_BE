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
  it('rechaza cursor de 1503 bytes UTF-8 (501 euros)', async () => {
    const dto = plainToInstance(ListarNegociosDto, {
      cursor: '€'.repeat(501),
    });
    expect((await validate(dto)).length).toBeGreaterThan(0);
  });
  it('acepta cursor de 1500 bytes UTF-8 (500 euros)', async () => {
    const dto = plainToInstance(ListarNegociosDto, {
      cursor: '€'.repeat(500),
    });
    expect(await validate(dto)).toEqual([]);
  });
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

describe('MVP-14 C6 y F1: parámetros de búsqueda', () => {
  it.each(['a', 'a'.repeat(51), 42])('rechaza q inválido %s', async (q) => {
    expect(
      (await validate(plainToInstance(ListarNegociosDto, { q }))).length,
    ).toBeGreaterThan(0);
  });
  it.each(['co', 'a'.repeat(50)])(
    'acepta q de 2 a 50 caracteres',
    async (q) => {
      expect(await validate(plainToInstance(ListarNegociosDto, { q }))).toEqual(
        [],
      );
    },
  );
  it.each(['', '   '])('trata q vacío como ausente', async (q) => {
    const dto = plainToInstance(ListarNegociosDto, { q });
    expect(dto.q).toBeUndefined();
    expect(await validate(dto)).toEqual([]);
  });
  it('F1 valida la longitud después de trim', async () => {
    const errores = await validate(
      plainToInstance(ListarNegociosDto, { q: ' a ' }),
    );
    expect(errores[0].constraints).toHaveProperty('minLength');
  });
  it('F1 conserva q recortado válido', async () => {
    const dto = plainToInstance(ListarNegociosDto, { q: '  co  ' });
    expect(dto.q).toBe('co');
    expect(await validate(dto)).toEqual([]);
  });
  it.each(['', '/', '.', '..', '__x__', 123, 'a'.repeat(1501)])(
    'rechaza categoría inválida',
    async (categoriaId) => {
      expect(
        (await validate(plainToInstance(ListarNegociosDto, { categoriaId })))
          .length,
      ).toBeGreaterThan(0);
    },
  );
  it('acepta categoría válida y rechaza parámetros extra', async () => {
    expect(
      await validate(
        plainToInstance(ListarNegociosDto, { categoriaId: 'cabello' }),
      ),
    ).toEqual([]);
    const errores = await validate(
      plainToInstance(ListarNegociosDto, { extra: 'x' }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errores[0].constraints).toHaveProperty('whitelistValidation');
  });
  it('HU-C21 no pide orden por omisión', async () => {
    const dto = plainToInstance(ListarNegociosDto, {});
    expect(dto.orden).toBeUndefined();
    expect(await validate(dto)).toEqual([]);
  });
  it.each(['nombre', 'recientes'])('HU-C21 acepta orden %s', async (orden) => {
    expect(
      await validate(plainToInstance(ListarNegociosDto, { orden })),
    ).toEqual([]);
  });
  it.each(['precio', '', 'NOMBRE', 'recientes,nombre', 123])(
    'HU-C21 rechaza orden %s con mensaje en español',
    async (orden) => {
      const errores = await validate(
        plainToInstance(ListarNegociosDto, { orden }),
      );
      expect(errores).toHaveLength(1);
      expect(errores[0].property).toBe('orden');
      expect(Object.values(errores[0].constraints ?? {})).toContain(
        'El orden debe ser nombre o recientes.',
      );
    },
  );
});
