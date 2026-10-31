import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  ESTADOS_RESERVA,
  ListarReservasNegocioDto,
} from './listar-reservas-negocio.dto.js';

async function validar(datos: Record<string, unknown>) {
  return validate(plainToInstance(ListarReservasNegocioDto, datos));
}

describe('ListarReservasNegocioDto (MVP-22)', () => {
  it('usa límite 20 y no exige filtros', async () => {
    const dto = plainToInstance(ListarReservasNegocioDto, {});
    expect(dto.limite).toBe(20);
    expect(await validate(dto)).toEqual([]);
  });

  it.each(ESTADOS_RESERVA)('acepta el estado %s', async (estado) => {
    expect(await validar({ estado })).toEqual([]);
  });

  it('rechaza un estado desconocido', async () => {
    const errores = await validar({ estado: 'vencida' });
    expect(errores[0].constraints).toHaveProperty('isIn');
  });

  it.each(['2026-11-02', '2026-12-31'])(
    'acepta las fechas válidas %s',
    async (fecha) => {
      expect(await validar({ desde: fecha, hasta: fecha })).toEqual([]);
    },
  );

  it.each([
    ['desde', '02-11-2026'],
    ['desde', '2026-11-2'],
    ['hasta', '2026/11/02'],
    ['hasta', 20261102],
  ])('rechaza %s inválido: %s', async (campo, valor) => {
    const errores = await validar({ [campo]: valor });
    expect(errores.length).toBeGreaterThan(0);
  });

  it('acepta la vista de próximas', async () => {
    expect(await validar({ vista: 'proximas' })).toEqual([]);
  });

  it('rechaza una vista desconocida', async () => {
    const errores = await validar({ vista: 'todas' });
    expect(errores[0].constraints).toHaveProperty('isIn');
  });

  it.each([0, 51, 1.5, 'abc'])('rechaza el límite %s', async (limite) => {
    expect((await validar({ limite })).length).toBeGreaterThan(0);
  });

  it.each(['1', '50'])('convierte y acepta el límite %s', async (limite) => {
    const dto = plainToInstance(ListarReservasNegocioDto, { limite });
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
    expect(await validar({ cursor: 'reserva-1' })).toEqual([]);
    const errores = await validate(
      plainToInstance(ListarReservasNegocioDto, { extra: 'x' }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errores[0].constraints).toHaveProperty('whitelistValidation');
  });
});
