import { FieldValue } from 'firebase-admin/firestore';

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

/** Aplica un update: los campos con FieldValue.delete() se quitan del documento. */
function aplicarCambios(actual: Datos, cambios: Datos): Datos {
  const resultado = { ...actual };
  for (const [campo, valor] of Object.entries(cambios)) {
    if (valor instanceof FieldValue && valor.isEqual(FieldValue.delete())) {
      delete resultado[campo];
    } else {
      resultado[campo] = valor;
    }
  }
  return resultado;
}
type Filtro = [campo: string, operador: string, valor: unknown];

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
  /** Rutas leídas con doc(...).get(), para comprobar cuántas lecturas se hacen. */
  readonly lecturas: string[] = [];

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

  /** Como `Firestore.getAll`: devuelve los documentos en el orden de las referencias. */
  async getAll(...refs: Documento[]) {
    return Promise.all(refs.map((ref) => ref.get()));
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
          this.escribir(ref.path, aplicarCambios(actual, datos));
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
    private readonly grupo?: string,
    private readonly ordenes: Orden[] = [],
    private readonly posterior?: unknown[],
    private readonly inicio?: unknown[],
    private readonly hasta?: unknown[],
  ) {}

  where(campo: string, operador: string, valor: unknown): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      [...this.filtros, [campo, operador, valor]],
      this.limite,
      this.grupo,
      this.ordenes,
      this.posterior,
      this.inicio,
      this.hasta,
    );
  }

  orderBy(campo: string | object, direccion: Direccion = 'asc'): Consulta {
    const nombre = typeof campo === 'string' ? campo : '__name__';
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.grupo,
      [...this.ordenes, [nombre, direccion]],
      this.posterior,
      this.inicio,
      this.hasta,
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
      this.inicio,
      this.hasta,
    );
  }

  startAt(...valores: unknown[]): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.grupo,
      this.ordenes,
      this.posterior,
      valores,
      this.hasta,
    );
  }

  endAt(...valores: unknown[]): Consulta {
    return new Consulta(
      this.db,
      this.ruta,
      this.filtros,
      this.limite,
      this.grupo,
      this.ordenes,
      this.posterior,
      this.inicio,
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
      this.posterior,
      this.inicio,
      this.hasta,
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
    const coincidentes = this.seleccionar();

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

    for (const [borde, esInicio] of [
      [this.inicio, true],
      [this.hasta, false],
    ] as const) {
      if (!borde?.length) continue;
      const referencia = esInstantanea(borde[0])
        ? this.claveDe(borde[0].data() ?? {}, borde[0].id, campos)
        : borde.map(comparable);
      resultado = resultado.filter(({ datos, ruta }) => {
        const clave = this.claveDe(datos, ruta.split('/').at(-1)!, campos);
        const comparacion = compararClaves(
          clave.slice(0, referencia.length),
          referencia,
          direcciones,
        );
        return esInicio ? comparacion >= 0 : comparacion <= 0;
      });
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

  private seleccionar(): Array<{ ruta: string; datos: Datos }> {
    const base = this.grupo
      ? this.db.documentosDeGrupo(this.grupo)
      : this.db.documentos(this.ruta);

    return base.filter(({ datos }) =>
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
    this.db.escribir(this.path, aplicarCambios(actual, datos));
  }

  /** Idempotente, como en Firestore: borrar lo que no existe no falla. */
  async delete(): Promise<void> {
    await ceder();
    if (this.db.almacen.delete(this.path)) {
      this.db.versiones.set(this.path, this.db.version(this.path) + 1);
    }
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

  /** Como `Transaction.set` sin `merge`: reemplaza el documento. */
  set(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      this.db.escribir(ref.path, aplicarCambios({}, datos));
    });
    return this;
  }

  update(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      const actual = this.db.almacen.get(ref.path);
      if (!actual) {
        throw new Error(`El documento ${ref.path} no existe.`);
      }
      this.db.escribir(ref.path, aplicarCambios(actual, datos));
    });
    return this;
  }

  delete(ref: Documento): this {
    this.escrituras.push(() => {
      this.db.almacen.delete(ref.path);
      this.db.versiones.set(ref.path, this.db.version(ref.path) + 1);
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
