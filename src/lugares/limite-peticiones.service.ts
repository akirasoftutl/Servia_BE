import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';

// Reloj en milisegundos. Se inyecta para poder probar las ventanas sin esperar.
export const RELOJ_LUGARES = Symbol('RELOJ_LUGARES');
export type Reloj = () => number;

export const LIMITE_POR_MINUTO = 30;
export const VENTANA_MS = 60_000;
export const MENSAJE_LIMITE =
  'Hiciste demasiadas búsquedas de dirección. Espera un minuto y vuelve a intentarlo.';

interface Ventana {
  conteo: number;
  inicio: number;
}

// Cuenta las peticiones de autocompletado por negocio en ventanas fijas de un minuto
// (Servia_BE#61). Vive en memoria: se reinicia con la API y no se comparte entre
// instancias. Cada petición a Google puede cobrarse, así que este límite es la defensa.
@Injectable()
export class LimitePeticionesService {
  private readonly ventanas = new Map<string, Ventana>();
  private ultimaLimpieza: number;

  constructor(
    @Optional() @Inject(RELOJ_LUGARES) private readonly reloj: Reloj = Date.now,
  ) {
    this.ultimaLimpieza = this.reloj();
  }

  // Registra una petición del negocio; lanza 429 si ya usó las de esta ventana.
  registrar(uid: string): void {
    const ahora = this.reloj();
    this.limpiarVencidas(ahora);

    const ventana = this.ventanas.get(uid);
    if (!ventana || ahora - ventana.inicio >= VENTANA_MS) {
      this.ventanas.set(uid, { conteo: 1, inicio: ahora });
      return;
    }
    if (ventana.conteo >= LIMITE_POR_MINUTO) {
      throw new HttpException(MENSAJE_LIMITE, HttpStatus.TOO_MANY_REQUESTS);
    }
    ventana.conteo += 1;
  }

  // Número de negocios con una ventana guardada (para pruebas).
  get tamano(): number {
    return this.ventanas.size;
  }

  // Borra las ventanas vencidas como mucho una vez por minuto para que el mapa no crezca.
  private limpiarVencidas(ahora: number): void {
    if (ahora - this.ultimaLimpieza < VENTANA_MS) {
      return;
    }
    for (const [uid, ventana] of this.ventanas) {
      if (ahora - ventana.inicio >= VENTANA_MS) {
        this.ventanas.delete(uid);
      }
    }
    this.ultimaLimpieza = ahora;
  }
}
