import { readFileSync } from 'node:fs';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { FieldValue } from 'firebase-admin/firestore';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FirebaseService } from '../src/comun/firebase/firebase.service.js';
import { exceptionFactoryValidacion } from '../src/comun/validacion/validacion.js';
import { direccion } from '../src/negocios/direccion.fixture.js';
import { armarDireccionTexto } from '../src/negocios/direccion.util.js';

const invalidas: [string, unknown][] = [
  ['texto suelto', 'Calle Sol 123'],
  ['null', null],
  ['arreglo', [direccion]],
  ['código corto', { ...direccion, codigoPostal: '1234' }],
  ['código largo', { ...direccion, codigoPostal: '123456' }],
  ['código con letras', { ...direccion, codigoPostal: '12a45' }],
  ['código numérico', { ...direccion, codigoPostal: 37000 }],
  ['estado ajeno', { ...direccion, estado: 'Texas' }],
  ['interior largo', { ...direccion, numeroInterior: 'a'.repeat(11) }],
  ['interior null', { ...direccion, numeroInterior: null }],
  ['campo desconocido', { ...direccion, pais: 'México' }],
  ['coordenadas', { ...direccion, latitud: 21, longitud: -101 }],
];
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
  invalidas.push(
    [`sin ${campo}`, parcial],
    [`${campo} vacío`, { ...direccion, [campo]: '   ' }],
    [`${campo} no textual`, { ...direccion, [campo]: 123 }],
  );
}
for (const [campo, min, max] of [
  ['calle', 2, 100],
  ['numeroExterior', 1, 10],
  ['colonia', 2, 80],
  ['municipio', 2, 80],
] as const) {
  invalidas.push(
    [
      `${campo} demasiado corto`,
      { ...direccion, [campo]: 'a'.repeat(min - 1) },
    ],
    [
      `${campo} demasiado largo`,
      { ...direccion, [campo]: 'a'.repeat(max + 1) },
    ],
  );
}

