import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Timestamp } from 'firebase-admin/firestore';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { CrearReporteDto } from './crear-reporte.dto.js';
import { SoporteService } from './soporte.service.js';

const cuerpo = {
  asunto: 'Error del panel',
  descripcion: 'No puedo consultar mis servicios.',
};
describe('Reportes de soporte BE#101', () => {
  let db: FirestoreEnMemoria;
  let servicio: SoporteService;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T16:00:00Z'));
    db = new FirestoreEnMemoria();
    servicio = new SoporteService({
      firestore: () => db,
    } as unknown as FirebaseService);
  });
  afterEach(() => vi.useRealTimers());
  it.each(['cliente', 'negocio'] as const)(
    'guarda uid, tipo %s, estado y fecha del servidor; responde solo el contrato',
    async (tipo) => {
      const respuesta = await servicio.crear({ uid: 'propio', tipo }, cuerpo);
      expect(respuesta).toEqual({
        id: expect.any(String),
        asunto: cuerpo.asunto,
        estado: 'abierto',
        creadaEn: '2026-11-20T16:00:00.000Z',
      });
      expect(db.almacen.get(`reportes/${respuesta.id}`)).toEqual({
        ...cuerpo,
        uid: 'propio',
        tipo,
        estado: 'abierto',
        creadaEn: Timestamp.now(),
      });
    },
  );
  it('RN-46: excluye reportes ajenos y ordena los propios del más reciente al más antiguo', async () => {
    for (const [id, uid, fecha] of [
      ['viejo', 'propio', '2026-11-18'],
      ['nuevo', 'propio', '2026-11-20'],
      ['ajeno', 'otro', '2026-11-21'],
    ]) {
      db.sembrar(`reportes/${id}`, {
        ...cuerpo,
        uid,
        estado: 'abierto',
        creadaEn: Timestamp.fromDate(new Date(fecha)),
      });
    }
    expect(
      (await servicio.mios({ uid: 'propio', tipo: 'negocio' })).map(
        (r) => r.id,
      ),
    ).toEqual(['nuevo', 'viejo']);
    expect(await servicio.mios({ uid: 'vacio', tipo: 'cliente' })).toEqual([]);
  });
  it('RN-08: cuenta desactivada no crea ni lista', async () => {
    db.sembrar('usuarios/propio', { activo: false, tipo: 'negocio' });
    const usuario = { uid: 'propio', tipo: 'negocio' as const };
    await expect(servicio.crear(usuario, cuerpo)).rejects.toThrow(
      'desactivada',
    );
    await expect(servicio.mios(usuario)).rejects.toThrow('desactivada');
    expect(db.documentos('reportes')).toHaveLength(0);
  });
  it('recupera el tipo del perfil si falta el claim y rechaza cuentas sin tipo', async () => {
    db.sembrar('usuarios/propio', { tipo: 'cliente' });
    await servicio.crear({ uid: 'propio' }, cuerpo);
    expect(db.documentos('reportes')[0].datos.tipo).toBe('cliente');
    await expect(servicio.crear({ uid: 'sin-tipo' }, cuerpo)).rejects.toThrow(
      'tipo registrado',
    );
  });
  it.each([
    { asunto: 'abcd' },
    { asunto: 'a'.repeat(101) },
    { descripcion: 'd'.repeat(19) },
    { descripcion: 'd'.repeat(1001) },
    { asunto: '   abcd   ' },
    { descripcion: '   corta   ' },
    { asunto: 12345 },
    { descripcion: null },
    { asunto: undefined },
  ])('valida rangos, tipos y extremos: %j', async (cambios) => {
    const errores = await validate(
      plainToInstance(CrearReporteDto, { ...cuerpo, ...cambios }),
    );
    expect(errores.length).toBeGreaterThan(0);
    expect(Object.values(errores[0].constraints ?? {}).join(' ')).toMatch(
      /El asunto|La descripción/,
    );
  });
  it.each([
    [5, 20],
    [100, 1000],
  ])(
    'acepta los límites %i/%i tras recortar extremos',
    async (asunto, descripcion) => {
      const dto = plainToInstance(CrearReporteDto, {
        asunto: `  ${'a'.repeat(asunto)}  `,
        descripcion: `  ${'d'.repeat(descripcion)}  `,
      });
      expect(await validate(dto)).toEqual([]);
      expect(dto.asunto).toHaveLength(asunto);
      expect(dto.descripcion).toHaveLength(descripcion);
    },
  );
});
