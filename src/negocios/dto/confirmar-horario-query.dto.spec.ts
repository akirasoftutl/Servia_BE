import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ConfirmarHorarioQueryDto } from './confirmar-horario-query.dto.js';

describe('ConfirmarHorarioQueryDto', () => {
  it('convierte "true" a booleano true', async () => {
    const dto = plainToInstance(ConfirmarHorarioQueryDto, {
      confirmar: 'true',
    });

    expect(dto.confirmar).toBe(true);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('trata un valor ausente como undefined y "false" como false', async () => {
    const ausente = plainToInstance(ConfirmarHorarioQueryDto, {});
    expect(ausente.confirmar).toBeUndefined();
    await expect(validate(ausente)).resolves.toHaveLength(0);

    const falso = plainToInstance(ConfirmarHorarioQueryDto, {
      confirmar: 'false',
    });
    expect(falso.confirmar).toBe(false);
    await expect(validate(falso)).resolves.toHaveLength(0);
  });
});
