import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurarApp } from '../src/comun/configurar-app.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { SupabaseService } from '../src/comun/supabase/supabase.service.js';
import {
  crearCuentaCliente,
  crearCuentaNegocio,
  hayEmulador,
  iniciarSesion,
} from './emulador.js';
import { StorageFalso, URL_SUPABASE, BUCKET } from './storage-falso.js';
import { construirUrlFoto } from '../src/comun/supabase/supabase-url.util.js';

// Eliminar la cuenta del cliente (HU-C14, T18, Servia_BE#116) contra Firestore y
// Authentication reales del emulador. Supabase es un doble en memoria.
// Sin emuladores se omite.
const describirConEmulador = hayEmulador ? describe : describe.skip;

const CLAVE = 'secreto123';
// Sin limpiarEmulador: las demás pruebas del emulador corren en paralelo y lo
// vaciarían a media prueba. Aquí cada prueba crea sus propias cuentas (uid
// únicos) y solo consulta sus datos; el correo lleva un sufijo por prueba.
let contador = 0;
let corrida = '';
const HORA = 3_600_000;
const DIA = 24 * HORA;
const CLIENTE_ELIMINADO = 'Cliente eliminado';
// Hijos de usuarios/{uid} que la baja debe arrastrar (favoritosServicios: BE#122).
const SUBCOLECCIONES = [
  'tokens',
  'preferencias',
  'limites',
  'favoritos',
  'favoritosServicios',
];

