import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ESTADOS_MEXICO } from '../negocios/dto/direccion.dto.js';
import type { DetalleDomicilioDto } from './dto/detalle-domicilio.dto.js';
import type { Configuracion } from '../configuracion.js';
import { LimitePeticionesService } from './limite-peticiones.service.js';

// Cliente HTTP con la firma de fetch. Se inyecta para usar uno falso en las pruebas:
// ninguna prueba debe llamar a Google.
export const CLIENTE_HTTP_LUGARES = Symbol('CLIENTE_HTTP_LUGARES');
export type ClienteHttp = typeof fetch;

export const URL_AUTOCOMPLETAR =
  'https://places.googleapis.com/v1/places:autocomplete';
// Solo texto e identificador opaco: sin tipos ni coordenadas (Servia_BE#96).
export const MASCARA_DE_CAMPOS =
  'suggestions.placePrediction.text.text,suggestions.placePrediction.placeId';
export const MASCARA_DETALLE = 'addressComponents,location';
export const MENSAJE_SIN_DETALLE =
  'No se pudo obtener el detalle. Completa la dirección a mano.';
export const TIEMPO_LIMITE_MS = 5000;
export const MAXIMO_SUGERENCIAS = 5;
export const MENSAJE_SIN_SUGERENCIAS =
  'No se pudieron obtener sugerencias. Escribe la dirección a mano.';

export interface SugerenciaDomicilio {
  texto: string;
  lugarId: string;
}

// Sugiere domicilios de México con Google Places API (New) Autocomplete (Servia_BE#61).
// La llave vive solo en la API, va en el header X-Goog-Api-Key y nunca se devuelve ni se
// escribe en los logs. Cualquier fallo de Google o la falta de llave responde 503.
@Injectable()
export class LugaresService {
  private readonly logger = new Logger(LugaresService.name);
  private readonly llave?: string;

  constructor(
    config: ConfigService,
    @Inject(CLIENTE_HTTP_LUGARES) private readonly http: ClienteHttp,
    private readonly limite: LimitePeticionesService,
  ) {
    this.llave = config
      .get<Configuracion['googlePlaces']>('googlePlaces')
      ?.apiKey?.trim();
    if (!this.llave) {
      this.logger.warn(
        'Falta la variable GOOGLE_PLACES_API_KEY (ver .env.example): la API arranca, pero las rutas de lugares responderán 503.',
      );
    }
  }

