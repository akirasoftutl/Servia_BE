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
type Orden = [campo: string | { toString(): string }, direccion: 'asc' | 'desc'];

const comparable = (valor: unknown): number | string => {
  if (valor instanceof Date) {
    return valor.getTime();
  }
  if (
    typeof valor === 'object' &&
    valor !== null &&
    'toDate' in valor &&
    typeof (valor as { toDate?: unknown }).toDate === 'function'
  ) {
    return (valor as { toDate: () => Date }).toDate().getTime();
  }
  if (typeof valor === 'number' || typeof valor === 'string') {
    return valor;
  }
  if (typeof valor === 'boolean') {
    return valor ? 1 : 0;
  }
  if (valor === null || valor === undefined) {
    return '';
  }
  return JSON.stringify(valor) ?? '';
};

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

  /**
   * Consulta las colecciones con el nombre indicado en cualquier nivel, como
   * `collectionGroup` de Firestore (por ejemplo, todos los `tokens`).
   */
  collectionGroup(nombre: string): Consulta {
    return new Consulta(this, '', [], undefined, nombre);
  }

  batch() {
    const operaciones: Array<() => void> = [];
    const lote = {
      update: (ref: Documento, datos: Datos) => {
        operaciones.push(() => {
          const actual = this.almacen.get(ref.path);
          if (!actual) {
            throw new Error(`El documento ${ref.path} no existe.`);
          }
          this.escribir(ref.path, { ...actual, ...datos });
        });
        return lote;
      },
      set: (ref: Documento, datos: Datos) => {
        operaciones.push(() => {
          this.escribir(ref.path, datos);
        });
        return lote;
      },
      commit: async () => {
        await ceder();
        for (const operacion of operaciones) {
          operacion();
        }
      },
    };
    return lote;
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

  documentosDeGrupo(grupo: string): Array<{ ruta: string; datos: Datos }> {
    return [...this.almacen.entries()]
      .filter(([ruta]) => {
        const partes = ruta.split('/');
        return partes.length >= 2 && partes[partes.length - 2] === grupo;
      })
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
    private readonly grupo?: string,
    private readonly ordenes: Orden[] = [],
    private readonly despuesDe?: unknown[],
  ) {}

  where(campo: string, operador: string, valor: unknown): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      [...this.filtros, [campo, operador, valor]],
      this.limite,
      this.grupo,
      this.ordenes,
      this.despuesDe,
    );
  }

  orderBy(
    campo: string | { toString(): string },
    direccion: 'asc' | 'desc' = 'asc',
  ): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.grupo,
      [...this.ordenes, [campo, direccion]],
      this.despuesDe,
    );
  }

  startAfter(...valores: unknown[]): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.grupo,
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
      this.grupo,
      this.ordenes,
      this.despuesDe,
    );
  }

  count() {
    return {
      get: async () => {
        await ceder();
        return { data: () => ({ count: this.seleccionar().length }) };
      },
    };
  }

  async get() {
    await ceder();
    let filas = this.seleccionar();
    if (this.despuesDe) {
      filas = this.aplicarDespuesDe(filas, this.despuesDe);
    }

    const docs = filas
      .slice(0, this.limite)
      .map(({ ruta, datos }) => ({
        id: ruta.split('/').at(-1)!,
        ref: new Documento(this.db, ruta),
        data: () => ({ ...datos }),
      }));
    return { docs, empty: docs.length === 0, size: docs.length };
  }

  private seleccionar(): Array<{ ruta: string; datos: Datos }> {
    const base = this.grupo
      ? this.db.documentosDeGrupo(this.grupo)
      : this.db.documentos(this.ruta);

    const filtrados = base.filter(({ datos }) =>
      this.filtros.every(([campo, operador, valor]) => {
        const actual = datos[campo];
        if (operador === '==') {
          return actual === valor;
        }
        if (operador === 'in') {
          return Array.isArray(valor) && valor.includes(actual);
        }
        const a = comparable(actual);
        const b = comparable(valor);
        if (operador === '>=') return a >= b;
        if (operador === '<') return a < b;
        throw new Error(`Operador no soportado: ${operador}`);
      }),
    );

    if (this.ordenes.length === 0) {
      return filtrados;
    }
    return [...filtrados].sort((a, b) => this.compararFilas(a, b));
  }

  private compararFilas(
    a: { ruta: string; datos: Datos },
    b: { ruta: string; datos: Datos },
  ): number {
    for (const [campo, direccion] of this.ordenes) {
      const nombre = typeof campo === 'string' ? campo : '__name__';
      const va = nombre === '__name__' ? a.ruta : comparable(a.datos[nombre]);
      const vb = nombre === '__name__' ? b.ruta : comparable(b.datos[nombre]);
      if (va === vb) {
        continue;
      }
      const orden = va < vb ? -1 : 1;
      return direccion === 'desc' ? -orden : orden;
    }
    return 0;
  }

  private aplicarDespuesDe(
    filas: Array<{ ruta: string; datos: Datos }>,
    valores: unknown[],
  ): Array<{ ruta: string; datos: Datos }> {
    const primero = valores[0];
    if (primero && typeof primero === 'object' && 'data' in primero) {
      const snapshot = primero as {
        id?: string;
        path?: string;
        ref?: { path?: string };
      };
      const ruta = snapshot.ref?.path ?? snapshot.path;
      const indice = filas.findIndex((fila) =>
        ruta
          ? fila.ruta === ruta
          : fila.ruta.split('/').at(-1) === snapshot.id,
      );
      return indice >= 0 ? filas.slice(indice + 1) : filas;
    }

    return filas.filter((fila) => {
      for (let indice = 0; indice < this.ordenes.length; indice++) {
        const [campo, direccion] = this.ordenes[indice];
        const nombre = typeof campo === 'string' ? campo : '__name__';
        const va = nombre === '__name__' ? fila.ruta : comparable(fila.datos[nombre]);
        const vb = comparable(valores[indice]);
        if (va === vb) {
          continue;
        }
        const orden = va < vb ? -1 : 1;
        return (direccion === 'desc' ? -orden : orden) > 0;
      }
      return false;
    });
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
      ref: this,
      exists: datos !== undefined,
      data: () => (datos ? { ...datos } : undefined),
    };
  }

  async set(datos: Datos): Promise<void> {
    await ceder();
    this.db.escribir(this.path, datos);
  }

  async update(datos: Datos): Promise<void> {
    await ceder();
    const actual = this.db.almacen.get(this.path);
    if (!actual) {
      throw new Error(`El documento ${this.path} no existe.`);
    }
    this.db.escribir(this.path, { ...actual, ...datos });
  }

  async create(datos: Datos): Promise<void> {
    await ceder();
    if (this.db.almacen.has(this.path)) {
      throw new Error(`El documento ${this.path} ya existe.`);
    }
    this.db.escribir(this.path, datos);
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
