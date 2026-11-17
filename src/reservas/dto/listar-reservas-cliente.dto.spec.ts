import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ListarReservasClienteDto } from './listar-reservas-cliente.dto.js';

const validar = (datos: Record<string, unknown>) =>
  validate(plainToInstance(ListarReservasClienteDto, datos));

describe('ListarReservasClienteDto (Mis reservas)', () => {
  it('usa vista proximas y límite 20 por defecto', async () => {
    const dto = plainToInstance(ListarReservasClienteDto, {});
    expect(dto.vista).toBe('proximas');
    expect(dto.limite).toBe(20);
    expect(await validate(dto)).toEqual([]);
  });

  it.each(['proximas', 'historial'] as const)(
    'acepta la vista %s',
    async (vista) => {
      expect(await validar({ vista })).toEqual([]);
    },
  );

  it('rechaza una vista desconocida', async () => {
    const errores = await validar({ vista: 'todas' });
    expect(errores[0].constraints).toHaveProperty('isIn');
  });

  it.each([0, 51, 1.5, 'abc'])('rechaza el límite %s', async (limite) => {
    expect((await validar({ limite })).length).toBeGreaterThan(0);
  });

  it.each(['1', '50'])('convierte y acepta el límite %s', async (limite) => {
    const dto = plainToInstance(ListarReservasClienteDto, { limite });
    expect(dto.limite).toBe(Number(limite));
    expect(await validate(dto)).toEqual([]);
  });

  it.each(['', 'reservas/id', '.', '..', '__x__', 'a'.repeat(1501)])(
    'rechaza el cursor %s',
    async (cursor) => {
      expect((await validar({ cursor })).length).toBeGreaterThan(0);
    },
  );

  it('acepta un cursor válido y rechaza parámetros extra', async () => {
    expect(await validar({ cursor: 'res_123abc' })).toEqual([]);
    const errores = await validate(
      plainToInstance(ListarReservasClienteDto, { clienteUid: 'otro' }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errores[0].constraints).toHaveProperty('whitelistValidation');
  });
});