describirConEmulador('DELETE /usuarios/yo con el emulador (BE#116)', () => {
  let app: INestApplication;
  const storage = new StorageFalso();
  let uid: string; // c1: el cliente que se elimina
  let uid2: string; // c2: no se debe tocar
  let negocioId: string;
  let token: string;
  let token2: string;
  let tokenNegocio: string;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SupabaseService)
      .useValue(storage)
      .compile();
    app = modulo.createNestApplication();
    configurarApp(app, app.get(ConfigService));
    await app.init();
  });
  beforeEach(async () => {
    corrida = `${Date.now()}-${++contador}`;
    storage.archivos.clear();
    storage.eliminados.length = 0;
    storage.configurado = true;
    uid = await crearCuentaCliente({
      correo: `ana-${corrida}@example.com`,
      contrasena: CLAVE,
      nombre: 'Ana Pérez',
      telefono: '4771111111',
    });
    uid2 = await crearCuentaCliente({
      correo: `beto-${corrida}@example.com`,
      contrasena: CLAVE,
      nombre: 'Beto Ruiz',
      telefono: '4772222222',
    });
    negocioId = await crearCuentaNegocio({
      correo: `negocio-${corrida}@example.com`,
      contrasena: CLAVE,
      nombre: 'Barbería',
    });
    token = await iniciarSesion(`ana-${corrida}@example.com`, CLAVE);
    token2 = await iniciarSesion(`beto-${corrida}@example.com`, CLAVE);
    tokenNegocio = await iniciarSesion(`negocio-${corrida}@example.com`, CLAVE);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const db = () => getFirestore();
  const como = (t: string) => ({ Authorization: `Bearer ${t}` });
  const eliminar = (t = token) => http().delete('/usuarios/yo').set(como(t));
  const existeEnAuth = async (u: string) =>
    getAuth()
      .getUser(u)
      .then(() => true)
      .catch(() => false);
  const existePerfil = async (u: string) =>
    (await db().collection('usuarios').doc(u).get()).exists;
  const subcoleccion = async (u: string, nombre: string) =>
    (await db().collection(`usuarios/${u}/${nombre}`).get()).size;

  /** Hijos del usuario: tokens de push, preferencias, límites y favoritos. */
  async function sembrarHijos(u: string) {
    await db()
      .doc(`usuarios/${u}/tokens/t1`)
      .set({ token: 'fcm', activo: true });
    await db().doc(`usuarios/${u}/preferencias/notificaciones`).set({
      nuevaSolicitud: false,
    });
    await db().doc(`usuarios/${u}/limites/reportes`).set({
      ultimoEnvioEn: Timestamp.now(),
    });
    await db().doc(`usuarios/${u}/favoritos/${negocioId}`).set({
      negocioId,
      creadoEn: Timestamp.now(),
    });
    await db().doc(`usuarios/${u}/favoritosServicios/${negocioId}_s1`).set({
      negocioId,
      servicioId: 's1',
      creadoEn: Timestamp.now(),
    });
  }

  async function sembrarReserva(
    id: string,
    estado: string,
    desdeAhoraMs: number,
    extra: Record<string, unknown> = {},
    clienteUid = uid,
  ) {
    const inicio = new Date(Date.now() + desdeAhoraMs);
    const datos = {
      folio: `SRV-${id.toUpperCase().padEnd(6, 'X').slice(0, 6)}`,
      clienteUid,
      negocioId,
      servicio: { id: 's1', nombre: 'Corte', precio: 150, duracionMin: 60 },
      inicio,
      fin: new Date(inicio.getTime() + HORA),
      estado,
      observaciones: null,
      venceEn: new Date(Math.min(inicio.getTime(), Date.now() + HORA)),
      creadaEn: new Date(Date.now() - 10 * DIA),
      actualizadaEn: new Date(Date.now() - 10 * DIA),
      ...extra,
    };
    await db().collection('reservas').doc(id).set(datos);
    return datos;
  }

  /** Servicio y horario abiertos todo el día para crear reservas reales por HTTP. */
  async function prepararNegocioReservable() {
    const todos = Object.fromEntries(
      [
        'lunes',
        'martes',
        'miercoles',
        'jueves',
        'viernes',
        'sabado',
        'domingo',
      ].map((dia) => [dia, { abre: '00:00', cierra: '23:59' }]),
    );
    await db().doc(`negocios/${negocioId}`).set(
      {
        visible: true,
        activo: true,
        aceptaReservas: true,
        tieneHorario: true,
        perfilCompleto: true,
        zonaHoraria: 'America/Mexico_City',
      },
      { merge: true },
    );
    await db().doc(`negocios/${negocioId}/servicios/s1`).set({
      nombre: 'Corte',
      precio: 150,
      duracionMin: 60,
      activo: true,
      tuvoReservas: false,
    });
    await db().doc(`negocios/${negocioId}/horario/semana`).set(todos);
  }
  const inicioIso = (dias: number, hora = 12) => {
    const d = new Date(Date.now() + dias * DIA);
    d.setUTCHours(hora + 6, 0, 0, 0); // Ciudad de México es UTC-6
    return d.toISOString().replace('Z', '+00:00');
  };
  const reservar = (t: string, dias: number, hora = 12) =>
    http()
      .post('/reservas')
      .set(como(t))
      .send({ negocioId, servicioId: 's1', inicio: inicioIso(dias, hora) });

  describe('autenticación y alcance (RN-04, RN-09)', () => {
    it('401 sin token y con token inválido: no se toca nada', async () => {
      await http().delete('/usuarios/yo').expect(401);
      await eliminar('invalido').expect(401);
      expect(await existeEnAuth(uid)).toBe(true);
      expect(await existePerfil(uid)).toBe(true);
    });

    it('403 con una cuenta de negocio: ni su perfil ni su usuario se tocan', async () => {
      await eliminar(tokenNegocio).expect(403);
      expect(await existeEnAuth(negocioId)).toBe(true);
      expect(await existePerfil(negocioId)).toBe(true);
    });

    it('no acepta uid por la URL ni por el cuerpo: solo elimina la cuenta del token', async () => {
      await http().delete(`/usuarios/${uid2}`).set(como(token)).expect(404);
      await http().delete('/usuarios/yo').set(como(token)).send({ uid: uid2 });
      expect(await existeEnAuth(uid2)).toBe(true);
      expect(await existePerfil(uid2)).toBe(true);
    });
  });

  describe('sin reservas por atender', () => {
    it('204: borra el usuario de Authentication, usuarios/{uid} y todas sus subcolecciones', async () => {
      await sembrarHijos(uid);

      const respuesta = await eliminar().expect(204);

      expect(respuesta.text).toBe('');
      expect(await existeEnAuth(uid)).toBe(false);
      expect(await existePerfil(uid)).toBe(false);
      for (const sub of SUBCOLECCIONES) {
        expect(await subcoleccion(uid, sub)).toBe(0);
      }
    });

    it('aislamiento: eliminar a c1 no toca a c2 ni al negocio', async () => {
      await sembrarHijos(uid);
      await sembrarHijos(uid2);
      const perfil2 = (await db().doc(`usuarios/${uid2}`).get()).data();

      await eliminar().expect(204);

      expect(await existeEnAuth(uid2)).toBe(true);
      expect((await db().doc(`usuarios/${uid2}`).get()).data()).toEqual(
        perfil2,
      );
      for (const sub of SUBCOLECCIONES) {
        expect(await subcoleccion(uid2, sub)).toBe(1);
      }
      expect(await existeEnAuth(negocioId)).toBe(true);
      expect(await existePerfil(negocioId)).toBe(true);
      await http().get('/usuarios/yo').set(como(token2)).expect(200);
    });

    it('borra muchos favoritos y avisos (más de un lote de 500) sin dejar restos', async () => {
      const escritura = db().bulkWriter();
      for (let i = 0; i < 520; i++) {
        void escritura.set(db().doc(`usuarios/${uid}/favoritos/neg${i}`), {
          negocioId: `neg${i}`,
        });
        void escritura.set(db().doc(`notificaciones/aviso${i}`), {
          uid,
          tipo: 'SOLICITUD_REGISTRADA',
          titulo: 't',
          cuerpo: 'c',
          leida: false,
          creadaEn: new Date(Date.now() - i * 1000),
        });
      }
      await escritura.close();

      await eliminar().expect(204);

      expect(await subcoleccion(uid, 'favoritos')).toBe(0);
      expect(
        (await db().collection('notificaciones').where('uid', '==', uid).get())
          .size,
      ).toBe(0);
    });
  });

  describe('reservas que lo impiden (409)', () => {
    it.each([
      ['Pendiente', 'pendiente', 2 * DIA],
      ['Confirmada', 'confirmada', 3 * DIA],
    ])(
      '409 con una %s futura, con su folio, y no se borra nada',
      async (_nombre, estado, delta) => {
        await sembrarHijos(uid);
        await sembrarReserva('res1', estado, delta, {
          venceEn: new Date(Date.now() + HORA),
        });

        const respuesta = await eliminar().expect(409);

        expect(respuesta.body).toMatchObject({
          statusCode: 409,
          message:
            'No puedes eliminar tu cuenta porque tienes reservas pendientes o confirmadas: SRV-RES1XX. Cancélalas o espera a que terminen.',
          total: 1,
          reservas: [
            {
              id: 'res1',
              folio: 'SRV-RES1XX',
              estado,
              inicio: new Date(
                (
                  (await db().doc('reservas/res1').get()).data()!
                    .inicio as Timestamp
                ).toMillis(),
              ).toISOString(),
            },
          ],
        });
        // Nada cambió: usuario, perfil sin marca y todos los hijos.
        expect(await existeEnAuth(uid)).toBe(true);
        const perfil = (await db().doc(`usuarios/${uid}`).get()).data()!;
        expect(perfil.nombre).toBe('Ana Pérez');
        expect(perfil).not.toHaveProperty('eliminandoEn');
        for (const sub of SUBCOLECCIONES) {
          expect(await subcoleccion(uid, sub)).toBe(1);
        }
        expect((await db().doc('reservas/res1').get()).data()!.estado).toBe(
          estado,
        );
      },
    );

    it('con más de 10 reservas lista solo 10 y dice el total', async () => {
      for (let i = 1; i <= 12; i++) {
        await sembrarReserva(`m${i}`, 'confirmada', (i + 1) * DIA);
      }
      const { body } = await eliminar().expect(409);
      expect(body.total).toBe(12);
      expect(body.reservas).toHaveLength(10);
      // Las más cercanas primero.
      expect(body.reservas[0].id).toBe('m1');
      expect(body.message).toContain('y 2 más');
      expect(await existeEnAuth(uid)).toBe(true);
    });

    it('la reserva de otro cliente no bloquea a este (RN-45)', async () => {
      await sembrarReserva('ajena', 'confirmada', 2 * DIA, {}, uid2);
      await eliminar().expect(204);
      expect(await existeEnAuth(uid2)).toBe(true);
    });

    it.each([
      [
        'Pendiente vencida aunque la tarea no haya corrido',
        'pendiente',
        2 * DIA,
        { venceEn: new Date(Date.now() - HORA) },
      ],
      ['Rechazada', 'rechazada', 2 * DIA, {}],
      ['Rechazada por vencimiento', 'rechazada_vencimiento', 2 * DIA, {}],
      ['Cancelada futura', 'cancelada', 2 * DIA, {}],
      ['Completada', 'completada', -2 * DIA, {}],
      ['Confirmada ya pasada', 'confirmada', -2 * DIA, {}],
    ])('%s no bloquea la baja', async (_nombre, estado, delta, extra) => {
      await sembrarReserva('r1', estado, delta, extra);
      await eliminar().expect(204);
      expect(await existeEnAuth(uid)).toBe(false);
    });

    it('después de cancelar la reserva, la baja procede (flujo real por HTTP)', async () => {
      await prepararNegocioReservable();
      const creada = await reservar(token, 3).expect(201);
      await eliminar().expect(409);

      await http()
        .patch(`/reservas/mias/${creada.body.id}/cancelar`)
        .set(como(token))
        .expect(200);
      await eliminar().expect(204);
      expect(await existeEnAuth(uid)).toBe(false);
    });
  });

  describe('reservas conservadas y negocio (RN-46)', () => {
    async function sembrarHistorial() {
      const pasadas = [
        await sembrarReserva('hcom', 'completada', -5 * DIA),
        await sembrarReserva('hcan', 'cancelada', -4 * DIA, {
          canceladaPor: 'cliente',
        }),
        await sembrarReserva('hrec', 'rechazada', -3 * DIA, {
          motivo: 'Sin lugar',
        }),
        await sembrarReserva('hven', 'rechazada_vencimiento', -2 * DIA),
      ];
      // Una Confirmada ya pasada que el negocio aún no marcó como completada.
      await sembrarReserva('hpas', 'confirmada', -3 * HORA);
      return pasadas;
    }

    it('las reservas siguen en reservas, sin cambios', async () => {
      await sembrarHistorial();
      const delCliente = () =>
        db().collection('reservas').where('clienteUid', '==', uid).get();
      const antes = (await delCliente()).docs.map((d) => [d.id, d.data()]);

      await eliminar().expect(204);

      const despues = (await delCliente()).docs.map((d) => [d.id, d.data()]);
      expect(despues).toEqual(antes);
      expect(despues).toHaveLength(5);
    });

    it('el negocio ve «Cliente eliminado» sin datos personales en detalle, listado, completar y Clientes', async () => {
      await sembrarHistorial();
      await sembrarReserva('hotra', 'completada', -6 * DIA, {}, uid2);
      await eliminar().expect(204);

      const persona = /Ana|Pérez|ana@example|4771111111/;

      const detalle = await http()
        .get('/reservas/negocio/hcom')
        .set(como(tokenNegocio))
        .expect(200);
      expect(detalle.body.cliente).toEqual({
        nombre: CLIENTE_ELIMINADO,
        telefono: null,
        correo: null,
      });
      expect(JSON.stringify(detalle.body)).not.toMatch(persona);

      const listado = await http()
        .get('/reservas/negocio?limite=50')
        .set(como(tokenNegocio))
        .expect(200);
      const delEliminado = listado.body.items.filter(
        (r: { id: string }) => r.id !== 'hotra',
      );
      expect(delEliminado.length).toBeGreaterThanOrEqual(4);
      for (const r of delEliminado) {
        expect(r.cliente).toEqual({
          nombre: CLIENTE_ELIMINADO,
          telefono: null,
        });
      }
      expect(
        listado.body.items.find((r: { id: string }) => r.id === 'hotra').cliente
          .nombre,
      ).toBe('Beto Ruiz');
      expect(JSON.stringify(listado.body)).not.toMatch(persona);

      // Completar una Confirmada ya pasada de un cliente eliminado no falla.
      const completada = await http()
        .patch('/reservas/negocio/hpas/completar')
        .set(como(tokenNegocio))
        .expect(200);
      expect(completada.body.estado).toBe('completada');
      expect(completada.body.cliente).toEqual({
        nombre: CLIENTE_ELIMINADO,
        telefono: null,
        correo: null,
      });

      const clientes = await http()
        .get('/negocios/mio/clientes')
        .set(como(tokenNegocio))
        .expect(200);
      const fila = clientes.body.items.find(
        (c: { clienteUid: string }) => c.clienteUid === uid,
      );
      expect(fila).toMatchObject({
        nombre: CLIENTE_ELIMINADO,
        telefono: null,
        correo: null,
        totalReservas: 5,
        completadas: 2, // hcom y hpas (completada arriba)
        canceladas: 1,
      });
      expect(JSON.stringify(clientes.body)).not.toMatch(persona);

      const historial = await http()
        .get(`/negocios/mio/clientes/${uid}/reservas`)
        .set(como(tokenNegocio))
        .expect(200);
      expect(historial.body.cliente.nombre).toBe(CLIENTE_ELIMINADO);
      expect(historial.body.items).toHaveLength(5);
      expect(JSON.stringify(historial.body)).not.toMatch(persona);

      // Control: el otro cliente conserva su nombre.
      const otro = clientes.body.items.find(
        (c: { clienteUid: string }) => c.clienteUid === uid2,
      );
      expect(otro.nombre).toBe('Beto Ruiz');
    });

    it('los avisos propios se borran y los del negocio se anonimizan; los de otros no cambian', async () => {
      await prepararNegocioReservable();
      const creada = await reservar(token, 3).expect(201);
      await http()
        .patch(`/reservas/mias/${creada.body.id}/cancelar`)
        .set(como(token))
        .expect(200);
      const otra = await reservar(token2, 4).expect(201);
      expect(otra.body.id).toBeDefined();

      const avisos = async (u: string) =>
        (await db().collection('notificaciones').where('uid', '==', u).get())
          .docs;
      expect((await avisos(uid)).length).toBeGreaterThan(0);
      const delNegocio = await avisos(negocioId);
      expect(
        delNegocio.filter((d) =>
          String(d.data().cuerpo).startsWith('Ana Pérez'),
        ).length,
      ).toBe(2); // nueva solicitud + cancelación
      const avisosC2 = (await avisos(uid2)).map((d) => [d.id, d.data()]);
      const avisoBeto = delNegocio
        .filter((d) => String(d.data().cuerpo).startsWith('Beto Ruiz'))
        .map((d) => [d.id, d.data()]);
      expect(avisoBeto).toHaveLength(1);

      await eliminar().expect(204);

      expect(await avisos(uid)).toHaveLength(0);
      const despues = await avisos(negocioId);
      expect(
        despues.filter((d) => /Ana|Pérez/.test(String(d.data().cuerpo))),
      ).toHaveLength(0);
      expect(
        despues.filter((d) =>
          String(d.data().cuerpo).startsWith(`${CLIENTE_ELIMINADO} `),
        ),
      ).toHaveLength(2);
      // Lo demás del aviso se conserva.
      const solicitud = despues.find(
        (d) =>
          d.data().tipo === 'NUEVA_SOLICITUD' &&
          d.data().reservaId === creada.body.id,
      )!;
      expect(solicitud.data().cuerpo).toMatch(
        /^Cliente eliminado pidió Corte para el \d{2}\/\d{2}\/\d{4} a las 12:00\./,
      );
      expect(solicitud.data().reservaId).toBe(creada.body.id);
      // Control negativo: los avisos de otro cliente y su aviso al negocio no cambian.
      expect((await avisos(uid2)).map((d) => [d.id, d.data()])).toEqual(
        avisosC2,
      );
      expect(
        despues
          .filter((d) => String(d.data().cuerpo).startsWith('Beto Ruiz'))
          .map((d) => [d.id, d.data()]),
      ).toEqual(avisoBeto);
    });

    it('los reportes enviados a soporte no se tocan (por confirmar con el PO)', async () => {
      await db().collection('reportes').doc('rep1').set({
        asunto: 'Problema',
        descripcion: 'Texto',
        uid,
        tipo: 'cliente',
        estado: 'abierto',
        creadaEn: new Date(),
      });
      const antes = (await db().doc('reportes/rep1').get()).data();
      await eliminar().expect(204);
      expect((await db().doc('reportes/rep1').get()).data()).toEqual(antes);
    });
  });

  describe('foto de perfil en Supabase', () => {
    const rutaDe = (u: string, id: string) => `clientes/${u}/${id}.jpg`;
    async function sembrarFoto(u: string, id: string) {
      const ruta = rutaDe(u, id);
      storage.archivos.set(ruta, {
        contenido: Buffer.from('x'),
        contentType: 'image/jpeg',
      });
      await db()
        .doc(`usuarios/${u}`)
        .update({
          foto: { id, url: construirUrlFoto(URL_SUPABASE, BUCKET, ruta) },
        });
      return ruta;
    }

    it('borra el archivo de la foto del cliente y solo ese', async () => {
      const ruta = await sembrarFoto(uid, 'f1');
      const ruta2 = await sembrarFoto(uid2, 'f2');

      await eliminar().expect(204);

      expect(storage.archivos.has(ruta)).toBe(false);
      expect(storage.archivos.has(ruta2)).toBe(true);
      expect(storage.eliminados).toEqual([ruta]);
    });

    it('sin foto no llama a Supabase', async () => {
      await eliminar().expect(204);
      expect(storage.eliminados).toEqual([]);
    });

    it('si Supabase falla al borrar, la baja continúa (204) y queda en el log', async () => {
      await sembrarFoto(uid, 'f1');
      vi.spyOn(storage, 'borrar').mockRejectedValue(
        new Error('Supabase caído'),
      );
      const log = vi.spyOn(
        (await import('@nestjs/common')).Logger.prototype,
        'error',
      );

      await eliminar().expect(204);

      expect(await existeEnAuth(uid)).toBe(false);
      expect(await existePerfil(uid)).toBe(false);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(uid),
        expect.anything(),
      );
    });

    it('si Supabase no está configurado, la baja continúa (204), se registra y el archivo queda para limpieza', async () => {
      const ruta = await sembrarFoto(uid, 'f1');
      storage.configurado = false;
      const aviso = vi.spyOn(
        (await import('@nestjs/common')).Logger.prototype,
        'warn',
      );

      await eliminar().expect(204);

      expect(await existeEnAuth(uid)).toBe(false);
      expect(await existePerfil(uid)).toBe(false);
      expect(storage.archivos.has(ruta)).toBe(true);
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining(ruta));
    });
  });

  describe('fallos a medias (criterio 6 de la issue)', () => {
    function fallarAuth(codigo?: string) {
      const firebase = app.get(FirebaseService);
      const real = firebase.auth();
      const falla = Object.assign(new Error('Auth caído'), { code: codigo });
      vi.spyOn(firebase, 'auth').mockReturnValue(
        new Proxy(real, {
          get: (objetivo, propiedad) =>
            propiedad === 'deleteUser'
              ? () => Promise.reject(falla)
              : Reflect.get(objetivo, propiedad).bind(objetivo),
        }),
      );
    }

    /** Hace fallar un método de Firestore (la transacción de la baja no se toca). */
    function fallarFirestore(metodo: 'recursiveDelete' | 'batch') {
      const firebase = app.get(FirebaseService);
      const real = firebase.firestore();
      vi.spyOn(firebase, 'firestore').mockReturnValue(
        new Proxy(real, {
          get: (objetivo, propiedad) => {
            if (propiedad === metodo) {
              return () => {
                throw new Error('Firestore caído');
              };
            }
            const valor = Reflect.get(objetivo, propiedad);
            return typeof valor === 'function' ? valor.bind(objetivo) : valor;
          },
        }),
      );
    }

    async function sembrarTodo() {
      await sembrarHijos(uid);
      await sembrarReserva('hcom', 'completada', -5 * DIA);
      await db().doc('notificaciones/aviso-propio').set({
        uid,
        tipo: 'SOLICITUD_REGISTRADA',
        titulo: 't',
        cuerpo: 'c',
        leida: false,
        creadaEn: new Date(),
      });
      const ruta = `clientes/${uid}/f1.jpg`;
      storage.archivos.set(ruta, {
        contenido: Buffer.from('x'),
        contentType: 'image/jpeg',
      });
      await db()
        .doc(`usuarios/${uid}`)
        .update({
          foto: { id: 'f1', url: construirUrlFoto(URL_SUPABASE, BUCKET, ruta) },
        });
      return ruta;
    }

    it('si falla Authentication responde 503 y nada se tocó: perfil, tokens, favoritos, avisos y foto intactos, sin marca de baja', async () => {
      const ruta = await sembrarTodo();
      const perfilAntes = (await db().doc(`usuarios/${uid}`).get()).data();
      fallarAuth('auth/internal-error');

      const fallida = await eliminar().expect(503);

      expect(fallida.body.message).toBe(
        'No se pudo eliminar tu usuario. Vuelve a intentarlo en unos minutos.',
      );
      expect(await existeEnAuth(uid)).toBe(true);
      expect(await existePerfil(uid)).toBe(true);
      // Ni la marca de baja ni ningún otro campo del perfil cambió.
      expect((await db().doc(`usuarios/${uid}`).get()).data()).toEqual(
        perfilAntes,
      );
      for (const sub of SUBCOLECCIONES) {
        expect(await subcoleccion(uid, sub)).toBe(1);
      }
      expect((await db().doc('notificaciones/aviso-propio').get()).exists).toBe(
        true,
      );
      expect(storage.archivos.has(ruta)).toBe(true);
      expect(storage.eliminados).toEqual([]);
      expect((await db().doc('reservas/hcom').get()).exists).toBe(true);
    });

    it('tras fallar Authentication la cuenta sigue usable: puede crear una reserva', async () => {
      await prepararNegocioReservable();
      await sembrarHijos(uid);
      fallarAuth('auth/internal-error');
      await eliminar().expect(503);
      vi.restoreAllMocks();

      await reservar(token, 3).expect(201);
    });

    it('tras fallar Authentication se puede volver a pedir la baja y termina (204)', async () => {
      await sembrarTodo();
      fallarAuth('auth/internal-error');
      await eliminar().expect(503);
      vi.restoreAllMocks();

      await eliminar().expect(204);

      expect(await existeEnAuth(uid)).toBe(false);
      expect(await existePerfil(uid)).toBe(false);
      for (const sub of SUBCOLECCIONES) {
        expect(await subcoleccion(uid, sub)).toBe(0);
      }
    });

    it('si Authentication ya no tiene al usuario (auth/user-not-found) cuenta como hecho y continúa la limpieza', async () => {
      await sembrarHijos(uid);
      fallarAuth('auth/user-not-found');

      await eliminar().expect(204);

      expect(await existePerfil(uid)).toBe(false);
      for (const sub of SUBCOLECCIONES) {
        expect(await subcoleccion(uid, sub)).toBe(0);
      }
    });

    it('si falla la limpieza después de borrar Authentication responde 204, lo registra con el uid y deja el perfil marcado como rastro', async () => {
      await sembrarHijos(uid);
      fallarFirestore('recursiveDelete');
      const log = vi.spyOn(
        (await import('@nestjs/common')).Logger.prototype,
        'error',
      );

      const respuesta = await eliminar().expect(204);

      expect(respuesta.text).toBe('');
      expect(await existeEnAuth(uid)).toBe(false);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(uid),
        expect.anything(),
      );
      // Sin datos personales en el registro.
      for (const llamada of log.mock.calls) {
        expect(String(llamada[0])).not.toMatch(/Ana|ana-|4771111111/);
      }
      // El perfil queda con eliminandoEn: soporte o un barrido lo termina,
      // y la cuenta sigue sin poder crear reservas.
      const perfil = (await db().doc(`usuarios/${uid}`).get()).data();
      expect(perfil).toBeDefined();
      expect(perfil!.eliminandoEn).toBeDefined();
      expect(await subcoleccion(uid, 'tokens')).toBe(1);
    });

    it('si falla al borrar los avisos también responde 204 y conserva el perfil marcado', async () => {
      await sembrarTodo();
      fallarFirestore('batch');

      await eliminar().expect(204);

      expect(await existeEnAuth(uid)).toBe(false);
      expect(
        (await db().doc(`usuarios/${uid}`).get()).data()!.eliminandoEn,
      ).toBeDefined();
    });

    it('un fallo de la limpieza no impide los pasos siguientes (la foto se borra igual)', async () => {
      const ruta = await sembrarTodo();
      fallarFirestore('recursiveDelete');

      await eliminar().expect(204);

      expect(storage.archivos.has(ruta)).toBe(false);
      expect((await db().doc('notificaciones/aviso-propio').get()).exists).toBe(
        false,
      );
    });
  });

  describe('carrera con una reserva nueva (RN-40)', () => {
    it('una cuenta marcada como en eliminación no puede crear reservas (403)', async () => {
      await prepararNegocioReservable();
      await db().doc(`usuarios/${uid}`).update({ eliminandoEn: new Date() });

      const respuesta = await reservar(token, 3).expect(403);

      expect(respuesta.body.message).toBe(
        'Tu cuenta se está eliminando y ya no puede crear reservas.',
      );
      expect(
        (
          await db()
            .collection('reservas')
            .where('negocioId', '==', negocioId)
            .get()
        ).size,
      ).toBe(0);
    });

    it('sin perfil en usuarios (token aún vigente de una cuenta a medio borrar) tampoco se crea reserva', async () => {
      await prepararNegocioReservable();
      await db().doc(`usuarios/${uid}`).delete();
      await reservar(token, 3).expect(403);
      expect(
        (
          await db()
            .collection('reservas')
            .where('negocioId', '==', negocioId)
            .get()
        ).size,
      ).toBe(0);
    });

    it(
      'baja y reserva a la vez: nunca queda una cuenta eliminada con una reserva por atender',
      { timeout: 60_000 },
      async () => {
        await prepararNegocioReservable();
        for (let i = 0; i < 6; i++) {
          const u = await crearCuentaCliente({
            correo: `carrera${i}-${corrida}@example.com`,
            contrasena: CLAVE,
            nombre: `Carrera ${i}`,
          });
          const t = await iniciarSesion(
            `carrera${i}-${corrida}@example.com`,
            CLAVE,
          );

          const [baja, reserva] = await Promise.all([
            eliminar(t),
            reservar(t, 3 + i),
          ]);

          const activas = (
            await db().collection('reservas').where('clienteUid', '==', u).get()
          ).docs.filter((d) =>
            ['pendiente', 'confirmada'].includes(d.data().estado),
          );
          if (baja.status === 204) {
            expect(activas).toHaveLength(0);
            expect(await existeEnAuth(u)).toBe(false);
            expect([403, 404, 409]).toContain(reserva.status);
          } else {
            expect(baja.status).toBe(409);
            expect(reserva.status).toBe(201);
            expect(activas).toHaveLength(1);
            expect(await existeEnAuth(u)).toBe(true);
          }
        }
      },
    );
  });
});
