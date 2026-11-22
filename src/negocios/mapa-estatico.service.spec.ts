import { readdirSync, readFileSync, statSync } from 'node:fs';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MapaEstaticoService,
  TIEMPO_LIMITE_MAPA_MS,
} from './mapa-estatico.service.js';
import configuracion from '../configuracion.js';

// Valor sintético: nunca usar credenciales reales en pruebas.
const LLAVE = 'llave-falsa-mapa-119';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=',
  'base64',
);
const opciones = { ancho: 600, alto: 300, zoom: 16 };
const ubicacion = { lat: 21.123456, lng: -101.654321 };
const respuesta = () =>
  new Response(PNG, { headers: { 'Content-Type': 'image/png' } });

describe('Mapa estático HU-N103/C92', () => {
  const http = vi.fn<typeof fetch>();
  const crear = (llave: string | undefined = LLAVE) =>
    new MapaEstaticoService(
      new ConfigService({ googleMapsStatic: { apiKey: llave } }),
      http,
    );
  beforeEach(() => {
    http.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('C1 arma el centro, marcador, tamaño, zoom, escala e idioma y devuelve solo PNG', async () => {
    http.mockResolvedValue(respuesta());
    expect(await crear().obtener(ubicacion, opciones)).toEqual(PNG);
    const url = new URL(http.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe(
      'https://maps.googleapis.com/maps/api/staticmap',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      center: '21.123456,-101.654321',
      markers: '21.123456,-101.654321',
      zoom: '16',
      size: '600x300',
      scale: '2',
      language: 'es',
      format: 'png',
      key: LLAVE,
    });
    expect(http.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });
  it('C1 respeta los tamaños y acercamiento indicados', async () => {
    http.mockResolvedValue(respuesta());
    await crear().obtener(ubicacion, { ancho: 100, alto: 640, zoom: 19 });
    const url = new URL(http.mock.calls[0][0] as string);
    expect(url.searchParams.get('size')).toBe('100x640');
    expect(url.searchParams.get('zoom')).toBe('19');
  });
  it('C6 sin llave falla con 503 sin hacer HTTP', async () => {
    await expect(crear('').obtener(ubicacion, opciones)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(http).not.toHaveBeenCalled();
  });
  it('C6 carga la configuración opcional y recorta espacios', () => {
    const anterior = process.env.GOOGLE_MAPS_STATIC_API_KEY;
    try {
      delete process.env.GOOGLE_MAPS_STATIC_API_KEY;
      expect(configuracion().googleMapsStatic.apiKey).toBeUndefined();
      process.env.GOOGLE_MAPS_STATIC_API_KEY = ` ${LLAVE} `;
      expect(configuracion().googleMapsStatic.apiKey).toBe(LLAVE);
    } finally {
      if (anterior === undefined) delete process.env.GOOGLE_MAPS_STATIC_API_KEY;
      else process.env.GOOGLE_MAPS_STATIC_API_KEY = anterior;
    }
  });
  it.each(['http', 'red', 'html', 'firma', 'llave', 'cuerpo'])(
    'C5/C6 oculta datos externos y no registra secretos al fallar: %s',
    async (caso) => {
      const logs = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'].map(
        (m) =>
          vi.spyOn(Logger.prototype, m as 'log').mockImplementation(() => {}),
      );
      if (caso === 'red')
        http.mockRejectedValue(
          new Error(`https://google.invalid/?key=${LLAVE}`),
        );
      else if (caso === 'cuerpo') {
        const r = respuesta();
        vi.spyOn(r, 'arrayBuffer').mockRejectedValue(new Error(LLAVE));
        http.mockResolvedValue(r);
      } else
        http.mockResolvedValue(
          new Response(
            caso === 'llave' ? Buffer.concat([PNG, Buffer.from(LLAVE)]) : LLAVE,
            {
              status: caso === 'http' ? 403 : 200,
              headers: {
                'Content-Type': caso === 'html' ? 'text/html' : 'image/png',
              },
            },
          ),
        );
      try {
        const error = await crear()
          .obtener(ubicacion, opciones)
          .catch((e) => e as ServiceUnavailableException);
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect(
          (error as ServiceUnavailableException).getResponse(),
        ).toMatchObject({
          statusCode: 503,
          message: 'No se pudo cargar el mapa.',
        });
        expect(JSON.stringify(error)).not.toContain(LLAVE);
        expect(logs.flatMap((l) => l.mock.calls)).toEqual([]);
      } finally {
        logs.forEach((l) => l.mockRestore());
      }
    },
  );
  it.each(['cabeceras', 'cuerpo'])(
    'C6 interrumpe a los cinco segundos incluso si se atasca: %s',
    async (fase) => {
      expect(TIEMPO_LIMITE_MAPA_MS).toBe(5000);
      vi.useFakeTimers();
      if (fase === 'cabeceras') http.mockReturnValue(new Promise(() => {}));
      else {
        const r = respuesta();
        vi.spyOn(r, 'arrayBuffer').mockReturnValue(new Promise(() => {}));
        http.mockResolvedValue(r);
      }
      const pendiente = expect(
        crear().obtener(ubicacion, opciones),
      ).rejects.toThrow('No se pudo cargar el mapa.');
      await vi.advanceTimersByTimeAsync(5000 - 1);
      expect(http.mock.calls[0][1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pendiente;
      expect(http.mock.calls[0][1]?.signal?.aborted).toBe(true);
    },
  );
  it('C5 documenta la llave sin valor y no hay llaves de Google en el repo', () => {
    const leer = (ruta: string) =>
      readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8');
    expect(leer('.env.example')).toMatch(/^GOOGLE_MAPS_STATIC_API_KEY=$/m);
    const guia = leer('docs/google-maps.md');
    expect(guia).toContain('GOOGLE_MAPS_STATIC_API_KEY');
    expect(guia).toContain('Maps Static API');
    // Formato público de las llaves de Google (AIza + 35 caracteres).
    const patron = /AIza[0-9A-Za-z_-]{35}/;
    const raiz = new URL('../../', import.meta.url);
    const revisar = (ruta: string): string[] => {
      const url = new URL(ruta, raiz);
      if (statSync(url).isDirectory())
        return readdirSync(url).flatMap((n) => revisar(`${ruta}/${n}`));
      return patron.test(readFileSync(url, 'utf8')) ? [ruta] : [];
    };
    expect(
      ['src', 'test', 'docs', '.env.example', 'README.md'].flatMap(revisar),
    ).toEqual([]);
  });
});
