import { ejecutar, migrarDirecciones } from './migrar-direcciones.mjs';

function preparar(
  datos: Record<string, unknown>[],
  concurrente?: Record<string, unknown>,
) {
  const docs = datos.map((dato, i) => ({
    id: String(i),
    ref: String(i),
    exists: true,
    data: () => dato,
  }));
  const update = vi.fn((ref: string, cambio: object) =>
    Object.assign(datos[Number(ref)], cambio),
  );
  const transaccion = {
    get: vi.fn(async (ref: string) =>
      concurrente
        ? { exists: true, data: () => concurrente }
        : docs[Number(ref)],
    ),
    update,
  };
  const db = {
    collection: vi.fn(() => ({ get: async () => ({ docs }) })),
    runTransaction: vi.fn(
      async (fn: (tx: typeof transaccion) => Promise<unknown>) =>
        fn(transaccion),
    ),
  };
  return { db, update };
}

describe('Migración de direcciones sin inferir campos', () => {
  it('por defecto no escribe ni inicia transacciones', async () => {
    const datos = [
      { direccion: '  Texto exacto, #4\n' },
      { direccion: null, direccionTexto: 'Ya migrado' },
    ];
    const original = structuredClone(datos);
    const { db, update } = preparar(datos);
    const resultado = await migrarDirecciones(db, { informar: vi.fn() });
    expect(resultado.pendientes).toBe(1);
    expect(datos).toEqual(original);
    expect(db.runTransaction).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it('--aplicar conserva el texto exacto, otros campos y es idempotente', async () => {
    const datos = [
      { direccion: '  Calle vieja\n', nombre: 'Negocio' },
      { direccion: { calle: 'Sol' }, nombre: 'Nuevo' },
      { direccion: '' },
    ];
    const { db, update } = preparar(datos);
    const informar = vi.fn();
    expect(
      (await migrarDirecciones(db, { aplicar: true, informar })).aplicados,
    ).toBe(2);
    expect(datos[0]).toEqual({
      direccion: null,
      direccionTexto: '  Calle vieja\n',
      nombre: 'Negocio',
    });
    expect(datos[1]).toEqual({ direccion: { calle: 'Sol' }, nombre: 'Nuevo' });
    expect(datos[2]).toEqual({ direccion: null, direccionTexto: '' });
    expect(
      (await migrarDirecciones(db, { aplicar: true, informar })).aplicados,
    ).toBe(0);
    expect(update).toHaveBeenCalledTimes(2);
  });
  it('no sobrescribe datos diferentes ni una estructura editada concurrentemente', async () => {
    for (const aplicar of [false, true]) {
      const datos = [{ direccion: 'Viejo', direccionTexto: 'Otro texto' }];
      const { db, update } = preparar(datos);
      expect(
        (await migrarDirecciones(db, { aplicar, informar: vi.fn() }))
          .conflictos,
      ).toBe(1);
      expect(update).not.toHaveBeenCalled();
      expect(datos[0].direccionTexto).toBe('Otro texto');
    }
    const { db, update } = preparar([{ direccion: 'Viejo' }], {
      direccion: { calle: 'Nueva' },
    });
    await migrarDirecciones(db, { aplicar: true, informar: vi.fn() });
    expect(update).not.toHaveBeenCalled();
  });
  it('la CLI solo escribe con --aplicar, cierra el contexto y rechaza argumentos desconocidos', async () => {
    for (const args of [[], ['--aplicar']]) {
      const { db, update } = preparar([{ direccion: 'Viejo' }]);
      const cerrar = vi.fn();
      await ejecutar(args, async () => ({ db, cerrar }));
      expect(update).toHaveBeenCalledTimes(args.length);
      expect(cerrar).toHaveBeenCalledOnce();
    }
    const crear = vi.fn();
    await expect(ejecutar(['--apply'], crear)).rejects.toThrow(
      'Argumento no permitido',
    );
    expect(crear).not.toHaveBeenCalled();
  });
});
