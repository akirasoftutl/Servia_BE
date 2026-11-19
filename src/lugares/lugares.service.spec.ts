import { HttpException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LimitePeticionesService } from './limite-peticiones.service.js';
import {
  type ClienteHttp,
  LugaresService,
  MASCARA_DE_CAMPOS,
  MENSAJE_SIN_SUGERENCIAS,
  URL_AUTOCOMPLETAR,
} from './lugares.service.js';

// Valor ficticio: nunca es una llave real de Google.
const LLAVE = 'llave-falsa-de-prueba-123';

function config(apiKey?: string): ConfigService {
  return { get: () => ({ apiKey }) } as unknown as ConfigService;
}

function respuestaJson(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function prediccion(texto: string) {
  return {
    placePrediction: {
      place: 'places/abc',
      placeId: 'abc',
      types: ['street_address'],
      text: { text: texto, matches: [{ endOffset: 4 }] },
    },
  };
}

// null representa la variable ausente (undefined activaría el valor por defecto).
function crear(http: ClienteHttp, apiKey: string | null = LLAVE) {
  return new LugaresService(
    config(apiKey ?? undefined),
    http,
    new LimitePeticionesService(() => 0),
  );
}

async function capturar(promesa: Promise<unknown>): Promise<HttpException> {
  try {
    await promesa;
  } catch (error) {
    return error as HttpException;
  }
  throw new Error('Se esperaba un error');
}

describe('LugaresService (Servia_BE#61)', () => {
  const logError = vi.spyOn(Logger.prototype, 'error');
  const logWarn = vi.spyOn(Logger.prototype, 'warn');

  beforeEach(() => {
    logError.mockImplementation(() => undefined);
    logWarn.mockImplementation(() => undefined);
  });
  afterEach(() => {
    logError.mockReset();
    logWarn.mockReset();
  });

  it('pide a Google solo México, en español, con el token de sesión y la máscara de campos', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(respuestaJson({}));
    await crear(http).autocompletar('n1', 'Blvd López Mateos', 'sesion-1');

    expect(http).toHaveBeenCalledOnce();
    const [url, init] = http.mock.calls[0];
    expect(url).toBe(URL_AUTOCOMPLETAR);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': LLAVE,
      'X-Goog-FieldMask': MASCARA_DE_CAMPOS,
    });
    expect(MASCARA_DE_CAMPOS).toBe(
      'suggestions.placePrediction.text.text,suggestions.placePrediction.placeId',
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      input: 'Blvd López Mateos',
      includedRegionCodes: ['mx'],
      languageCode: 'es',
      sessionToken: 'sesion-1',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('devuelve como máximo 5 sugerencias y texto e identificador opaco', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(
      respuestaJson({
        suggestions: [1, 2, 3, 4, 5, 6, 7].map((n) =>
          prediccion(`Calle ${n}, León, Gto., México`),
        ),
      }),
    );
    const sugerencias = await crear(http).autocompletar('n1', 'Calle', 's');

    expect(sugerencias).toEqual(
      [1, 2, 3, 4, 5].map((n) => ({
        texto: `Calle ${n}, León, Gto., México`,
        lugarId: 'abc',
      })),
    );
    for (const sugerencia of sugerencias) {
      expect(Object.keys(sugerencia)).toEqual(['texto', 'lugarId']);
    }
  });

  it('descarta entradas sin predicción de lugar o sin texto', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(
      respuestaJson({
        suggestions: [
          { queryPrediction: { text: { text: 'consulta' } } },
          { placePrediction: {} },
          { placePrediction: { text: { text: '   ' } } },
          { placePrediction: { text: { text: 42 } } },
          null,
          prediccion('Av. Siempre Viva 742'),
        ],
      }),
    );
    expect(await crear(http).autocompletar('n1', 'Av.', 's')).toEqual([
      { texto: 'Av. Siempre Viva 742', lugarId: 'abc' },
    ]);
  });

  it('sin suggestions en la respuesta devuelve una lista vacía', async () => {
    const http = vi.fn<ClienteHttp>().mockResolvedValue(respuestaJson({}));
    expect(await crear(http).autocompletar('n1', 'zzzz', 's')).toEqual([]);
  });

  describe('responde 503 con mensaje en español sin llamar a Google si falta la llave', () => {
    for (const [caso, llave] of [
      ['ausente', null],
      ['vacía', ''],
      ['solo espacios', '   '],
    ] as const) {
      it(`llave ${caso}`, async () => {
        const http = vi.fn<ClienteHttp>();
        const servicio = crear(http, llave);
        expect(logWarn).toHaveBeenCalledWith(
          expect.stringContaining('GOOGLE_PLACES_API_KEY'),
        );

        const error = await capturar(servicio.autocompletar('n1', 'abc', 's'));
        expect(error.getStatus()).toBe(503);
        expect(error.message).toBe(MENSAJE_SIN_SUGERENCIAS);
        expect(http).not.toHaveBeenCalled();
      });
    }
  });

  describe('responde 503 si Google falla, sin filtrar la llave', () => {
    const fallos: [string, () => Promise<Response>][] = [
      [
        'tiempo límite',
        () =>
          Promise.reject(
            new DOMException('The operation timed out.', 'TimeoutError'),
          ),
      ],
      [
        'error de red',
        () => Promise.reject(new TypeError(`fetch failed ${LLAVE}`)),
      ],
      ['400', async () => respuestaJson({ error: { message: LLAVE } }, 400)],
      ['403', async () => respuestaJson({ error: { message: LLAVE } }, 403)],
      ['500', async () => respuestaJson({ error: { message: LLAVE } }, 500)],
      [
        'JSON inválido',
        async () => new Response(`<html>${LLAVE}</html>`, { status: 200 }),
      ],
    ];
    for (const [caso, falla] of fallos) {
      it(caso, async () => {
        const http = vi.fn<ClienteHttp>().mockImplementation(falla);
        const error = await capturar(
          crear(http).autocompletar('n1', 'abc', 's'),
        );

        expect(error.getStatus()).toBe(503);
        expect(error.message).toBe(MENSAJE_SIN_SUGERENCIAS);
        expect(JSON.stringify(error.getResponse())).not.toContain(LLAVE);
        expect(logError).toHaveBeenCalledOnce();
        const registrado = JSON.stringify(logError.mock.calls);
        expect(registrado).not.toContain(LLAVE);
        expect(registrado).not.toContain('X-Goog-Api-Key');
        expect(registrado).not.toContain(URL_AUTOCOMPLETAR);
      });
    }
  });

  it('cuenta cada petición validada y responde 429 al pasar el límite sin llamar a Google', async () => {
    const http = vi
      .fn<ClienteHttp>()
      .mockImplementation(async () => respuestaJson({}));
    const servicio = crear(http);
    for (let i = 0; i < 30; i++) {
      await servicio.autocompletar('n1', 'abc', 's');
    }

    const error = await capturar(servicio.autocompletar('n1', 'abc', 's'));
    expect(error.getStatus()).toBe(429);
    expect(http).toHaveBeenCalledTimes(30);
  });
});
