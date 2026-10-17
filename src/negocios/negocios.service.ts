import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import type { ActualizarServicioDto } from './dto/actualizar-servicio.dto.js';
import type { CambiarEstadoServicioDto } from './dto/cambiar-estado-servicio.dto.js';
import type { CategoriaDto } from './dto/categoria.dto.js';
import type { RespuestaEstadoServicioDto } from './dto/respuesta-estado-servicio.dto.js';
import type { RespuestaPerfilDto } from './dto/respuesta-perfil.dto.js';
import type { RespuestaServicioDto } from './dto/respuesta-servicio.dto.js';

export const CAMPOS_PERFIL_COMPLETO = [
  'nombre',
  'descripcion',
  'categoriaId',
  'telefono',
  'correoContacto',
  'direccion',
] as const;

export const CATEGORIAS_INICIALES: CategoriaDto[] = [
  {
    id: 'cabello-barba',
    nombre: 'Cuidado del Cabello y Barba',
    orden: 1,
    activo: true,
  },
  {
    id: 'estetica-facial-corporal',
    nombre: 'Estética Facial y Corporal',
    orden: 2,
    activo: true,
  },
  {
    id: 'unas-pestanas-cejas',
    nombre: 'Uñas, Pestañas y Cejas',
    orden: 3,
    activo: true,
  },
  {
    id: 'fitness',
    nombre: 'Fitness y Acondicionamiento Físico',
    orden: 4,
    activo: true,
  },
  {
    id: 'maquillaje-imagen',
    nombre: 'Maquillaje e Imagen Personal',
    orden: 5,
    activo: true,
  },
];

