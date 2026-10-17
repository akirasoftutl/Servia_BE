import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ActualizarServicioDto } from './actualizar-servicio.dto.js';
import { CambiarEstadoServicioDto } from './cambiar-estado-servicio.dto.js';

const servicioValido = {
  nombre: 'Corte clásico',
  descripcion: 'Lavado, corte y peinado.',
  precio: 150,
  duracionMin: 45,
};

async function camposConError<T extends object>(
  clase: new () => T,
  datos: Record<string, unknown>,
): Promise<string[]> {
  const dto = plainToInstance(clase, datos);
  const errores = await validate(dto);
  return errores.map((e) => e.property);
}

describe('ActualizarServicioDto (MVP-09: mismas validaciones que MVP-07)', () => {
  it('acepta un servicio válido', async () => {
    expect(await camposConError(ActualizarServicioDto, servicioValido)).toEqual([]);
  });

  it('acepta precio 0 (RN-19: igual o mayor a cero)', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, precio: 0 }),
    ).toEqual([]);
  });

  it('rechaza precio negativo (RN-19)', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, precio: -1 }),
    ).toEqual(['precio']);
  });

  it('rechaza precio que no es número', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, precio: 'abc' }),
    ).toEqual(['precio']);
  });

  it('rechaza duración 0 (RN-20: mayor a cero)', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, duracionMin: 0 }),
    ).toEqual(['duracionMin']);
  });

  it('rechaza duración con decimales', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, duracionMin: 30.5 }),
    ).toEqual(['duracionMin']);
  });

  it('rechaza nombre vacío o solo espacios (RN-18)', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, nombre: '' }),
    ).toContain('nombre');
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, nombre: '   ' }),
    ).toContain('nombre');
  });

  it('rechaza descripción vacía o solo espacios (RN-18)', async () => {
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, descripcion: '' }),
    ).toContain('descripcion');
    expect(
      await camposConError(ActualizarServicioDto, { ...servicioValido, descripcion: '   ' }),
    ).toContain('descripcion');
  });

  it('rechaza nombre de más de 100 y descripción de más de 500 caracteres', async () => {
    expect(
      await camposConError(ActualizarServicioDto, {
        ...servicioValido,
        nombre: 'a'.repeat(101),
      }),
    ).toEqual(['nombre']);
    expect(
      await camposConError(ActualizarServicioDto, {
        ...servicioValido,
        descripcion: 'a'.repeat(501),
      }),
    ).toEqual(['descripcion']);
  });

  it('rechaza si faltan campos obligatorios', async () => {
    const campos = await camposConError(ActualizarServicioDto, {});
    expect(campos.sort()).toEqual(['descripcion', 'duracionMin', 'nombre', 'precio']);
  });

  it('recorta espacios al inicio y al final del nombre y la descripción', () => {
    const dto = plainToInstance(ActualizarServicioDto, {
      ...servicioValido,
      nombre: '  Corte  ',
      descripcion: '  Desc  ',
    });
    expect(dto.nombre).toBe('Corte');
    expect(dto.descripcion).toBe('Desc');
  });
});

describe('CambiarEstadoServicioDto', () => {
  it('acepta true y false', async () => {
    expect(await camposConError(CambiarEstadoServicioDto, { activo: true })).toEqual([]);
    expect(await camposConError(CambiarEstadoServicioDto, { activo: false })).toEqual([]);
  });

  it('rechaza valores que no son booleanos o si falta activo', async () => {
    expect(await camposConError(CambiarEstadoServicioDto, { activo: 'true' })).toEqual(['activo']);
    expect(await camposConError(CambiarEstadoServicioDto, { activo: 1 })).toEqual(['activo']);
    expect(await camposConError(CambiarEstadoServicioDto, {})).toEqual(['activo']);
  });
});