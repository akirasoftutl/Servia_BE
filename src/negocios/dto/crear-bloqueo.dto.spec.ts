import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CrearBloqueoDto } from './crear-bloqueo.dto.js';

async function validarDto(dto: Partial<CrearBloqueoDto>) {
  const instancia = plainToInstance(CrearBloqueoDto, dto);
  return validate(instancia);
}

function camposConError(errores: Awaited<ReturnType<typeof validarDto>>) {
  return errores.map((error) => error.property);
}

describe('CrearBloqueoDto', () => {
  it('acepta fechaInicio válida sola', async () => {
    const errores = await validarDto({ fechaInicio: '2026-11-02' });
    expect(errores).toHaveLength(0);
  });

  it('acepta rango de fechas con motivo', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      fechaFin: '2026-11-04',
      motivo: 'Vacaciones de invierno',
    });
    expect(errores).toHaveLength(0);
  });

  it('acepta horas dentro de una fecha', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      horaInicio: '14:00',
      horaFin: '15:30',
      motivo: 'Cita médica',
    });
    expect(errores).toHaveLength(0);
  });

  it('rechaza si falta fechaInicio', async () => {
    const errores = await validarDto({});
    expect(camposConError(errores)).toContain('fechaInicio');
  });

  it('rechaza formato inválido en fechaInicio', async () => {
    const errores = await validarDto({ fechaInicio: '02/11/2026' });
    expect(camposConError(errores)).toContain('fechaInicio');
  });

  it('rechaza formato inválido en fechaFin', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      fechaFin: '20261104',
    });
    expect(camposConError(errores)).toContain('fechaFin');
  });

  it('rechaza formato inválido en horaInicio', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      horaInicio: '25:00',
    });
    expect(camposConError(errores)).toContain('horaInicio');
  });

  it('rechaza formato inválido en horaFin', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      horaFin: '14:65',
    });
    expect(camposConError(errores)).toContain('horaFin');
  });

  it('rechaza motivo que exceda 200 caracteres', async () => {
    const errores = await validarDto({
      fechaInicio: '2026-11-02',
      motivo: 'a'.repeat(201),
    });
    expect(camposConError(errores)).toContain('motivo');
  });
});
