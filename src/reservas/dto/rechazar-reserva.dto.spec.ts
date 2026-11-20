import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { RechazarReservaDto } from './rechazar-reserva.dto.js';

async function validarDto(dto: Partial<RechazarReservaDto>) {
  const instancia = plainToInstance(RechazarReservaDto, dto);
  return validate(instancia);
}

describe('RechazarReservaDto', () => {
  it('acepta un motivo válido', async () => {
    const errores = await validarDto({
      motivo: 'No hay disponibilidad en ese horario.',
    });
    expect(errores).toHaveLength(0);
  });

  it('recorta espacios en blanco del motivo', async () => {
    const instancia = plainToInstance(RechazarReservaDto, {
      motivo: '   Motivo con espacios suficientes   ',
    });
    const errores = await validate(instancia);
    expect(errores).toHaveLength(0);
    expect(instancia.motivo).toBe('Motivo con espacios suficientes');
  });

  it('rechaza si falta el motivo', async () => {
    const errores = await validarDto({});
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('motivo');
    expect(errores[0].constraints).toHaveProperty(
      'isNotEmpty',
      'El motivo es obligatorio.',
    );
  });

  it('rechaza si el motivo es vacío o solo espacios', async () => {
    const errores = await validarDto({ motivo: '    ' });
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('motivo');
    expect(errores[0].constraints).toHaveProperty(
      'isNotEmpty',
      'El motivo es obligatorio.',
    );
  });

  it('rechaza si el motivo no es texto', async () => {
    const errores = await validarDto({ motivo: 12345 as any });
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('motivo');
    expect(Object.values(errores[0].constraints ?? {})).toContain(
      'El motivo es obligatorio.',
    );
  });

  it('rechaza si el motivo tiene menos de 20 caracteres', async () => {
    const errores = await validarDto({ motivo: 'Motivo corto' });
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('motivo');
    expect(errores[0].constraints).toHaveProperty(
      'minLength',
      'El motivo debe tener al menos 20 caracteres.',
    );
  });

  it('acepta un motivo con exactamente 20 caracteres', async () => {
    const errores = await validarDto({ motivo: 'a'.repeat(20) });
    expect(errores).toHaveLength(0);
  });

  it('rechaza si el motivo excede los 500 caracteres', async () => {
    const errores = await validarDto({
      motivo: 'a'.repeat(501),
    });
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('motivo');
    expect(errores[0].constraints).toHaveProperty(
      'maxLength',
      'El motivo no puede exceder los 500 caracteres.',
    );
  });

  it('acepta un motivo con exactamente 500 caracteres', async () => {
    const errores = await validarDto({
      motivo: 'a'.repeat(500),
    });
    expect(errores).toHaveLength(0);
  });
});
