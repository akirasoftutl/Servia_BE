import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DireccionDto, ESTADOS_MEXICO } from './dto/direccion.dto.js';
import {
  armarDireccionTexto,
  esDireccionCompleta,
  leerDireccion,
} from './direccion.util.js';

export const direccion = {
  calle: 'Blvd. Adolfo López Mateos',
  numeroExterior: '123',
  numeroInterior: '4',
  colonia: 'Centro',
  codigoPostal: '37000',
  municipio: 'León',
  estado: 'Guanajuato',
};

describe('Dirección del negocio', () => {
  it('recorta todos los campos y arma el texto con y sin interior', () => {
    const dto = plainToInstance(
      DireccionDto,
      Object.fromEntries(
        Object.entries(direccion).map(([k, v]) => [k, ` ${v} `]),
      ),
    );
    expect(validateSync(dto)).toEqual([]);
    expect(dto).toEqual(direccion);
    expect(armarDireccionTexto(dto)).toBe(
      'Blvd. Adolfo López Mateos 123 Int. 4, Col. Centro, 37000, León, Guanajuato',
    );
    expect(
      armarDireccionTexto({ ...direccion, numeroInterior: undefined }),
    ).not.toContain('Int.');
  });
  it('acepta exactamente 32 entidades', () => {
    expect(new Set(ESTADOS_MEXICO).size).toBe(32);
    for (const estado of ESTADOS_MEXICO)
      expect(esDireccionCompleta({ ...direccion, estado })).toBe(true);
  });
  it('rechaza cualquier campo obligatorio faltante y estructuras inválidas', () => {
    for (const campo of [
      'calle',
      'numeroExterior',
      'colonia',
      'codigoPostal',
      'municipio',
      'estado',
    ]) {
      const parcial: Record<string, unknown> = { ...direccion };
      delete parcial[campo];
      expect(esDireccionCompleta(parcial)).toBe(false);
    }
    for (const valor of [
      'texto',
      null,
      [],
      {},
      { ...direccion, estado: 'Texas' },
      { ...direccion, codigoPostal: '1234' },
      { ...direccion, codigoPostal: '123456' },
      { ...direccion, codigoPostal: '12a45' },
    ])
      expect(esDireccionCompleta(valor)).toBe(false);
  });
  it.each([
    ['calle', 2, 100],
    ['numeroExterior', 1, 10],
    ['colonia', 2, 80],
    ['municipio', 2, 80],
  ] as const)('respeta los límites de %s', (campo, min, max) => {
    for (const largo of [min, max])
      expect(
        esDireccionCompleta({ ...direccion, [campo]: 'a'.repeat(largo) }),
      ).toBe(true);
    for (const largo of [min - 1, max + 1])
      expect(
        esDireccionCompleta({ ...direccion, [campo]: 'a'.repeat(largo) }),
      ).toBe(false);
  });
  it('interior opcional hasta diez, sin null ni números', () => {
    for (const numeroInterior of [undefined, '', 'a'.repeat(10)])
      expect(esDireccionCompleta({ ...direccion, numeroInterior })).toBe(true);
    for (const numeroInterior of [null, 4, 'a'.repeat(11)])
      expect(esDireccionCompleta({ ...direccion, numeroInterior })).toBe(false);
  });
  it('lee el texto antiguo sin inferir campos y prioriza la estructura nueva', () => {
    expect(leerDireccion({ direccion: ' Calle antigua ' })).toEqual({
      direccion: null,
      direccionTexto: ' Calle antigua ',
    });
    expect(
      leerDireccion({ direccion: null, direccionTexto: 'Anterior' }),
    ).toEqual({ direccion: null, direccionTexto: 'Anterior' });
    expect(
      leerDireccion({ direccion, direccionTexto: 'Anterior' }).direccionTexto,
    ).toBe(armarDireccionTexto(direccion));
  });
});