describe('Dirección del negocio por HTTP, sin servicios externos', () => {
  let app: INestApplication;
  let datos: Record<string, unknown>;
  const escritura = vi.fn();
  const conexionExterna = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => {
      throw new Error('No se permiten llamadas externas');
    });
  const base = {
    nombre: 'Barbería',
    descripcion: 'Cortes',
    categoriaId: 'cabello-barba',
    telefono: '4771234567',
    correoContacto: 'hola@barberia.mx',
    activo: true,
    visible: true,
    tieneHorario: true,
    serviciosActivos: 1,
  };
  beforeAll(async () => {
    const servicios = {
      where: () => servicios,
      get: async () => ({ docs: [{ data: () => ({ nombre: 'Corte' }) }] }),
    };
    const documento = {
      get: async () => ({ id: 'n1', exists: true, data: () => datos }),
      update: async (payload: Record<string, unknown>) => {
        escritura(payload);
        for (const [campo, valor] of Object.entries(payload)) {
          if (valor instanceof FieldValue && valor.isEqual(FieldValue.delete()))
            delete datos[campo];
          else datos[campo] = valor;
        }
      },
      collection: (nombre: string) =>
        nombre === 'servicios'
          ? servicios
          : { doc: () => ({ get: async () => ({ exists: false }) }) },
    };
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService)
      .useValue({
        configurado: false,
        auth: () => ({
          verifyIdToken: async (tipo: string) => ({ uid: 'n1', tipo }),
        }),
        firestore: () => ({
          collection: (nombre: string) => {
            if (nombre !== 'negocios')
              throw new Error(`Colección inesperada: ${nombre}`);
            return {
              doc: (uid: string) => {
                expect(uid).toBe('n1');
                return documento;
              },
            };
          },
        }),
      })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: exceptionFactoryValidacion,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    datos = { ...base };
    escritura.mockClear();
    conexionExterna.mockClear();
  });
  afterEach(() => {
    expect(conexionExterna).not.toHaveBeenCalled();
  });
  afterAll(async () => {
    await app.close();
    conexionExterna.mockRestore();
  });
  const put = (body: unknown) =>
    request(app.getHttpServer())
      .put('/negocios/mio')
      .set('Authorization', 'Bearer negocio')
      .send(body);

  it('guarda los campos recortados y lee el mismo objeto y texto en ambos perfiles', async () => {
    const enviada = Object.fromEntries(
      Object.entries(direccion).map(([k, v]) => [k, ` ${v} `]),
    );
    const respuesta = await put({ direccion: enviada }).expect(200);
    expect(datos.direccion).toEqual(direccion);
    expect(datos).not.toHaveProperty('direccionTexto');
    expect(respuesta.body).toMatchObject({
      direccion,
      direccionTexto: armarDireccionTexto(direccion),
      perfilCompleto: true,
      visible: true,
    });
    for (const ruta of ['/negocios/mio', '/negocios/n1']) {
      const lectura = await request(app.getHttpServer())
        .get(ruta)
        .set('Authorization', 'Bearer negocio')
        .expect(200);
      expect(lectura.body).toMatchObject({
        direccion,
        direccionTexto: armarDireccionTexto(direccion),
      });
    }
  });
  it('acepta extremos válidos y el interior opcional', async () => {
    for (const largo of ['min', 'max']) {
      const valida = {
        calle: 'a'.repeat(largo === 'min' ? 2 : 100),
        numeroExterior: '1'.repeat(largo === 'min' ? 1 : 10),
        colonia: 'b'.repeat(largo === 'min' ? 2 : 80),
        codigoPostal: '00001',
        municipio: 'c'.repeat(largo === 'min' ? 2 : 80),
        estado: 'Ciudad de México',
      };
      const respuesta = await put({ direccion: valida }).expect(200);
      expect(respuesta.body.direccion).toEqual(valida);
      expect(respuesta.body.direccionTexto).not.toContain('Int.');
    }
  });
  it.each(['', '   '])(
    'omite el interior vacío %j al guardar y devolver la dirección',
    async (numeroInterior) => {
      const { numeroInterior: _interior, ...sinInterior } = direccion;
      const respuesta = await put({
        direccion: { ...direccion, numeroInterior },
      }).expect(200);

      expect(datos.direccion).toEqual(sinInterior);
      expect(datos.direccion).not.toHaveProperty('numeroInterior');
      expect(respuesta.body.direccion).toEqual(sinInterior);
      expect(respuesta.body.direccionTexto).toBe(
        'Blvd. Adolfo López Mateos 123, Col. Centro, 37000, León, Guanajuato',
      );
      const lectura = await request(app.getHttpServer())
        .get('/negocios/mio')
        .set('Authorization', 'Bearer negocio')
        .expect(200);
      expect(lectura.body.direccion).toEqual(sinInterior);
    },
  );
  it.each(invalidas)(
    '400 en español y ninguna escritura: %s',
    async (_nombre, valor) => {
      const respuesta = await put({ direccion: valor }).expect(400);
      expect(respuesta.body.message.length).toBeGreaterThan(0);
      expect(
        respuesta.body.message.every((mensaje: string) =>
          /campo|dirección|código postal|estado/.test(mensaje),
        ),
      ).toBe(true);
      expect(escritura).not.toHaveBeenCalled();
    },
  );
  it.each(['texto', 'migrado'])(
    'el legado %s sigue completo y visible hasta reemplazar la dirección',
    async (tipo) => {
      datos = {
        ...base,
        ...(tipo === 'texto'
          ? { direccion: ' Dirección anterior ' }
          : { direccion: null, direccionTexto: ' Dirección anterior ' }),
      };
      for (const ruta of ['/negocios/mio', '/negocios/n1']) {
        const respuesta = await request(app.getHttpServer())
          .get(ruta)
          .set('Authorization', 'Bearer negocio')
          .expect(200);
        expect(respuesta.body).toMatchObject({
          direccion: null,
          direccionTexto: ' Dirección anterior ',
        });
        if (ruta.endsWith('mio'))
          expect(respuesta.body.perfilCompleto).toBe(true);
      }
      const sinDireccion = await put({
        descripcion: 'Nueva descripción',
      }).expect(200);
      expect(sinDireccion.body.perfilCompleto).toBe(true);
      expect(sinDireccion.body.direccionTexto).toBe(' Dirección anterior ');
      await put({ direccion }).expect(200);
      expect(datos.direccion).toEqual(direccion);
      expect(datos).not.toHaveProperty('direccionTexto');
    },
  );
  it('RN-10 detecta el objeto incompleto incluso si persiste un texto anterior', async () => {
    datos = {
      ...base,
      direccion: { calle: 'Sol' },
      direccionTexto: 'Texto viejo',
    };
    const respuesta = await request(app.getHttpServer())
      .get('/negocios/mio')
      .set('Authorization', 'Bearer negocio')
      .expect(200);
    expect(respuesta.body.perfilCompleto).toBe(false);
    expect(respuesta.body.camposFaltantes).toContain('direccion');
    const actualizada = await put({ descripcion: 'Edición' }).expect(200);
    expect(actualizada.body.visible).toBe(false);
  });
  it('rechaza PATCH sin escribir el perfil', async () => {
    await request(app.getHttpServer())
      .patch('/negocios/mio')
      .set('Authorization', 'Bearer negocio')
      .send({ direccion })
      .expect(404);
    expect(escritura).not.toHaveBeenCalled();
  });
  it('mantiene PUT y los permisos de cuenta de negocio', async () => {
    await request(app.getHttpServer())
      .put('/negocios/mio')
      .set('Authorization', 'Bearer negocio')
      .send({ direccion })
      .expect(200);
    escritura.mockClear();
    await request(app.getHttpServer())
      .put('/negocios/mio')
      .send({ direccion })
      .expect(401);
    await request(app.getHttpServer())
      .put('/negocios/mio')
      .set('Authorization', 'Bearer cliente')
      .send({ direccion })
      .expect(403);
    expect(escritura).not.toHaveBeenCalled();
  });
  // HU-N104: contrato HTTP con el guard y ValidationPipe reales; Firestore falso.
  it('HU-N104 C3 guarda, redondea, omite y borra sin consultar Google', async () => {
    const ubicacion = { lat: 21.123457, lng: -101.678902 };
    const guardada = await put({
      ubicacion: { lat: 21.1234567, lng: -101.6789019 },
    }).expect(200);
    expect(escritura).toHaveBeenLastCalledWith(
      expect.objectContaining({ ubicacion }),
    );
    expect(datos.ubicacion).toEqual(ubicacion);
    expect(guardada.body.ubicacion).toEqual(ubicacion);
    const omitida = await put({ descripcion: 'Otra descripción' }).expect(200);
    expect(datos.ubicacion).toEqual(ubicacion);
    expect(omitida.body.ubicacion).toEqual(ubicacion);
    const borrada = await put({ ubicacion: null }).expect(200);
    expect(escritura).toHaveBeenLastCalledWith(
      expect.objectContaining({ ubicacion: null }),
    );
    expect(datos.ubicacion).toBeNull();
    expect(borrada.body.ubicacion).toBeNull();
  });

  it.each([
    { lat: 14.5, lng: -118.5 },
    { lat: 32.8, lng: -86.5 },
    { lat: 14.5, lng: -86.5 },
    { lat: 32.8, lng: -118.5 },
  ])('HU-N104 C4 acepta límites de México %j', async (ubicacion) => {
    const respuesta = await put({ ubicacion }).expect(200);
    expect(datos.ubicacion).toEqual(ubicacion);
    expect(respuesta.body.ubicacion).toEqual(ubicacion);
  });

  it.each([
    ['latitud global', { lat: 95, lng: -101 }],
    ['longitud global', { lat: 21, lng: -181 }],
    ['latitud global negativa', { lat: -91, lng: -101 }],
    ['longitud global positiva', { lat: 21, lng: 181 }],
    ['al sur', { lat: 14.4999999, lng: -101 }],
    ['al norte', { lat: 32.8000001, lng: -101 }],
    ['al oeste', { lat: 21, lng: -118.5000001 }],
    ['al este', { lat: 21, lng: -86.4999999 }],
    ['otro país', { lat: 40, lng: -3 }],
    ['latitud texto', { lat: '21', lng: -101 }],
    ['longitud texto', { lat: 21, lng: '-101' }],
    ['sin latitud', { lng: -101 }],
    ['sin longitud', { lat: 21 }],
    ['latitud null', { lat: null, lng: -101 }],
    ['longitud null', { lat: 21, lng: null }],
    ['latitud booleana', { lat: true, lng: -101 }],
    ['longitud booleana', { lat: 21, lng: false }],
    ['objeto vacío', {}],
    ['arreglo', [{ lat: 21, lng: -101 }]],
    ['texto', '21,-101'],
    ['número', 21],
    ['campo adicional', { lat: 21, lng: -101, geohash: 'prohibido' }],
  ])(
    'HU-N104 C4 400 en español sin escritura: %s',
    async (_caso, ubicacion) => {
      const anterior = { ...datos };
      const respuesta = await put({ ubicacion }).expect(400);
      expect(respuesta.body.message.length).toBeGreaterThan(0);
      expect(
        respuesta.body.message.every((m: string) =>
          /latitud|longitud|ubicación|campo/.test(m),
        ),
      ).toBe(true);
      expect(escritura).not.toHaveBeenCalled();
      expect(datos).toEqual(anterior);
    },
  );

  it.each(Object.keys(direccion))(
    'HU-N104 C5 cambiar %s sin ubicación borra el pin',
    async (campo) => {
      datos = {
        ...base,
        direccion: { ...direccion },
        ubicacion: { lat: 21, lng: -101 },
      };
      const nueva = {
        ...direccion,
        [campo]:
          campo === 'codigoPostal'
            ? '37001'
            : campo === 'estado'
              ? 'Jalisco'
              : 'Otra',
      };
      const respuesta = await put({ direccion: nueva }).expect(200);
      expect(datos.ubicacion).toBeNull();
      expect(respuesta.body.ubicacion).toBeNull();
    },
  );

  it('HU-N104 C5 dirección igual en distinto orden y con espacios conserva el pin', async () => {
    const ubicacion = { lat: 21, lng: -101 };
    datos = { ...base, direccion, ubicacion };
    const igual = Object.fromEntries(
      Object.entries(direccion)
        .toReversed()
        .map(([k, v]) => [k, ` ${v} `]),
    );
    const respuesta = await put({ direccion: igual }).expect(200);
    expect(datos.ubicacion).toEqual(ubicacion);
    expect(respuesta.body.ubicacion).toEqual(ubicacion);
  });

  it('HU-N104 C5 cambiar dirección junto con ubicación respeta el pin nuevo o null', async () => {
    for (const ubicacion of [{ lat: 20, lng: -100 }, null]) {
      datos = { ...base, direccion, ubicacion: { lat: 21, lng: -101 } };
      const respuesta = await put({
        direccion: { ...direccion, calle: 'Otra calle' },
        ubicacion,
      }).expect(200);
      expect(datos.ubicacion).toEqual(ubicacion);
      expect(respuesta.body.ubicacion).toEqual(ubicacion);
    }
  });

  it.each([true, false])(
    'HU-N104 C7 ubicación no altera RN-10 ni visibilidad; dirección completa: %s',
    async (completa) => {
      for (const ubicacion of [{ lat: 21, lng: -101 }, null, undefined]) {
        datos = { ...base, ...(completa ? { direccion } : {}) };
        const respuesta = await put(
          ubicacion === undefined ? {} : { ubicacion },
        ).expect(200);
        expect(respuesta.body.perfilCompleto).toBe(completa);
        expect(respuesta.body.visible).toBe(completa);
        expect(respuesta.body.camposFaltantes).toEqual(
          completa ? [] : ['direccion'],
        );
        expect(respuesta.body.ubicacion).toEqual(ubicacion ?? null);
      }
    },
  );

  it('HU-N104 C8 cliente y sin sesión no escriben ubicación (RN-07, T3)', async () => {
    for (const [token, estado] of [
      ['', 401],
      ['cliente', 403],
    ] as const) {
      const peticion = request(app.getHttpServer()).put('/negocios/mio');
      if (token) peticion.set('Authorization', `Bearer ${token}`);
      await peticion.send({ ubicacion: { lat: 21, lng: -101 } }).expect(estado);
      expect(escritura).not.toHaveBeenCalled();
      expect(datos).not.toHaveProperty('ubicacion');
    }
  });

  it.each([{ lat: 21, lng: -101 }, null, undefined])(
    'HU-N104 C6 perfiles propio y público exponen ubicación %j sin escribir',
    async (ubicacion) => {
      datos = {
        ...base,
        direccion,
        ...(ubicacion === undefined ? {} : { ubicacion }),
      };
      const anterior = { ...datos };
      for (const ruta of ['/negocios/mio', '/negocios/n1']) {
        const peticion = request(app.getHttpServer()).get(ruta);
        if (ruta.endsWith('mio'))
          peticion.set('Authorization', 'Bearer negocio');
        const respuesta = await peticion.expect(200);
        expect(respuesta.body.ubicacion).toEqual(ubicacion ?? null);
      }
      expect(escritura).not.toHaveBeenCalled();
      expect(datos).toEqual(anterior);
    },
  );

  it.each([
    { activo: false, visible: true },
    { activo: true, visible: false },
    { activo: false, visible: false },
    { activo: true, visible: undefined },
  ])(
    'HU-N104 C9 404 público con ubicación si no está disponible %j',
    async (estado) => {
      datos = {
        ...base,
        ...estado,
        direccion,
        ubicacion: { lat: 21, lng: -101 },
      };
      const respuesta = await request(app.getHttpServer())
        .get('/negocios/n1')
        .expect(404);
      expect(respuesta.body.message).toBe(
        'Negocio no encontrado o no está disponible.',
      );
      expect(respuesta.body).not.toHaveProperty('ubicacion');
      expect(escritura).not.toHaveBeenCalled();
    },
  );

  it('HU-N104 C6 Swagger expone el mapa nullable en ambos perfiles', () => {
    const documento = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('HU-N104').setVersion('1').build(),
    );
    const schemas = documento.components!.schemas!;
    for (const nombre of ['RespuestaPerfilDto', 'RespuestaNegocioPublicoDto']) {
      expect(schemas[nombre]).toHaveProperty(
        'properties.ubicacion.nullable',
        true,
      );
      expect(schemas[nombre]).toHaveProperty('properties.ubicacion.allOf', [
        { $ref: '#/components/schemas/UbicacionDto' },
      ]);
    }
    expect(schemas.UbicacionDto).toMatchObject({
      required: ['lat', 'lng'],
      properties: {
        lat: { type: 'number', minimum: 14.5, maximum: 32.8 },
        lng: { type: 'number', minimum: -118.5, maximum: -86.5 },
      },
    });
  });

  it('HU-N104 C10 ejemplo del modelo de datos guarda y devuelve el mismo mapa en ambos perfiles', async () => {
    const documento = readFileSync(
      new URL('../docs/modelo-de-datos.md', import.meta.url),
      'utf8',
    );
    const seccion = documento
      .split('## 7. `negocios/{id}`')[1]
      .split('## 8.')[0];
    const ejemplo = JSON.parse(
      seccion.split('### Ejemplo')[1].split('```json')[1].split('```')[0],
    );
    const ubicacion = { lat: 21.123456, lng: -101.678901 };
    const respuesta = await put({
      direccion: ejemplo.direccion,
      ubicacion: ejemplo.ubicacion,
    }).expect(200);
    expect(datos.ubicacion).toEqual(ubicacion);
    expect(respuesta.body.ubicacion).toEqual(ubicacion);
    for (const ruta of ['/negocios/mio', '/negocios/n1']) {
      const peticion = request(app.getHttpServer()).get(ruta);
      if (ruta.endsWith('mio')) peticion.set('Authorization', 'Bearer negocio');
      const lectura = await peticion.expect(200);
      expect(lectura.body.ubicacion).toEqual(ubicacion);
    }
  });

  it('Swagger publica el objeto, las restricciones y direccionTexto en ambas respuestas', () => {
    const documento = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Prueba').setVersion('1').build(),
    );
    const schemas = documento.components!.schemas!;
    const esquema = schemas.DireccionDto as {
      properties: Record<
        string,
        {
          enum?: string[];
          minLength?: number;
          maxLength?: number;
          pattern?: string;
        }
      >;
      required: string[];
    };
    expect(Object.keys(esquema.properties).sort()).toEqual(
      Object.keys(direccion).sort(),
    );
    expect(esquema.required.sort()).toEqual(
      [
        'calle',
        'numeroExterior',
        'colonia',
        'codigoPostal',
        'municipio',
        'estado',
      ].sort(),
    );
    expect(esquema.properties.estado.enum).toHaveLength(32);
    expect(esquema.properties.calle).toMatchObject({
      minLength: 2,
      maxLength: 100,
    });
    expect(esquema.properties.codigoPostal.pattern).toBe('^\\d{5}$');
    for (const nombre of ['RespuestaPerfilDto', 'RespuestaNegocioPublicoDto']) {
      expect(schemas[nombre]).toHaveProperty('properties.direccion');
      expect(schemas[nombre]).toHaveProperty('properties.direccionTexto');
    }
    expect(documento.paths['/negocios/mio'].put).toBeDefined();
    expect(documento.paths['/negocios/mio'].patch).toBeUndefined();
  });
});
