/**
 * Doble de Firestore en memoria para pruebas de reservas.
 *
 * `runTransaction` ejecuta las transacciones una tras otra (aislamiento
 * serializable, como garantiza Firestore) y aplica las escrituras al final.
 * Lo que se lea FUERA de la transacción no queda protegido, igual que en
 * Firestore real; así las pruebas detectan una verificación hecha fuera.
 */

type Datos = Record<string, any>;
type Filtro = [campo: string, operador: string, valor: unknown];

const comparable = (valor: unknown): unknown =>
  valor instanceof Date ? valor.getTime() : valor;

// Cede el turno para que dos solicitudes simultáneas se intercalen.
const ceder = () => new Promise<void>((resolver) => setImmediate(resolver));

let contadorIds = 0;

export class FirestoreEnMemoria {
  readonly almacen = new Map<string, Datos>();
  private cola: Promise<unknown> = Promise.resolve();

  collection(nombre: string): Coleccion {
    return new Coleccion(this, nombre);
  }

  sembrar(ruta: string, datos: Datos): void {
    this.almacen.set(ruta, { ...datos });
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

  runTransaction<T>(operacion: (tx: Transaccion) => Promise<T>): Promise<T> {
    const ejecutar = async () => {
      const tx = new Transaccion(this);
      const resultado = await operacion(tx);
      tx.confirmar();
      return resultado;
    };
    const turno = this.cola.then(ejecutar, ejecutar);
    this.cola = turno.catch(() => undefined);
    return turno;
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

  constructor(private readonly db: FirestoreEnMemoria) {}

  get(objetivo: Documento | Consulta) {
    if (this.escrituras.length > 0) {
      throw new Error(
        'Firestore exige leer antes de escribir en la transacción.',
      );
    }
    return objetivo.get();
  }

  create(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      if (this.db.almacen.has(ref.path)) {
        throw new Error(`El documento ${ref.path} ya existe.`);
      }
      this.db.almacen.set(ref.path, { ...datos });
    });
    return this;
  }

  update(ref: Documento, datos: Datos): this {
    this.escrituras.push(() => {
      const actual = this.db.almacen.get(ref.path);
      if (!actual) {
        throw new Error(`El documento ${ref.path} no existe.`);
      }
      this.db.almacen.set(ref.path, { ...actual, ...datos });
    });
    return this;
  }

  confirmar(): void {
    for (const escritura of this.escrituras) escritura();
  }
}
