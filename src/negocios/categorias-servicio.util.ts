import type { CategoriaServicioDto } from './dto/categoria-servicio.dto.js';

/**
 * Categorías por servicio (HU-N28, HU-N31 a HU-N34, T18, Servia_BE#120).
 *
 * Lo que sigue lo propuso el equipo y el PO lo aprobó el 24/11/2026 como
 * catálogo de arranque (la lista vive en la base y se puede editar sin tocar
 * la app). Cada valor vive solo aquí: DTO, Swagger, mensajes y pruebas lo
 * toman de estas constantes.
 */

/** Largo máximo de la categoría personalizada (HU-N34), después de recortar. */
export const MAX_CATEGORIA_PERSONALIZADA = 40;

export const MENSAJE_CATEGORIA_PERSONALIZADA_LARGA = `La categoría personalizada no puede exceder ${MAX_CATEGORIA_PERSONALIZADA} caracteres.`;
export const MENSAJE_CATEGORIA_PERSONALIZADA_VACIA =
  'La categoría personalizada no puede estar vacía ni contener solo espacios.';
export const MENSAJE_CATEGORIA_SERVICIO_INVALIDA =
  'La categoría de servicio no existe o no está activa.';
export const MENSAJE_CATEGORIA_SERVICIO_AJENA =
  'La categoría de servicio no pertenece a la categoría de tu negocio.';
export const MENSAJE_CATEGORIAS_EXCLUYENTES =
  'Un servicio tiene categoría del catálogo o categoría personalizada, no las dos a la vez. Envía null en la que quieras quitar.';
export const MENSAJE_CATEGORIA_NEGOCIO_NO_EXISTE =
  'La categoría del negocio no existe o no está activa.';

/**
 * Catálogo inicial: de 3 a 5 categorías de servicio por cada categoría del
 * negocio (D7). Se siembra con el mismo mecanismo que `categorias`
 * (`sembrarCategoriasServicio`, también desde `scripts/sembrar-categorias.ts`).
 * `orden` es la posición dentro de su categoría del negocio.
 */
export const CATEGORIAS_SERVICIO_INICIALES: Array<
  CategoriaServicioDto & { activo: boolean }
> = [
  {
    id: 'corte-caballero',
    nombre: 'Corte de caballero',
    categoriaId: 'cabello-barba',
    orden: 1,
    activo: true,
  },
  {
    id: 'corte-dama',
    nombre: 'Corte y peinado de dama',
    categoriaId: 'cabello-barba',
    orden: 2,
    activo: true,
  },
  {
    id: 'barba-afeitado',
    nombre: 'Barba y afeitado',
    categoriaId: 'cabello-barba',
    orden: 3,
    activo: true,
  },
  {
    id: 'color-alaciado',
    nombre: 'Color y alaciado',
    categoriaId: 'cabello-barba',
    orden: 4,
    activo: true,
  },
  {
    id: 'tratamiento-capilar',
    nombre: 'Tratamientos capilares',
    categoriaId: 'cabello-barba',
    orden: 5,
    activo: true,
  },
  {
    id: 'masajes-relajacion',
    nombre: 'Masajes y relajación',
    categoriaId: 'estetica-facial-corporal',
    orden: 1,
    activo: true,
  },
  {
    id: 'limpieza-facial',
    nombre: 'Limpieza y cuidado facial',
    categoriaId: 'estetica-facial-corporal',
    orden: 2,
    activo: true,
  },
  {
    id: 'depilacion',
    nombre: 'Depilación',
    categoriaId: 'estetica-facial-corporal',
    orden: 3,
    activo: true,
  },
  {
    id: 'tratamiento-corporal',
    nombre: 'Tratamientos corporales',
    categoriaId: 'estetica-facial-corporal',
    orden: 4,
    activo: true,
  },
  {
    id: 'manicura-pedicura',
    nombre: 'Manicura y pedicura',
    categoriaId: 'unas-pestanas-cejas',
    orden: 1,
    activo: true,
  },
  {
    id: 'unas-acrilico-gel',
    nombre: 'Uñas acrílicas y gel',
    categoriaId: 'unas-pestanas-cejas',
    orden: 2,
    activo: true,
  },
  {
    id: 'cejas',
    nombre: 'Cejas y microblading',
    categoriaId: 'unas-pestanas-cejas',
    orden: 3,
    activo: true,
  },
  {
    id: 'pestanas',
    nombre: 'Pestañas',
    categoriaId: 'unas-pestanas-cejas',
    orden: 4,
    activo: true,
  },
  {
    id: 'clases-grupales',
    nombre: 'Clases grupales',
    categoriaId: 'fitness',
    orden: 1,
    activo: true,
  },
  {
    id: 'entrenamiento-personal',
    nombre: 'Entrenamiento personal',
    categoriaId: 'fitness',
    orden: 2,
    activo: true,
  },
  {
    id: 'yoga-pilates',
    nombre: 'Yoga y pilates',
    categoriaId: 'fitness',
    orden: 3,
    activo: true,
  },
  {
    id: 'baile-danza',
    nombre: 'Baile y danza',
    categoriaId: 'fitness',
    orden: 4,
    activo: true,
  },
  {
    id: 'maquillaje-eventos',
    nombre: 'Maquillaje para eventos',
    categoriaId: 'maquillaje-imagen',
    orden: 1,
    activo: true,
  },
  {
    id: 'peinados-eventos',
    nombre: 'Peinados para eventos',
    categoriaId: 'maquillaje-imagen',
    orden: 2,
    activo: true,
  },
  {
    id: 'asesoria-imagen',
    nombre: 'Asesoría de imagen',
    categoriaId: 'maquillaje-imagen',
    orden: 3,
    activo: true,
  },
  {
    id: 'clases-automaquillaje',
    nombre: 'Clases de automaquillaje',
    categoriaId: 'maquillaje-imagen',
    orden: 4,
    activo: true,
  },
];

/** `{ id, nombre }` de la categoría del catálogo, o `null` si el servicio no la tiene. */
export function armarCategoriaServicio(
  id: unknown,
  nombres: ReadonlyMap<string, string>,
): { id: string; nombre: string } | null {
  if (typeof id !== 'string') return null;
  const nombre = nombres.get(id);
  return nombre === undefined ? null : { id, nombre };
}

/** Un servicio anterior sin el campo (o con un valor raro) se lee como `null`. */
export function normalizarCategoriaPersonalizada(
  valor: unknown,
): string | null {
  return typeof valor === 'string' && valor.trim().length > 0
    ? valor.trim()
    : null;
}

/** Id guardado en el servicio, o `null` si no tiene categoría del catálogo. */
export function normalizarCategoriaServicioId(valor: unknown): string | null {
  return typeof valor === 'string' && valor.length > 0 ? valor : null;
}
