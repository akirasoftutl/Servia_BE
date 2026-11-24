import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { hayEmulador, limpiarEmulador } from './emulador.js';

// Sin los emuladores la suite se omite: `npm test` no depende de Java.
const describirConEmulador = hayEmulador ? describe : describe.skip;

type Respuesta = {
  items: { id: string; nombre: string }[];
  siguiente: string | null;
};

// HU-C21: orden de GET /negocios contra el Firestore del emulador.
// El emulador no valida índices: los de firestore.indexes.json se despliegan aparte.
describirConEmulador('GET /negocios con orden (HU-C21)', () => {
  let app: INestApplication;
  const dia = (n: number) => Timestamp.fromDate(new Date(2026, 0, n));

  async function sembrar(
    id: string,
    nombre: string,
    creadoEn: Timestamp | undefined,
    extra: Record<string, unknown> = {},
  ) {
    await getFirestore()
      .collection('negocios')
      .doc(id)
      .set({
        nombre,
        visible: true,
        activo: true,
        categoriaId: 'cabello',
        palabrasClave: ['salon', nombre.toLowerCase()],
        ...(creadoEn ? { creadoEn } : {}),
        ...extra,
      });
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    configurarApp(app, app.get(ConfigService));
    await app.init();
  });
  beforeEach(async () => {
    await limpiarEmulador();
    await getFirestore()
      .collection('categorias')
      .doc('cabello')
      .set({ nombre: 'Cabello', activo: true });
    await getFirestore()
      .collection('categorias')
      .doc('unas')
      .set({ nombre: 'Uñas', activo: true });
    // Orden A-Z: b-ana, c-beto, d-carla, e-dora; por fecha: d, b, e, c (y oculto).
    await sembrar('c-beto', 'Beto', dia(2));
    await sembrar('b-ana', 'Ana', dia(8), { categoriaId: 'unas' });
    await sembrar('e-dora', 'Dora', dia(5), { categoriaId: 'unas' });
    await sembrar('d-carla', 'Carla', dia(9));
    await sembrar('oculto', 'Zeta', dia(30), { visible: false });
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  const listar = (query: Record<string, unknown> = {}) =>
    request(app.getHttpServer()).get('/negocios').query(query);
  const ids = (r: Respuesta) => r.items.map((i) => i.id);

  async function recorrer(query: Record<string, unknown>) {
    const vistos: string[] = [];
    let cursor: string | undefined;
    for (let pagina = 0; pagina < 10; pagina++) {
      const r = await listar({ ...query, limite: 2, cursor }).expect(200);
      const cuerpo = r.body as Respuesta;
      vistos.push(...ids(cuerpo));
      if (cuerpo.siguiente === null) return vistos;
      cursor = cuerpo.siguiente;
    }
    throw new Error('La paginación no termina.');
  }

  it('sin orden y con orden=nombre: A-Z, solo visibles', async () => {
    const sin = await listar().expect(200);
    const con = await listar({ orden: 'nombre' }).expect(200);
    expect(ids(sin.body)).toEqual(['b-ana', 'c-beto', 'd-carla', 'e-dora']);
    expect(con.body).toEqual(sin.body);
  });
  it('orden=recientes: el más nuevo primero, solo visibles', async () => {
    const r = await listar({ orden: 'recientes' }).expect(200);
    expect(ids(r.body)).toEqual(['d-carla', 'b-ana', 'e-dora', 'c-beto']);
  });
  it('orden=recientes desempata por id descendente', async () => {
    await sembrar('f-igual', 'Fer', dia(9));
    const r = await listar({ orden: 'recientes' }).expect(200);
    expect(ids(r.body).slice(0, 2)).toEqual(['f-igual', 'd-carla']);
  });
  it('orden=recientes recorre las páginas sin repetir ni omitir', async () => {
    expect(await recorrer({ orden: 'recientes' })).toEqual([
      'd-carla',
      'b-ana',
      'e-dora',
      'c-beto',
    ]);
    expect(await recorrer({})).toEqual([
      'b-ana',
      'c-beto',
      'd-carla',
      'e-dora',
    ]);
  });
  it('orden=recientes con categoriaId', async () => {
    expect(await recorrer({ orden: 'recientes', categoriaId: 'unas' })).toEqual(
      ['b-ana', 'e-dora'],
    );
  });
  it('orden=recientes con q de una palabra y de varias', async () => {
    expect(await recorrer({ orden: 'recientes', q: 'salon' })).toEqual([
      'd-carla',
      'b-ana',
      'e-dora',
      'c-beto',
    ]);
    expect(await recorrer({ orden: 'recientes', q: 'salon dora' })).toEqual([
      'e-dora',
    ]);
  });
  it('un cursor sin creadoEn con orden=recientes responde 400', async () => {
    await sembrar('g-sin-fecha', 'Gina', undefined);
    const r = await listar({ orden: 'recientes', cursor: 'g-sin-fecha' });
    expect(r.status).toBe(400);
  });
  it('orden inválido responde 400 en español', async () => {
    const r = await listar({ orden: 'precio' }).expect(400);
    expect(JSON.stringify(r.body)).toContain(
      'El orden debe ser nombre o recientes.',
    );
  });
});
