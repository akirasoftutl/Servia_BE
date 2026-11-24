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

type Respuesta = { items: { id: string; nombre: string }[] };

const DIA = 24 * 60 * 60 * 1000;
const haceDias = (n: number) => Timestamp.fromMillis(Date.now() - n * DIA);

// HU-C26: GET /negocios/destacados contra el Firestore del emulador. El
// emulador no valida índices: el de reservas (estado, completadaEn) se
// despliega aparte con firebase deploy --only firestore.
describirConEmulador('GET /negocios/destacados (HU-C26)', () => {
  let app: INestApplication;
  let seq = 0;

  async function negocio(id: string, nombre: string, extra = {}) {
    await getFirestore()
      .collection('negocios')
      .doc(id)
      .set({
        nombre,
        visible: true,
        activo: true,
        tieneHorario: true,
        categoriaId: 'cabello',
        ...extra,
      });
  }
  async function reserva(
    negocioId: string,
    estado: string,
    completadaEn?: Timestamp,
  ) {
    seq++;
    await getFirestore()
      .collection('reservas')
      .doc(`r${seq}`)
      .set({
        negocioId,
        clienteUid: `cliente-${seq % 2 === 0 ? 'borrado' : 'vivo'}`,
        estado,
        inicio: haceDias(5),
        ...(completadaEn ? { completadaEn } : {}),
      });
  }
  const completadas = async (id: string, n: number, dias = 3) => {
    for (let i = 0; i < n; i++) await reserva(id, 'completada', haceDias(dias));
  };
  const destacados = () =>
    request(app.getHttpServer()).get('/negocios/destacados');
  const ids = (r: Respuesta) => r.items.map((i) => i.id);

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
    seq = 0;
  });
  afterAll(async () => {
    await app.close();
    await limpiarEmulador();
  });

  it('sin token responde 200 con los visibles de más a menos Completadas', async () => {
    await negocio('a', 'Ana');
    await negocio('b', 'Beto');
    await negocio('c', 'Carla');
    await completadas('a', 1);
    await completadas('b', 3);
    await completadas('c', 2);
    const r = await destacados().expect(200);
    expect(ids(r.body)).toEqual(['b', 'c', 'a']);
    expect(r.body.items[0]).toEqual({
      id: 'b',
      nombre: 'Beto',
      categoriaId: 'cabello',
      fotos: { portada: null, galeria: [] },
      aceptaReservas: false,
    });
  });

  it('no cuenta Completadas de hace más de 30 días ni otros estados', async () => {
    await negocio('a', 'Ana');
    await negocio('b', 'Beto');
    await completadas('a', 3, 31);
    await reserva('a', 'confirmada');
    await reserva('a', 'cancelada', haceDias(1));
    await completadas('b', 1, 29);
    expect(ids((await destacados().expect(200)).body)).toEqual(['b']);
  });

  it('omite el negocio no visible y reaparece al volver a serlo', async () => {
    await negocio('a', 'Ana');
    await negocio('b', 'Beto');
    await completadas('a', 3);
    await completadas('b', 1);
    await getFirestore().collection('negocios').doc('a').update({
      visible: false,
    });
    expect(ids((await destacados().expect(200)).body)).toEqual(['b']);
    await getFirestore().collection('negocios').doc('a').update({
      visible: true,
    });
    expect(ids((await destacados().expect(200)).body)).toEqual(['a', 'b']);
  });

  it('T19 un negocio sin horario con muchas Completadas no ocupa lugar del top 10', async () => {
    await negocio('sin1', 'Sin horario 1', { tieneHorario: false });
    await negocio('sin2', 'Sin horario 2', { tieneHorario: false });
    await completadas('sin1', 5);
    await completadas('sin2', 4);
    for (let i = 1; i <= 10; i++) {
      const id = `h${String(i).padStart(2, '0')}`;
      await negocio(id, `Con horario ${id}`);
      await completadas(id, 1);
    }
    const r = await destacados().expect(200);
    expect(r.body.items).toHaveLength(10);
    expect(ids(r.body).some((id) => id.startsWith('sin'))).toBe(false);
  });

  it('T19 un negocio con reservas pausadas y horario sí aparece con aceptaReservas false', async () => {
    await negocio('a', 'Ana', { aceptaReservas: false });
    await completadas('a', 1);
    const r = await destacados().expect(200);
    expect(ids(r.body)).toEqual(['a']);
    expect(r.body.items[0].aceptaReservas).toBe(false);
  });

  it('sin Completadas en la ventana: items [] y no es un error', async () => {
    await negocio('a', 'Ana');
    await completadas('a', 1, 40);
    await destacados().expect(200, { items: [] });
  });

  it('un negocio borrado con reservas Completadas no rompe la consulta', async () => {
    await negocio('a', 'Ana');
    await completadas('a', 1);
    await completadas('fantasma', 5);
    expect(ids((await destacados().expect(200)).body)).toEqual(['a']);
  });

  it('tope de 10 y desempate por nombre y luego id', async () => {
    for (let i = 1; i <= 12; i++) {
      const id = `n${String(i).padStart(2, '0')}`;
      await negocio(id, `Negocio ${String(13 - i).padStart(2, '0')}`);
      await completadas(id, 1);
    }
    const r = await destacados().expect(200);
    expect(r.body.items).toHaveLength(10);
    // Todos empatan: gana el nombre alfabético (Negocio 01 = n12, ...).
    expect(ids(r.body)).toEqual([
      'n12',
      'n11',
      'n10',
      'n09',
      'n08',
      'n07',
      'n06',
      'n05',
      'n04',
      'n03',
    ]);
  });

  it('la ruta responde como destacados y GET /negocios/:id sigue igual', async () => {
    await negocio('a', 'Ana');
    await completadas('a', 1);
    const r = await destacados().expect(200);
    expect(r.body).toHaveProperty('items');
    expect(r.body).not.toHaveProperty('nombre');
    const perfil = await request(app.getHttpServer())
      .get('/negocios/a')
      .expect(200);
    expect(perfil.body.id ?? perfil.body.nombre).toBeDefined();
    expect(perfil.body.nombre).toBe('Ana');
    await request(app.getHttpServer()).get('/negocios/no-existe').expect(404);
  });

  it('GET /negocios y /negocios/cercanos conservan su contrato', async () => {
    await negocio('a', 'Ana');
    const lista = await request(app.getHttpServer())
      .get('/negocios')
      .expect(200);
    expect(lista.body).toEqual(
      expect.objectContaining({ items: expect.any(Array), siguiente: null }),
    );
    await request(app.getHttpServer())
      .get('/negocios/cercanos')
      .query({ lat: 21, lng: -101 })
      .expect(200);
  });
});
