import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { MAX_CATEGORIA_PERSONALIZADA } from '../categorias-servicio.util.js';
import { ActualizarServicioDto } from './actualizar-servicio.dto.js';
import { ConsultaCategoriasServicioDto } from './consulta-categorias-servicio.dto.js';
import { CrearServicioDto } from './crear-servicio.dto.js';

const base = {
  nombre: 'Corte clásico',
  descripcion: 'Lavado, corte y peinado.',
  precio: 150,
  duracionMin: 45,
};

async function errores<T extends object>(
  clase: new () => T,
  datos: Record<string, unknown>,
) {
  const dto = plainToInstance(clase, datos);
  const lista = await validate(dto);
  return {
    dto: dto as Record<string, unknown>,
    campos: lista.map((e) => e.property),
    mensajes: lista.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe.each([
  ['CrearServicioDto', CrearServicioDto],
  ['ActualizarServicioDto', ActualizarServicioDto],
] as const)('%s: categoría del servicio (HU-N28, HU-N34)', (_n, Clase) => {
  it('sin los campos es válido (opcionales)', async () => {
    expect((await errores(Clase, base)).campos).toEqual([]);
  });

  it('acepta null en ambos (null quita la categoría)', async () => {
    const r = await errores(Clase, {
      ...base,
      categoriaServicioId: null,
      categoriaPersonalizada: null,
    });
    expect(r.campos).toEqual([]);
    expect(r.dto.categoriaServicioId).toBeNull();
    expect(r.dto.categoriaPersonalizada).toBeNull();
  });

  it('recorta la personalizada (sin espacios al inicio ni al final)', async () => {
    const r = await errores(Clase, {
      ...base,
      categoriaPersonalizada: '  Novias  ',
    });
    expect(r.campos).toEqual([]);
    expect(r.dto.categoriaPersonalizada).toBe('Novias');
  });

  it('acepta exactamente 40 caracteres y rechaza 41', async () => {
    const justa = 'a'.repeat(MAX_CATEGORIA_PERSONALIZADA);
    expect(
      (await errores(Clase, { ...base, categoriaPersonalizada: justa })).campos,
    ).toEqual([]);
    const larga = await errores(Clase, {
      ...base,
      categoriaPersonalizada: justa + 'a',
    });
    expect(larga.campos).toEqual(['categoriaPersonalizada']);
    expect(larga.mensajes.join(' ')).toMatch(/40 caracteres/);
  });

  it('el límite se cuenta después de recortar', async () => {
    const r = await errores(Clase, {
      ...base,
      categoriaPersonalizada: ' ' + 'a'.repeat(40) + ' ',
    });
    expect(r.campos).toEqual([]);
  });

  it.each(['', '   ', '\t\n'])(
    'rechaza una personalizada vacía o solo espacios (%j)',
    async (valor) => {
      const r = await errores(Clase, {
        ...base,
        categoriaPersonalizada: valor,
      });
      expect(r.campos).toEqual(['categoriaPersonalizada']);
      expect(r.mensajes.join(' ')).toMatch(/espacios|vacía/i);
    },
  );

  it.each([123, true, ['x'], {}])(
    'rechaza una personalizada que no es texto (%j)',
    async (valor) => {
      expect(
        (await errores(Clase, { ...base, categoriaPersonalizada: valor }))
          .campos,
      ).toEqual(['categoriaPersonalizada']);
    },
  );

  it.each(['', '   ', 5, true, {}])(
    'rechaza un categoriaServicioId que no es un texto con contenido (%j)',
    async (valor) => {
      expect(
        (await errores(Clase, { ...base, categoriaServicioId: valor })).campos,
      ).toEqual(['categoriaServicioId']);
    },
  );
});

describe('ConsultaCategoriasServicioDto', () => {
  it('categoriaId es opcional', async () => {
    expect((await errores(ConsultaCategoriasServicioDto, {})).campos).toEqual(
      [],
    );
    expect(
      (
        await errores(ConsultaCategoriasServicioDto, {
          categoriaId: 'cabello-barba',
        })
      ).campos,
    ).toEqual([]);
  });

  it('rechaza un categoriaId vacío', async () => {
    expect(
      (await errores(ConsultaCategoriasServicioDto, { categoriaId: '' }))
        .campos,
    ).toEqual(['categoriaId']);
  });
});
