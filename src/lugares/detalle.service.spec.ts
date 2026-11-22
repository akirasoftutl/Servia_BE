import { HttpException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ESTADOS_MEXICO } from '../negocios/dto/direccion.dto.js';
import { LimitePeticionesService } from './limite-peticiones.service.js';
import {
  type ClienteHttp,
  LugaresService,
  MENSAJE_SIN_DETALLE,
  extraerDomicilio,
} from './lugares.service.js';

const LLAVE = 'llave-falsa-detalle-96';
const componente = (tipo: string, longText: unknown) => ({
  types: [tipo],
  longText,
});
const componentes = [
  componente('route', 'Av. México'),
  componente('street_number', '123'),
  componente('sublocality_level_1', 'Centro'),
  componente('postal_code', '37000'),
  componente('locality', 'León'),
  componente('administrative_area_level_1', 'Guanajuato'),
];
const domicilio = {
  ubicacion: null,
  calle: 'Av. México',
  numeroExterior: '123',
  colonia: 'Centro',
  codigoPostal: '37000',
  municipio: 'León',
  estado: 'Guanajuato',
};
const vacio = {
  ubicacion: null,
  calle: '',
  numeroExterior: '',
  colonia: '',
  codigoPostal: '',
  municipio: '',
  estado: '',
};
const json = (datos: unknown = { addressComponents: componentes }) =>
  new Response(JSON.stringify(datos));
function crear(http: ClienteHttp, apiKey: string | undefined = LLAVE) {
  return new LugaresService(
    { get: () => ({ apiKey }) } as unknown as ConfigService,
    http,
    new LimitePeticionesService(() => 0),
  );
}
async function fallo(promesa: Promise<unknown>, estado: number) {
  const error = (await promesa.catch((e: unknown) => e)) as HttpException;
  expect(error).toBeInstanceOf(HttpException);
  expect(error.getStatus()).toBe(estado);
  if (estado === 503) expect(error.message).toBe(MENSAJE_SIN_DETALLE);
  expect(JSON.stringify(error.getResponse())).not.toContain(LLAVE);
}

