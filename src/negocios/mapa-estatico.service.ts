import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../configuracion.js';

export const CLIENTE_HTTP_MAPA = Symbol('CLIENTE_HTTP_MAPA');
export type ClienteHttpMapa = typeof fetch;
export const TIEMPO_LIMITE_MAPA_MS = 5000;
const MENSAJE_ERROR = 'No se pudo cargar el mapa.';
const FIRMA_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export interface OpcionesMapa {
  ancho: number;
  alto: number;
  zoom: number;
}

// HU-N103/C92, T18: solo recibe coordenadas persistidas por la API.
@Injectable()
export class MapaEstaticoService {
  private readonly llave?: string;

  constructor(
    config: ConfigService,
    @Inject(CLIENTE_HTTP_MAPA) private readonly http: ClienteHttpMapa,
  ) {
    this.llave = config
      .get<Configuracion['googleMapsStatic']>('googleMapsStatic')
      ?.apiKey?.trim();
  }

  async obtener(
    ubicacion: { lat: number; lng: number },
    opciones: OpcionesMapa,
  ): Promise<Buffer> {
    if (!this.llave) throw new ServiceUnavailableException(MENSAJE_ERROR);
    const url = new URL('https://maps.googleapis.com/maps/api/staticmap');
    const coordenadas = `${ubicacion.lat},${ubicacion.lng}`;
    for (const [nombre, valor] of Object.entries({
      center: coordenadas,
      markers: coordenadas,
      zoom: String(opciones.zoom),
      size: `${opciones.ancho}x${opciones.alto}`,
      scale: '2',
      language: 'es',
      format: 'png',
      key: this.llave,
    }))
      url.searchParams.set(nombre, valor);

    const controlador = new AbortController();
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    try {
      // El límite incluye la descarga del cuerpo y funciona aun si el doble HTTP
      // no atiende la señal. No se registra la URL ni ningún error del proveedor.
      const limite = new Promise<never>((_, rechazar) => {
        temporizador = setTimeout(() => {
          controlador.abort();
          rechazar(new Error('Tiempo de espera agotado'));
        }, TIEMPO_LIMITE_MAPA_MS);
      });
      const descargar = async () => {
        const respuesta = await this.http(url.toString(), {
          method: 'GET',
          signal: controlador.signal,
          redirect: 'error',
        });
        if (
          !respuesta.ok ||
          respuesta.headers.get('content-type')?.split(';')[0] !== 'image/png'
        )
          throw new Error('Imagen no disponible');
        const imagen = Buffer.from(await respuesta.arrayBuffer());
        if (
          !imagen.subarray(0, 8).equals(FIRMA_PNG) ||
          imagen.includes(this.llave!)
        )
          throw new Error('Imagen inválida');
        return imagen;
      };
      return await Promise.race([descargar(), limite]);
    } catch {
      throw new ServiceUnavailableException(MENSAJE_ERROR);
    } finally {
      clearTimeout(temporizador);
    }
  }
}
