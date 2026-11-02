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
