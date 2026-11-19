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
  /** Rutas leídas con doc(...).get(), para comprobar cuántas lecturas se hacen. */
  readonly lecturas: string[] = [];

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

type Orden = [campo: string, direccion: 'asc' | 'desc'];
type Direccion = Orden[1];

function comparar(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

function compararClaves(
  a: unknown[],
  b: unknown[],
  direcciones: Direccion[],
): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const diferencia = comparar(a[i], b[i]);
    if (diferencia !== 0) {
      return direcciones[i] === 'desc' ? -diferencia : diferencia;
    }
  }
  return a.length - b.length;
}

function esInstantanea(
  valor: unknown,
): valor is { id: string; data: () => Datos | undefined } {
  return (
    typeof valor === 'object' &&
    valor !== null &&
    typeof (valor as { data?: unknown }).data === 'function' &&
    typeof (valor as { id?: unknown }).id === 'string'
  );
}

class Consulta {
  constructor(
    protected readonly db: FirestoreEnMemoria,
    readonly ruta: string,
    private readonly filtros: Filtro[] = [],
    private readonly limite?: number,
    private readonly ordenes: Orden[] = [],
    private readonly posterior?: unknown[],
  ) {}

  where(campo: string, operador: string, valor: unknown): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      [...this.filtros, [campo, operador, valor]],
      this.limite,
      this.ordenes,
      this.posterior,
    );
  }

  orderBy(campo: string | object, direccion: Direccion = 'asc'): Consulta {
    const nombre = typeof campo === 'string' ? campo : '__name__';
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      [...this.ordenes, [nombre, direccion]],
      this.posterior,
    );
  }

  startAfter(...valores: unknown[]): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.ordenes,
      valores,
    );
  }

  limit(limite: number): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      limite,
      this.ordenes,
      this.posterior,
    );
  }

  /** Firestore ordena por los campos de orderBy y usa el id como desempate. */
  private camposDeOrden(): { campos: string[]; direcciones: Direccion[] } {
    const campos = this.ordenes.map(([campo]) => campo);
    const direcciones = this.ordenes.map(([, direccion]) => direccion);
    if (!campos.includes('__name__')) {
      campos.push('__name__');
      direcciones.push('asc');
    }
    return { campos, direcciones };
  }

  private claveDe(datos: Datos, id: string, campos: string[]): unknown[] {
    return campos.map((campo) =>
      campo === '__name__' ? id : comparable(datos[campo]),
    );
  }

  async get() {
    await ceder();
    const { campos, direcciones } = this.camposDeOrden();
    const coincidentes = this.db.documentos(this.ruta).filter(({ datos }) =>
      this.filtros.every(([campo, operador, valor]) => {
        const actual = comparable(datos[campo]);
        if (operador === 'in') {
          return (valor as unknown[]).some(
            (opcion) => comparable(opcion) === actual,
          );
        }
        const esperado = comparable(valor);
        if (operador === '>') return comparar(actual, esperado) > 0;
        if (operador === '>=') return comparar(actual, esperado) >= 0;
        if (operador === '<') return comparar(actual, esperado) < 0;
        if (operador === '<=') return comparar(actual, esperado) <= 0;
        if (operador === '==') return actual === esperado;
        throw new Error(`Operador no soportado: ${operador}`);
      }),
    );

    const ordenados = [...coincidentes].sort((a, b) =>
      compararClaves(
        this.claveDe(a.datos, a.ruta.split('/').at(-1)!, campos),
        this.claveDe(b.datos, b.ruta.split('/').at(-1)!, campos),
        direcciones,
      ),
    );

    let resultado = ordenados;
    if (this.posterior && this.posterior.length > 0) {
      const referencia = esInstantanea(this.posterior[0])
        ? this.claveDe(
            this.posterior[0].data() ?? {},
            this.posterior[0].id,
            campos,
          )
        : this.posterior.map(comparable);
      resultado = ordenados.filter(
        ({ datos, ruta }) =>
          compararClaves(
            this.claveDe(datos, ruta.split('/').at(-1)!, campos),
            referencia,
            direcciones,
          ) > 0,
      );
    }

    const pagina =
      this.limite === undefined ? resultado : resultado.slice(0, this.limite);
    const docs = pagina.map(({ ruta, datos }) => ({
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
    this.db.lecturas.push(this.path);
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
