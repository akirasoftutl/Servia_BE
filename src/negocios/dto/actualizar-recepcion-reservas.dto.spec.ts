import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ActualizarRecepcionReservasDto } from './actualizar-recepcion-reservas.dto.js';

async function validarDto(dto: any) {
  const instancia = plainToInstance(ActualizarRecepcionReservasDto, dto);
  return validate(instancia);
}

function camposConError(errores: Awaited<ReturnType<typeof validarDto>>) {
  return errores.map((error) => error.property);
}

describe('ActualizarRecepcionReservasDto (MVP-12, Issue #37)', () => {
  it('acepta aceptaReservas: true', async () => {
    const errores = await validarDto({ aceptaReservas: true });
    expect(errores).toHaveLength(0);
  });

  it('acepta aceptaReservas: false', async () => {
    const errores = await validarDto({ aceptaReservas: false });
    expect(errores).toHaveLength(0);
  });

  it('rechaza si falta el campo aceptaReservas (400)', async () => {
    const errores = await validarDto({});
    expect(camposConError(errores)).toContain('aceptaReservas');
  });

  it('rechaza si aceptaReservas es una cadena de texto como "no" (400)', async () => {
    const errores = await validarDto({ aceptaReservas: 'no' });
    expect(camposConError(errores)).toContain('aceptaReservas');
  });

  it('rechaza si aceptaReservas es un número como 1 (400)', async () => {
    const errores = await validarDto({ aceptaReservas: 1 });
    expect(camposConError(errores)).toContain('aceptaReservas');
  });

  it('rechaza si aceptaReservas es null (400)', async () => {
    const errores = await validarDto({ aceptaReservas: null });
    expect(camposConError(errores)).toContain('aceptaReservas');
  });
});
