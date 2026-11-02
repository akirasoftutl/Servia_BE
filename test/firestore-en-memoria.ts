/**
 * Doble de Firestore en memoria para pruebas de reservas.
 *
 * Las transacciones corren a la vez (se intercalan en cada lectura) y aplican
 * sus escrituras al confirmar. Modela el conflicto por documento: si otra
 * transacción escribió un documento que esta leyó, esta se aborta y se
 * reintenta (hasta `INTENTOS_TRANSACCION`, como el SDK); al agotarlos falla con
 * código ABORTED (10). Las consultas NO quedan protegidas (no hay bloqueo de
 * rangos): es el peor caso, y obliga a que la exclusión venga de escribir un
 * documento común. Lo leído fuera de la transacción tampoco queda protegido.
 */

type Datos = Record<string, any>;
type Filtro = [campo: string, operador: string, valor: unknown];

const comparable = (valor: unknown): unknown =>
  valor instanceof Date ? valor.getTime() : valor;

// Cede el turno para que dos solicitudes simultáneas se intercalen.
const ceder = () => new Promise<void>((resolver) => setImmediate(resolver));

let contadorIds = 0;

export const INTENTOS_TRANSACCION = 5;

/** Error que devuelve Firestore al agotar los reintentos de una transacción. */
export class ErrorTransaccionAbortada extends Error {
  readonly code = 10; // ABORTED
  constructor() {
    super('10 ABORTED: Too much contention on these documents.');
  }
}

class ConflictoDeTransaccion extends Error {}

export class FirestoreEnMemoria {
  readonly almacen = new Map<string, Datos>();
  /** Versión de cada documento; sube en cada escritura confirmada. */
  readonly versiones = new Map<string, number>();
  /** Intentos de transacción iniciados (incluye reintentos). */
  intentos = 0;

  collection(nombre: string): Coleccion {
    return new Coleccion(this, nombre);
  }

  sembrar(ruta: string, datos: Datos): void {
    this.escribir(ruta, datos);
  }

  escribir(ruta: string, datos: Datos): void {
    this.almacen.set(ruta, { ...datos });
    this.versiones.set(ruta, (this.versiones.get(ruta) ?? 0) + 1);
  }

  version(ruta: string): number {
    return this.versiones.get(ruta) ?? 0;
  }

  documentos(coleccion: string): Array<{ ruta: string; datos: Datos }> {
    return [...this.almacen.entries()]
      .filter(
        ([ruta]) =>
          ruta.startsWith(`${coleccion}/`) &&
          !ruta.slice(coleccion.length + 1).includes('/'),
      )
      .map(([ruta, datos]) => ({ ruta, datos }));
  }

  async runTransaction<T>(
    operacion: (tx: Transaccion) => Promise<T>,
  ): Promise<T> {
    for (let intento = 0; intento < INTENTOS_TRANSACCION; intento++) {
      this.intentos++;
      const tx = new Transaccion(this);
      const resultado = await operacion(tx);
      try {
        tx.confirmar();
        return resultado;
      } catch (error) {
        if (!(error instanceof ConflictoDeTransaccion)) throw error;
        await ceder();
      }
    }
    throw new ErrorTransaccionAbortada();
  }
}

class Consulta {
  constructor(
    protected readonly db: FirestoreEnMemoria,
    readonly ruta: string,
    private readonly filtros: Filtro[] = [],
    private readonly limite?: number,
  ) {}

  where(campo: string, operador: string, valor: unknown): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      [...this.filtros, [campo, operador, valor]],
      this.limite,
    );
  }

  limit(limite: number): Consulta {
    return new Consulta(this.db, this.ruta, this.filtros, limite);
  }

  async get() {
    await ceder();
    const docs = this.db
      .documentos(this.ruta)
      .filter(({ datos }) =>
        this.filtros.every(([campo, operador, valor]) => {
          const actual = comparable(datos[campo]) as number | string;
          const esperado = comparable(valor) as number | string;
          if (operador === '>=') return actual >= esperado;
          if (operador === '<') return actual < esperado;
          if (operador === '==') return actual === esperado;
          throw new Error(`Operador no soportado: ${operador}`);
        }),
      )
      .slice(0, this.limite)
      .map(({ ruta, datos }) => ({
        id: ruta.split('/').at(-1)!,
        ref: new Documento(this.db, ruta),
        data: () => ({ ...datos }),
      }));
    return { docs, empty: docs.length === 0, size: docs.length };
  }
}

class Coleccion extends Consulta {
  doc(id?: string): Documento {
    return new Documento(
      this.db,
      `${this.ruta}/${id ?? `auto${++contadorIds}`}`,
    );
  }
}

class Documento {
  constructor(
    private readonly db: FirestoreEnMemoria,
    readonly path: string,
  ) {}

  get id(): string {
    return this.path.split('/').at(-1)!;
  }

  collection(nombre: string): Coleccion {
    return new Coleccion(this.db, `${this.path}/${nombre}`);
  }

  async get() {
    await ceder();
    const datos = this.db.almacen.get(this.path);
    return {
      id: this.id,
      exists: datos !== undefined,
      data: () => (datos ? { ...datos } : undefined),
    };
  }
}

export class Transaccion {
  private readonly escrituras: Array<() => void> = [];
  private readonly leidos = new Map<string, number>();

  constructor(private readonly db: FirestoreEnMemoria) {}

  get(objetivo: Documento | Consulta) {
    if (this.escrituras.length > 0) {
      throw new Error(
        'Firestore exige leer antes de escribir en la transacción.',
      );
    }
    if (objetivo instanceof Documento) {
      this.leidos.set(objetivo.path, this.db.version(objetivo.path));
    }
    return objetivo.get();
  }

  create(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      if (this.db.almacen.has(ref.path)) {
        throw new Error(`El documento ${ref.path} ya existe.`);
      }
      this.db.escribir(ref.path, datos);
    });
    return this;
  }

  update(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      const actual = this.db.almacen.get(ref.path);
      if (!actual) {
        throw new Error(`El documento ${ref.path} no existe.`);
      }
      this.db.escribir(ref.path, { ...actual, ...datos });
    });
    return this;
  }

  /** Confirma de forma atómica o lanza conflicto si otro escribió lo leído. */
  confirmar(): void {
    for (const [ruta, version] of this.leidos) {
      if (this.db.version(ruta) !== version) {
        throw new ConflictoDeTransaccion(ruta);
      }
    }
    for (const escritura of this.escrituras) escritura();
  }
}