export function normalizarPalabrasClave(texto?: string): string[] {
  if (!texto) return [];
  const limpio = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  const palabras = limpio
    .split(/\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return Array.from(new Set(palabras));
}

export function evaluarPerfilCompleto(datos: Record<string, any>): {
  perfilCompleto: boolean;
  camposFaltantes: string[];
} {
  const camposFaltantes: string[] = [];
  for (const campo of CAMPOS_PERFIL_COMPLETO) {
    const valor = datos[campo];
    if (
      valor === undefined ||
      valor === null ||
      (typeof valor === 'string' && valor.trim() === '')
    ) {
      camposFaltantes.push(campo);
    }
  }
  return {
    perfilCompleto: camposFaltantes.length === 0,
    camposFaltantes,
  };
}

/**
 * Función común para sincronizar los metadatos de búsqueda y visibilidad del negocio:
 * serviciosActivos, visible y palabrasClave.
 * Usada al crear un servicio (MVP-07), al editar/desactivar/eliminar servicios (MVP-09)
 * y al editar el perfil del negocio (MVP-06).
 */
export function recalcularMetadatosNegocio(params: {
  nombreNegocio: string;
  perfilCompleto: boolean;
  activo?: boolean;
  nombresServiciosActivos: string[];
}): {
  serviciosActivos: number;
  visible: boolean;
  palabrasClave: string[];
} {
  const activo = params.activo ?? true;
  const serviciosActivos = params.nombresServiciosActivos.length;
  const visible = Boolean(
    activo && params.perfilCompleto && serviciosActivos > 0,
  );
  const textoCombinado = [
    params.nombreNegocio,
    ...params.nombresServiciosActivos,
  ].join(' ');
  const palabrasClave = normalizarPalabrasClave(textoCombinado);

  return {
    serviciosActivos,
    visible,
    palabrasClave,
  };
}

@Injectable()
export class NegociosService {
  private readonly logger = new Logger(NegociosService.name);

  constructor(private readonly firebase: FirebaseService) {}

  /**
   * Valida que el usuario autenticado sea de tipo 'negocio' (RN-06, RN-07).
   */
  private validarEsCuentaNegocio(usuario?: UsuarioAutenticado): string {
    if (!usuario?.uid || usuario.tipo !== 'negocio') {
      throw new ForbiddenException(
        'Acceso denegado: solo las cuentas de tipo negocio pueden consultar o modificar este perfil.',
      );
    }
    return usuario.uid;
  }

  async obtenerPerfilMio(
    usuario?: UsuarioAutenticado,
  ): Promise<RespuestaPerfilDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const docRef = db.collection('negocios').doc(uid);
    const snapshot = await docRef.get();

    let datosNegocio: Record<string, any>;

    if (!snapshot.exists) {
      // Si el documento en negocios aún no se ha creado, buscamos si hay datos en usuarios/{uid}
      const usuarioSnapshot = await db.collection('usuarios').doc(uid).get();
      const datosUsuario = usuarioSnapshot.data() ?? {};

      datosNegocio = {
        uidDueno: uid,
        nombre: datosUsuario.nombre ?? '',
        telefono: datosUsuario.telefono ?? '',
        zonaHoraria: 'America/Mexico_City',
        activo: true,
        aceptaReservas: true,
        tieneHorario: false,
        serviciosActivos: 0,
        palabrasClave: normalizarPalabrasClave(datosUsuario.nombre ?? ''),
      };
    } else {
      datosNegocio = snapshot.data() ?? {};
    }

    const { perfilCompleto, camposFaltantes } =
      evaluarPerfilCompleto(datosNegocio);

    return this.formatearRespuestaPerfil(
      uid,
      datosNegocio,
      perfilCompleto,
      camposFaltantes,
    );
  }

  /**
   * Actualiza el perfil del negocio de la cuenta autenticada (PUT /negocios/mio).
   */
  async actualizarPerfilMio(
    usuario: UsuarioAutenticado | undefined,
    dto: ActualizarPerfilDto,
  ): Promise<RespuestaPerfilDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    // 1. Validar categoría si fue enviada (Criterio: responder 400 si la categoría no existe)
    if (dto.categoriaId !== undefined) {
      const catDoc = await db
        .collection('categorias')
        .doc(dto.categoriaId)
        .get();
      if (!catDoc.exists || !catDoc.data()?.activo) {
        throw new BadRequestException(
          `La categoría '${dto.categoriaId}' no existe en el catálogo o no está activa.`,
        );
      }
    }

    // 2. Obtener estado actual o base del negocio
    const docRef = db.collection('negocios').doc(uid);
    const snapshot = await docRef.get();
    const datosActuales = snapshot.exists ? (snapshot.data() ?? {}) : {};

    const nuevoNombre =
      dto.nombre !== undefined
        ? dto.nombre.trim()
        : (datosActuales.nombre ?? '');

    // Palabras clave derivadas del nuevo nombre
    const nuevasPalabrasClave = normalizarPalabrasClave(nuevoNombre);

    const datosCombinados: Record<string, any> = {
      uidDueno: uid,
      nombre: nuevoNombre,
      descripcion:
        dto.descripcion !== undefined
          ? dto.descripcion.trim()
          : (datosActuales.descripcion ?? ''),
      categoriaId:
        dto.categoriaId !== undefined
          ? dto.categoriaId
          : (datosActuales.categoriaId ?? ''),
      telefono:
        dto.telefono !== undefined
          ? dto.telefono.trim()
          : (datosActuales.telefono ?? ''),
      correoContacto:
        dto.correoContacto !== undefined
          ? dto.correoContacto.trim().toLowerCase()
          : (datosActuales.correoContacto ?? ''),
      direccion:
        dto.direccion !== undefined
          ? dto.direccion.trim()
          : (datosActuales.direccion ?? ''),
      zonaHoraria: datosActuales.zonaHoraria ?? 'America/Mexico_City',
      activo: datosActuales.activo ?? true,
      aceptaReservas: datosActuales.aceptaReservas ?? true,
      tieneHorario: datosActuales.tieneHorario ?? false,
      serviciosActivos: datosActuales.serviciosActivos ?? 0,
      palabrasClave: nuevasPalabrasClave,
    };

    // 3. Evaluar perfil completo (RN-10)
    const { perfilCompleto, camposFaltantes } =
      evaluarPerfilCompleto(datosCombinados);
    datosCombinados.perfilCompleto = perfilCompleto;

    // 4. Calcular visible: activo && perfilCompleto && serviciosActivos > 0 (RN-11)
    datosCombinados.visible = Boolean(
      datosCombinados.activo &&
      perfilCompleto &&
      datosCombinados.serviciosActivos > 0,
    );

    // 5. Persistir en Firestore
    const payloadParaGuardar: Record<string, any> = {
      ...datosCombinados,
      actualizadoEn: FieldValue.serverTimestamp(),
    };

    if (!snapshot.exists) {
      payloadParaGuardar.creadoEn = FieldValue.serverTimestamp();
      await docRef.set(payloadParaGuardar);
    } else {
      await docRef.update(payloadParaGuardar);
    }

    return this.formatearRespuestaPerfil(
      uid,
      datosCombinados,
      perfilCompleto,
      camposFaltantes,
      snapshot.data()?.creadoEn,
    );
  }

  /**
   * Consulta un servicio individual del negocio propio (GET /negocios/mio/servicios/:id).
   * Devuelve los datos para el formulario de edición (RN-06, RN-07, RN-15).
   * Si el servicio no existe o pertenece a otro negocio, responde 404.
   */
  async obtenerServicioMio(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
  ): Promise<RespuestaServicioDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const snapshot = await db
      .collection('negocios')
      .doc(uid)
      .collection('servicios')
      .doc(servicioId)
      .get();

    if (!snapshot.exists) {
      throw new NotFoundException(
        `El servicio con ID '${servicioId}' no existe en este negocio.`,
      );
    }

    const data = snapshot.data() ?? {};
    return {
      id: snapshot.id,
      nombre: data.nombre ?? '',
      descripcion: data.descripcion ?? '',
      precio: Number(data.precio ?? 0),
      duracionMin: Number(data.duracionMin ?? 0),
      activo: Boolean(data.activo ?? true),
      tuvoReservas: Boolean(data.tuvoReservas ?? false),
      creadoEn: this.formatearFechaIso(data.creadoEn),
      actualizadoEn: this.formatearFechaIso(data.actualizadoEn),
    };
  }

  /**
   * Edita los datos de un servicio (PUT /negocios/mio/servicios/:id).
   * Valida nombre, descripción (RN-18), precio (RN-19) y duracionMin (RN-20).
   * Si el servicio está activo y cambia el nombre, recalcula palabrasClave del negocio.
   * Las reservas existentes no se modifican (RN-22).
   */
  async actualizarServicioMio(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
    dto: ActualizarServicioDto,
  ): Promise<RespuestaServicioDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioRef = db.collection('negocios').doc(uid);
    const servicioRef = negocioRef.collection('servicios').doc(servicioId);
    const ahora = new Date();

    return db.runTransaction(async (transaction) => {
      const [negocioSnap, servicioSnap] = await Promise.all([
        transaction.get(negocioRef),
        transaction.get(servicioRef),
      ]);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};
      const negocioData = negocioSnap.data() ?? {};

      const nuevoNombre = dto.nombre.trim();
      const nuevaDescripcion = dto.descripcion.trim();
      const nuevoPrecio = Number(dto.precio);
      const nuevaDuracion = Number(dto.duracionMin);
      const estaActivo = Boolean(servicioData.activo ?? true);

      // Si el servicio está activo y su nombre cambió, recalculamos palabrasClave del negocio
      if (estaActivo) {
        const serviciosSnapshot = await transaction.get(
          negocioRef.collection('servicios').where('activo', '==', true),
        );

        const nombresServiciosActivos = serviciosSnapshot.docs
          .map((doc) =>
            doc.id === servicioId
              ? nuevoNombre
              : (doc.data().nombre as string | undefined),
          )
          .filter((n): n is string => Boolean(n && n.trim().length > 0));

        const metadatos = recalcularMetadatosNegocio({
          nombreNegocio: negocioData.nombre ?? '',
          perfilCompleto: negocioData.perfilCompleto ?? false,
          activo: negocioData.activo ?? true,
          nombresServiciosActivos,
        });

        transaction.update(negocioRef, {
          palabrasClave: metadatos.palabrasClave,
          actualizadoEn: FieldValue.serverTimestamp(),
        });
      }

      transaction.update(servicioRef, {
        nombre: nuevoNombre,
        descripcion: nuevaDescripcion,
        precio: nuevoPrecio,
        duracionMin: nuevaDuracion,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      return {
        id: servicioId,
        nombre: nuevoNombre,
        descripcion: nuevaDescripcion,
        precio: nuevoPrecio,
        duracionMin: nuevaDuracion,
        activo: estaActivo,
        tuvoReservas: Boolean(servicioData.tuvoReservas ?? false),
        creadoEn: this.formatearFechaIso(servicioData.creadoEn),
        actualizadoEn: ahora.toISOString(),
      };
    });
  }

  /**
   * Activa o desactiva un servicio (PATCH /negocios/mio/servicios/:id/estado).
   * En la misma transacción actualiza serviciosActivos, visible y palabrasClave (RN-11, RN-16, RN-21, RN-24).
   * Si no quedan servicios activos, serviciosActivos es 0 y visible es false.
   */
  async cambiarEstadoServicio(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
    dto: CambiarEstadoServicioDto,
  ): Promise<RespuestaEstadoServicioDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioRef = db.collection('negocios').doc(uid);
    const servicioRef = negocioRef.collection('servicios').doc(servicioId);
    const ahora = new Date();

    return db.runTransaction(async (transaction) => {
      const [negocioSnap, servicioSnap] = await Promise.all([
        transaction.get(negocioRef),
        transaction.get(servicioRef),
      ]);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};
      const negocioData = negocioSnap.data() ?? {};
      const nuevoActivo = Boolean(dto.activo);

      // Obtenemos todos los servicios del negocio para calcular el nuevo conjunto de activos
      const todosServiciosSnap = await transaction.get(
        negocioRef.collection('servicios'),
      );

      const nombresServiciosActivos: string[] = [];
      for (const doc of todosServiciosSnap.docs) {
        const esElModificado = doc.id === servicioId;
        const estadoFinal = esElModificado
          ? nuevoActivo
          : Boolean(doc.data().activo ?? true);

        if (estadoFinal) {
          const nombre = esElModificado
            ? servicioData.nombre
            : doc.data().nombre;
          if (
            nombre &&
            typeof nombre === 'string' &&
            nombre.trim().length > 0
          ) {
            nombresServiciosActivos.push(nombre.trim());
          }
        }
      }

      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: negocioData.nombre ?? '',
        perfilCompleto: negocioData.perfilCompleto ?? false,
        activo: negocioData.activo ?? true,
        nombresServiciosActivos,
      });

      transaction.update(servicioRef, {
        activo: nuevoActivo,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      transaction.update(negocioRef, {
        serviciosActivos: metadatos.serviciosActivos,
        visible: metadatos.visible,
        palabrasClave: metadatos.palabrasClave,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      return {
        id: servicioId,
        nombre: servicioData.nombre ?? '',
        descripcion: servicioData.descripcion ?? '',
        precio: Number(servicioData.precio ?? 0),
        duracionMin: Number(servicioData.duracionMin ?? 0),
        activo: nuevoActivo,
        tuvoReservas: Boolean(servicioData.tuvoReservas ?? false),
        serviciosActivos: metadatos.serviciosActivos,
        visible: metadatos.visible,
        creadoEn: this.formatearFechaIso(servicioData.creadoEn),
        actualizadoEn: ahora.toISOString(),
      };
    });
  }

  /**
   * Elimina un servicio si nunca tuvo reservas (DELETE /negocios/mio/servicios/:id).
   * Si tuvoReservas es true, responde 409 y no borra nada (RN-23, D6).
   * En la misma transacción actualiza serviciosActivos, visible y palabrasClave (RN-11).
   */
  async eliminarServicio(
    usuario: UsuarioAutenticado | undefined,
    servicioId: string,
  ): Promise<{ serviciosActivos: number; visible: boolean }> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioRef = db.collection('negocios').doc(uid);
    const servicioRef = negocioRef.collection('servicios').doc(servicioId);

    return db.runTransaction(async (transaction) => {
      const [negocioSnap, servicioSnap] = await Promise.all([
        transaction.get(negocioRef),
        transaction.get(servicioRef),
      ]);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};
      const negocioData = negocioSnap.data() ?? {};

      // Si ya tuvo reservas, no se puede eliminar (RN-23, D6)
      if (servicioData.tuvoReservas === true) {
        throw new ConflictException(
          'Este servicio ya tuvo reservas. Desactívalo en lugar de eliminarlo.',
        );
      }

      // Obtener todos los servicios excepto el que se eliminará
      const todosServiciosSnap = await transaction.get(
        negocioRef.collection('servicios'),
      );

      const nombresServiciosActivos: string[] = [];
      for (const doc of todosServiciosSnap.docs) {
        if (doc.id === servicioId) continue;
        const esActivo = Boolean(doc.data().activo ?? true);
        if (esActivo) {
          const nombre = doc.data().nombre;
          if (
            nombre &&
            typeof nombre === 'string' &&
            nombre.trim().length > 0
          ) {
            nombresServiciosActivos.push(nombre.trim());
          }
        }
      }

      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: negocioData.nombre ?? '',
        perfilCompleto: negocioData.perfilCompleto ?? false,
        activo: negocioData.activo ?? true,
        nombresServiciosActivos,
      });

      transaction.delete(servicioRef);

      transaction.update(negocioRef, {
        serviciosActivos: metadatos.serviciosActivos,
        visible: metadatos.visible,
        palabrasClave: metadatos.palabrasClave,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      return {
        serviciosActivos: metadatos.serviciosActivos,
        visible: metadatos.visible,
      };
    });
  }

  /**
   * Retorna el catálogo ordenado de categorías activas (GET /categorias).
   */
  async listarCategorias(): Promise<CategoriaDto[]> {
    const db = this.firebase.firestore();

    const snapshot = await db
      .collection('categorias')
      .where('activo', '==', true)
      .get();

    if (snapshot.empty) {
      // Si la base de datos aún no tiene las categorías sembradas, las sembramos automáticamente
      await this.sembrarCategorias();
      return CATEGORIAS_INICIALES;
    }

    const categorias: CategoriaDto[] = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        nombre: data.nombre ?? '',
        orden: Number(data.orden ?? 0),
        activo: Boolean(data.activo),
      };
    });

    categorias.sort((a, b) => a.orden - b.orden);
    return categorias;
  }

  /**
   * Carga el catálogo inicial en Firestore si no existe.
   */
  async sembrarCategorias(): Promise<void> {
    const db = this.firebase.firestore();
    const batch = db.batch();

    for (const cat of CATEGORIAS_INICIALES) {
      const ref = db.collection('categorias').doc(cat.id);
      batch.set(
        ref,
        {
          nombre: cat.nombre,
          orden: cat.orden,
          activo: cat.activo,
          creadoEn: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    await batch.commit();
    this.logger.log('Catálogo de categorías iniciales sembrado en Firestore.');
  }

  private formatearFechaIso(ts: any): string | undefined {
    if (!ts) return undefined;
    if (ts instanceof Timestamp) return ts.toDate().toISOString();
    if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
    if (typeof ts === 'string') return ts;
    return undefined;
  }

  private formatearRespuestaPerfil(
    uid: string,
    datos: Record<string, any>,
    perfilCompleto: boolean,
    camposFaltantes: string[],
    creadoEnTimestamp?: any,
  ): RespuestaPerfilDto {
    return {
      uidDueno: uid,
      nombre: datos.nombre ?? '',
      descripcion: datos.descripcion || undefined,
      categoriaId: datos.categoriaId || undefined,
      telefono: datos.telefono ?? '',
      correoContacto: datos.correoContacto || undefined,
      direccion: datos.direccion || undefined,
      zonaHoraria: datos.zonaHoraria ?? 'America/Mexico_City',
      activo: Boolean(datos.activo ?? true),
      perfilCompleto,
      camposFaltantes,
      visible: Boolean(datos.visible ?? false),
      aceptaReservas: Boolean(datos.aceptaReservas ?? true),
      tieneHorario: Boolean(datos.tieneHorario ?? false),
      serviciosActivos: Number(datos.serviciosActivos ?? 0),
      palabrasClave: Array.isArray(datos.palabrasClave)
        ? datos.palabrasClave
        : [],
      creadoEn: this.formatearFechaIso(creadoEnTimestamp ?? datos.creadoEn),
      actualizadoEn: this.formatearFechaIso(datos.actualizadoEn),
    };
  }
}