  async autocompletar(
    uid: string,
    q: string,
    sesion: string,
  ): Promise<SugerenciaDomicilio[]> {
    this.limite.registrar(uid);
    if (!this.llave) {
      throw new ServiceUnavailableException(MENSAJE_SIN_SUGERENCIAS);
    }

    let respuesta: Response;
    try {
      respuesta = await this.http(URL_AUTOCOMPLETAR, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.llave,
          'X-Goog-FieldMask': MASCARA_DE_CAMPOS,
        },
        body: JSON.stringify({
          input: q,
          includedRegionCodes: ['mx'],
          languageCode: 'es',
          sessionToken: sesion,
        }),
        signal: AbortSignal.timeout(TIEMPO_LIMITE_MS),
      });
    } catch (error) {
      // Solo el tipo de error: el mensaje podría arrastrar datos de la petición.
      return this.fallar(
        `no respondió (${error instanceof Error ? error.name : 'error desconocido'})`,
      );
    }

    if (!respuesta.ok) {
      return this.fallar(`respondió con estado ${respuesta.status}`);
    }

    let datos: unknown;
    try {
      datos = await respuesta.json();
    } catch {
      return this.fallar('respondió con un JSON inválido');
    }

    return extraerSugerencias(datos);
  }

  async detalle(
    uid: string,
    lugarId: string,
    sesion: string,
  ): Promise<DetalleDomicilioDto> {
    this.limite.registrar(uid);
    if (!this.llave) {
      throw new ServiceUnavailableException(MENSAJE_SIN_DETALLE);
    }
    const url = new URL(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(lugarId)}`,
    );
    url.searchParams.set('sessionToken', sesion);
    url.searchParams.set('languageCode', 'es');
    try {
      const respuesta = await this.http(url.toString(), {
        method: 'GET',
        headers: {
          'X-Goog-Api-Key': this.llave,
          'X-Goog-FieldMask': MASCARA_DETALLE,
        },
        signal: AbortSignal.timeout(TIEMPO_LIMITE_MS),
      });
      if (!respuesta.ok) {
        throw new Error('Respuesta no disponible');
      }
      return extraerDomicilio(await respuesta.json());
    } catch {
      // No registrar errores externos: pueden contener la llave o la petición.
      this.logger.error('Google Places Details no pudo obtener el domicilio.');
      throw new ServiceUnavailableException(MENSAJE_SIN_DETALLE);
    }
  }

  private fallar(detalle: string): never {
    this.logger.error(`Google Places Autocomplete ${detalle}.`);
    throw new ServiceUnavailableException(MENSAJE_SIN_SUGERENCIAS);
  }
}

// Toma texto e identificador opaco y descarta lo demás (máximo 5).
export function extraerSugerencias(datos: unknown): SugerenciaDomicilio[] {
  const sugerencias = (datos as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(sugerencias)) {
    return [];
  }
  const resultado: SugerenciaDomicilio[] = [];
  for (const sugerencia of sugerencias) {
    const texto = (
      sugerencia as { placePrediction?: { text?: { text?: unknown } } } | null
    )?.placePrediction?.text?.text;
    const lugarId = (
      sugerencia as { placePrediction?: { placeId?: unknown } } | null
    )?.placePrediction?.placeId;
    if (
      typeof texto === 'string' &&
      texto.trim() &&
      typeof lugarId === 'string' &&
      lugarId.trim()
    ) {
      resultado.push({ texto: texto.trim(), lugarId: lugarId.trim() });
    }
    if (resultado.length === MAXIMO_SUGERENCIAS) {
      break;
    }
  }
  return resultado;
}

// Se busca por tipo, independientemente del orden de los componentes. Ante tipos
// repetidos se conserva el primer texto no vacío. HU-N104 amplía solo el detalle
// con coordenadas de Places (New); no se infieren datos (D8, T13).
export function extraerDomicilio(datos: unknown): DetalleDomicilioDto {
  const componentes = (datos as { addressComponents?: unknown } | null)
    ?.addressComponents;
  const porTipo = new Map<string, string>();
  if (Array.isArray(componentes)) {
    for (const componente of componentes) {
      const { longText, types } = (componente ?? {}) as {
        longText?: unknown;
        types?: unknown;
      };
      if (
        typeof longText !== 'string' ||
        !longText.trim() ||
        !Array.isArray(types)
      )
        continue;
      for (const tipo of types) {
        if (typeof tipo === 'string' && !porTipo.has(tipo))
          porTipo.set(tipo, longText.trim());
      }
    }
  }
  const location = (
    datos as { location?: { latitude?: unknown; longitude?: unknown } } | null
  )?.location;
  const lat = location?.latitude;
  const lng = location?.longitude;
  const ubicacion =
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng)
      ? { lat, lng }
      : null;
  const obtener = (tipo: string) => porTipo.get(tipo) ?? '';
  return {
    ubicacion,
    calle: obtener('route'),
    numeroExterior: obtener('street_number'),
    colonia: obtener('sublocality_level_1') || obtener('neighborhood'),
    codigoPostal: obtener('postal_code'),
    municipio: obtener('locality') || obtener('administrative_area_level_2'),
    estado: normalizarEstado(obtener('administrative_area_level_1')),
  };
}

function normalizarEstado(valor: string): string {
  const simplificar = (texto: string) =>
    texto
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const normalizado = simplificar(valor);
  const alias: Record<string, string> = {
    cdmx: 'Ciudad de México',
    mexico: 'Estado de México',
  };
  return (
    alias[normalizado] ??
    ESTADOS_MEXICO.find((estado) => simplificar(estado) === normalizado) ??
    ''
  );
}