describe('Detalle del domicilio (Servia_BE#96)', () => {
  const log = vi.spyOn(Logger.prototype, 'error');
  const warn = vi.spyOn(Logger.prototype, 'warn');
  const externo = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Prohibido salir a internet');
  });
  beforeEach(() => {
    log.mockImplementation(() => undefined);
    warn.mockImplementation(() => undefined);
  });
  afterEach(() => {
    log.mockClear();
    warn.mockClear();
    expect(externo).not.toHaveBeenCalled();
  });

  it('C1 devuelve campos separados y ubicación nula si está incompleta con cliente falso', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(
      json({
        addressComponents: componentes,
        location: { latitude: 1 },
        apiKey: LLAVE,
        types: ['route'],
      }),
    );
    expect(await crear(http).detalle('n1', 'abc', 's1')).toEqual(domicilio);
  });

  for (const [tipo, campo] of [
    ['route', 'calle'],
    ['street_number', 'numeroExterior'],
    ['sublocality_level_1', 'colonia'],
    ['postal_code', 'codigoPostal'],
    ['locality', 'municipio'],
    ['administrative_area_level_1', 'estado'],
  ] as const) {
    it(`C2 sin ${tipo} devuelve ${campo} vacío sin juntar calle y número`, async () => {
      const http = vi.fn<ClienteHttp>().mockResolvedValue(
        json({
          addressComponents: componentes.filter((c) => !c.types.includes(tipo)),
        }),
      );
      expect(await crear(http).detalle('n1', 'abc', 's')).toEqual({
        ...domicilio,
        [campo]: '',
      });
    });
  }
  it.each([
    {},
    null,
    { addressComponents: [] },
    { addressComponents: 'inválido' },
  ])('C2 sin componentes no inventa datos: %j', (datos) => {
    expect(extraerDomicilio(datos)).toEqual(vacio);
  });
  it('C1 mapea componentes en orden inverso y tipos múltiples', () => {
    expect(
      extraerDomicilio({
        addressComponents: componentes
          .toReversed()
          .map((c) => ({ ...c, types: ['political', ...c.types] })),
      }),
    ).toEqual(domicilio);
  });
  it('C1 con tipos repetidos conserva el primer texto válido', () => {
    expect(
      extraerDomicilio({
        addressComponents: [
          null,
          componente('route', ''),
          componente('route', 42),
          ...componentes,
          componente('route', 'Otra calle'),
        ],
      }),
    ).toEqual(domicilio);
  });
  it('C1 sin locality usa administrative_area_level_2', () => {
    expect(
      extraerDomicilio({
        addressComponents: [componente('administrative_area_level_2', 'Silao')],
      }).municipio,
    ).toBe('Silao');
  });
  it('C1 locality y sublocality tienen prioridad sin depender del orden', () => {
    expect(
      extraerDomicilio({
        addressComponents: [
          componente('neighborhood', 'Otra colonia'),
          componente('administrative_area_level_2', 'Otro municipio'),
          ...componentes,
        ],
      }),
    ).toEqual(domicilio);
  });
  it('C1 sin sublocality usa neighborhood', () => {
    expect(
      extraerDomicilio({
        addressComponents: [componente('neighborhood', 'Barrio')],
      }).colonia,
    ).toBe('Barrio');
  });
  for (const [entrada, salida] of [
    ['CDMX', 'Ciudad de México'],
    ['ciudad de mexico', 'Ciudad de México'],
    [' MÉXICO ', 'Estado de México'],
    ['nuevo leon', 'Nuevo León'],
    ['Texas', ''],
    ['', ''],
    ...ESTADOS_MEXICO.map((e) => [e, e]),
  ]) {
    it(`C3 normaliza ${entrada} a ${salida}`, () => {
      expect(
        extraerDomicilio({
          addressComponents: [
            componente('administrative_area_level_1', entrada),
          ],
        }).estado,
      ).toBe(salida);
    });
  }

  it('C6 envía addressComponents y location, sesión, idioma y llave en header; codifica el id opaco', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(json());
    const tiempo = vi.spyOn(AbortSignal, 'timeout');
    try {
      const respuesta = await crear(http).detalle('n1', 'a/b?c#d', 'sesion-96');
      const [destino, opciones] = http.mock.calls[0];
      const url = new URL(destino as string);
      expect(url.origin + url.pathname).toBe(
        'https://places.googleapis.com/v1/places/a%2Fb%3Fc%23d',
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        sessionToken: 'sesion-96',
        languageCode: 'es',
      });
      expect(opciones?.method).toBe('GET');
      expect(opciones?.headers).toEqual({
        'X-Goog-Api-Key': LLAVE,
        'X-Goog-FieldMask': 'addressComponents,location',
      });
      expect(opciones?.signal).toBeInstanceOf(AbortSignal);
      expect(tiempo).toHaveBeenCalledWith(5000);
      expect(JSON.stringify(respuesta)).not.toContain(LLAVE);
      expect(
        JSON.stringify([...log.mock.calls, ...warn.mock.calls]),
      ).not.toContain(LLAVE);
    } finally {
      tiempo.mockRestore();
    }
  });
  it.each(['', '   '])(
    'C5 sin llave %j responde 503 sin HTTP',
    async (llave) => {
      const http = vi.fn<ClienteHttp>();
      await fallo(crear(http, llave).detalle('n1', 'abc', 's'), 503);
      expect(http).not.toHaveBeenCalled();
    },
  );
  it('C5 llave ausente responde 503', async () => {
    const http = vi.fn<ClienteHttp>();
    const servicio = new LugaresService(
      { get: () => undefined } as unknown as ConfigService,
      http,
      new LimitePeticionesService(() => 0),
    );
    await fallo(servicio.detalle('n1', 'abc', 's'), 503);
    expect(http).not.toHaveBeenCalled();
  });
  for (const estado of [400, 403, 404, 429, 500]) {
    it(`C5 Google ${estado} responde 503 sin filtrar llave`, async () => {
      const http = vi
        .fn<ClienteHttp>()
        .mockResolvedValue(new Response(LLAVE, { status: estado }));
      await fallo(crear(http).detalle('n1', 'abc', 's'), 503);
      expect(JSON.stringify(log.mock.calls)).not.toContain(LLAVE);
      expect(log).toHaveBeenCalledOnce();
    });
  }
  it.each(['red', 'json'])(
    'C5 fallo de %s responde 503 sin filtrar llave en logs',
    async (tipo) => {
      const http = vi.fn<ClienteHttp>();
      if (tipo === 'red')
        http.mockRejectedValue(
          Object.assign(new Error(LLAVE), { name: LLAVE }),
        );
      else http.mockResolvedValue(new Response(LLAVE));
      await fallo(crear(http).detalle('n1', 'abc', 's'), 503);
      expect(JSON.stringify(log.mock.calls)).not.toContain(LLAVE);
      expect(log).toHaveBeenCalledOnce();
    },
  );
  it('C5 aborto real de la señal al superar cinco segundos responde 503', async () => {
    const http = vi.fn<ClienteHttp>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener(
            'abort',
            () => reject(init!.signal!.reason),
            { once: true },
          );
        }),
    );
    await fallo(crear(http).detalle('n1', 'abc', 's'), 503);
    expect(JSON.stringify(log.mock.calls)).not.toContain(LLAVE);
  }, 7000);
  it('C5 comparte el límite con autocompletar y lo separa por negocio', async () => {
    const http = vi.fn<ClienteHttp>().mockImplementation(async () => json());
    const servicio = crear(http);
    for (let i = 0; i < 15; i++) {
      await servicio.autocompletar('n1', 'abc', 's');
      await servicio.detalle('n1', 'abc', 's');
    }
    await fallo(servicio.detalle('n1', 'abc', 's'), 429);
    expect(http).toHaveBeenCalledTimes(30);
    await expect(servicio.detalle('n2', 'abc', 's')).resolves.toEqual(
      domicilio,
    );
  });
});

describe('HU-N104 C1 coordenadas de Places New', () => {
  it('mapea latitude/longitude a lat/lng y descarta datos crudos', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(
      json({
        addressComponents: componentes,
        location: { latitude: 21.12345678, longitude: -101.6, apiKey: LLAVE },
      }),
    );
    expect(await crear(http).detalle('n1', 'abc', 's')).toEqual({
      ...domicilio,
      ubicacion: { lat: 21.12345678, lng: -101.6 },
    });
  });
  it.each([
    undefined,
    null,
    {},
    { latitude: 21 },
    { longitude: -101 },
    { lat: 21, lng: -101 },
    { latitude: '21', longitude: -101 },
    { latitude: NaN, longitude: -101 },
    { latitude: 21, longitude: Infinity },
    { latitude: -Infinity, longitude: -101 },
    { latitude: 21, longitude: null },
    { latitude: true, longitude: -101 },
    [],
  ])('devuelve null con location inválida %j', (location) => {
    expect(extraerDomicilio({ location }).ubicacion).toBeNull();
  });
});
