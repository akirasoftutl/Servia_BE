import type {
  NegociosCercanosDto,
  NegocioCercanoDto,
  RespuestaNegociosCercanosDto,
} from './dto/negocios-cercanos.dto.js';
import {
  celdasParaRadio,
  distanciaKm,
  codificarGeohash,
  esCoordenadas,
  normalizarUbicacion,
} from './geohash.util.js';
import { esDireccionCompleta, leerDireccion } from './direccion.util.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { SupabaseService } from '../comun/supabase/supabase.service.js';
import type { ActualizarHorarioDto } from './dto/actualizar-horario.dto.js';
import type { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import type { ActualizarServicioDto } from './dto/actualizar-servicio.dto.js';
import type { CambiarEstadoServicioDto } from './dto/cambiar-estado-servicio.dto.js';
import type { CategoriaDto } from './dto/categoria.dto.js';
import type { FotoDto, FotosNegocioDto } from './dto/fotos.dto.js';
import type { SubirFotoDto } from './dto/subir-foto.dto.js';
import type { RespuestaEstadoServicioDto } from './dto/respuesta-estado-servicio.dto.js';
import type { CrearServicioDto } from './dto/crear-servicio.dto.js';
import type { FiltroServiciosDto } from './dto/filtro-servicios.dto.js';
import type { RespuestaHorarioDto } from './dto/respuesta-horario.dto.js';
import type { RespuestaPerfilDto } from './dto/respuesta-perfil.dto.js';
import type { RespuestaServicioCreadoDto } from './dto/respuesta-servicio-creado.dto.js';
import type { RespuestaServicioDto } from './dto/respuesta-servicio.dto.js';
import type {
  HorarioSemanaDto,
  IntervaloHorarioDto,
  RespuestaNegocioPublicoDto,
} from './dto/respuesta-negocio-publico.dto.js';
import type {
  RespuestaDetalleServicioPublicoDto,
  RespuestaServicioPublicoDto,
} from './dto/respuesta-servicio-publico.dto.js';
import type { ActualizarRecepcionReservasDto } from './dto/actualizar-recepcion-reservas.dto.js';
import type { RespuestaRecepcionReservasDto } from './dto/respuesta-recepcion-reservas.dto.js';
import {
  extensionImagen,
  mimeImagen,
  validarFoto,
  type ArchivoSubido,
} from '../comun/imagenes/fotos-imagen.util.js';
import { MAX_FOTOS_GALERIA, normalizarFotos } from './fotos.util.js';
import {
  armarCategoriaServicio,
  CATEGORIAS_SERVICIO_INICIALES,
  MENSAJE_CATEGORIA_NEGOCIO_NO_EXISTE,
  MENSAJE_CATEGORIA_SERVICIO_AJENA,
  MENSAJE_CATEGORIA_SERVICIO_INVALIDA,
  MENSAJE_CATEGORIAS_EXCLUYENTES,
  normalizarCategoriaPersonalizada,
  normalizarCategoriaServicioId,
} from './categorias-servicio.util.js';
import type { CategoriaServicioDto } from './dto/categoria-servicio.dto.js';
import {
  normalizarImagenesServicio,
  rutasDeImagenesServicio,
} from './imagenes-servicio.util.js';
import {
  calcularPeriodoBloqueoUtc,
  fechaAUtcDate,
} from './bloqueos-tiempo.util.js';
import {
  DIAS_HORARIO,
  horaAMinutos,
  normalizarZonaHoraria,
  reservaFueraDeHorario,
  type DiaHorario,
  type HorarioSemanal,
} from './horario-tiempo.util.js';
import type { CrearBloqueoDto } from './dto/crear-bloqueo.dto.js';
import type { RespuestaBloqueoDto } from './dto/respuesta-bloqueo.dto.js';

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
    if (campo === 'direccion') {
      // RN-10: la excepción solo aplica a texto legado, nunca a un objeto incompleto.
      const legado =
        (valor == null || typeof valor === 'string') &&
        leerDireccion(datos).direccionTexto.trim().length > 0;
      if (!esDireccionCompleta(valor) && !legado) camposFaltantes.push(campo);
      continue;
    }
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

  constructor(
    private readonly firebase: FirebaseService,
    @Optional() private readonly supabase?: SupabaseService,
  ) {}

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

  /**
   * Valida que el negocio esté activo para poder registrar nuevos servicios.
   * Un negocio desactivado (`activo: false`) no puede publicar servicios.
   * Si el documento no tiene el campo `activo` (documentos anteriores a RN-08)
   * se considera activo.
   */
  private validarNegocioActivo(
    datosNegocio: Record<string, any>,
    mensaje = 'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
  ): void {
    if (datosNegocio.activo === false) {
      throw new ForbiddenException(mensaje);
    }
  }

  /**
   * Consulta el perfil del negocio de la cuenta autenticada (GET /negocios/mio).
   */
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
    const categoriaEnviada = dto.categoriaId ?? dto.categoria;
    if (categoriaEnviada !== undefined) {
      const catDoc = await db
        .collection('categorias')
        .doc(categoriaEnviada)
        .get();
      if (!catDoc.exists || !catDoc.data()?.activo) {
        throw new BadRequestException(
          `La categoría '${categoriaEnviada}' no existe en el catálogo o no está activa.`,
        );
      }
    }

    // 2. Obtener estado actual o base del negocio
    const docRef = db.collection('negocios').doc(uid);
    const snapshot = await docRef.get();
    const datosActuales = snapshot.exists ? (snapshot.data() ?? {}) : {};

    this.validarNegocioActivo(
      datosActuales,
      'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
    );

    const nuevoNombre =
      dto.nombre !== undefined
        ? dto.nombre.trim()
        : (datosActuales.nombre ?? '');

    // 3. Evaluar perfil completo (RN-10)
    const datosCombinados: Record<string, any> = {
      uidDueno: uid,
      nombre: nuevoNombre,
      descripcion:
        dto.descripcion !== undefined
          ? dto.descripcion.trim()
          : (datosActuales.descripcion ?? ''),
      categoriaId:
        categoriaEnviada !== undefined
          ? categoriaEnviada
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
          ? Object.fromEntries(
              Object.entries(dto.direccion)
                .filter(([, valor]) => valor !== undefined)
                .map(([campo, valor]) => [campo, valor.trim()])
                .filter(
                  ([campo, valor]) =>
                    campo !== 'numeroInterior' || valor !== '',
                ),
            )
          : (datosActuales.direccion ?? null),
      ...(dto.direccion === undefined &&
      typeof datosActuales.direccionTexto === 'string'
        ? { direccionTexto: datosActuales.direccionTexto }
        : {}),
      ...(dto.ubicacion !== undefined
        ? {
            ubicacion:
              dto.ubicacion === null
                ? null
                : {
                    lat: Number(dto.ubicacion.lat.toFixed(6)),
                    lng: Number(dto.ubicacion.lng.toFixed(6)),
                  },
          }
        : datosActuales.ubicacion !== undefined
          ? { ubicacion: datosActuales.ubicacion }
          : {}),
      zonaHoraria: datosActuales.zonaHoraria ?? 'America/Mexico_City',
      activo: datosActuales.activo ?? true,
      aceptaReservas: datosActuales.aceptaReservas ?? true,
      tieneHorario: datosActuales.tieneHorario ?? false,
    };

    // HU-N104 D4: comparar campos ya recortados, sin depender del orden del objeto.
    // Una dirección nueva sin pin invalida las coordenadas de la anterior.
    if (dto.direccion !== undefined && dto.ubicacion === undefined) {
      const anterior = leerDireccion(datosActuales).direccion;
      const nueva = datosCombinados.direccion;
      const campos = [
        'calle',
        'numeroExterior',
        'numeroInterior',
        'colonia',
        'codigoPostal',
        'municipio',
        'estado',
      ] as const;
      if (
        !anterior ||
        campos.some(
          (campo) => (anterior[campo]?.trim() ?? '') !== (nueva[campo] ?? ''),
        )
      )
        datosCombinados.ubicacion = null;
    }

    // HU-C93: ubicación y geohash se escriben juntos, también al invalidar el pin.
    datosCombinados.geohash = esCoordenadas(datosCombinados.ubicacion)
      ? codificarGeohash(
          datosCombinados.ubicacion.lat,
          datosCombinados.ubicacion.lng,
        )
      : null;

    const { perfilCompleto, camposFaltantes } =
      evaluarPerfilCompleto(datosCombinados);
    datosCombinados.perfilCompleto = perfilCompleto;

    // 4. Obtener nombres de servicios activos para no borrarlos de palabrasClave
    const serviciosSnapshot = await docRef
      .collection('servicios')
      .where('activo', '==', true)
      .get();
    const nombresServiciosActivos = serviciosSnapshot.docs
      .map((d) => d.data().nombre as string | undefined)
      .filter((n): n is string => Boolean(n && n.trim().length > 0));

    // 5. Recalcular serviciosActivos, visible y palabrasClave
    const metadatos = recalcularMetadatosNegocio({
      nombreNegocio: nuevoNombre,
      perfilCompleto,
      activo: datosCombinados.activo,
      nombresServiciosActivos,
    });

    datosCombinados.serviciosActivos = metadatos.serviciosActivos;
    datosCombinados.visible = metadatos.visible;
    datosCombinados.palabrasClave = metadatos.palabrasClave;

    // 6. Persistir en Firestore
    const payloadParaGuardar: Record<string, any> = {
      ...datosCombinados,
      actualizadoEn: FieldValue.serverTimestamp(),
    };

    if (snapshot.exists && dto.direccion !== undefined) {
      payloadParaGuardar.direccionTexto = FieldValue.delete();
    }

    // HU-N28 (T18): las categorías de servicio dependen de la categoría del
    // negocio. Si esta cambia, sus servicios quedan sin categoría del catálogo
    // (conservan la personalizada) en la misma operación. Propuesta de la issue
    // Servia_BE#120, confirmada por el PO; alternativa descartada: bloquear.
    const categoriaAnterior = datosActuales.categoriaId;
    const cambioDeCategoria =
      snapshot.exists &&
      typeof categoriaAnterior === 'string' &&
      categoriaAnterior !== '' &&
      categoriaEnviada !== undefined &&
      categoriaEnviada !== categoriaAnterior;

    if (!snapshot.exists) {
      payloadParaGuardar.creadoEn = FieldValue.serverTimestamp();
      await docRef.set(payloadParaGuardar);
    } else if (cambioDeCategoria) {
      const todos = await docRef.collection('servicios').get();
      const lote = db.batch();
      lote.update(docRef, payloadParaGuardar);
      for (const servicioDoc of todos.docs) {
        if (
          normalizarCategoriaServicioId(servicioDoc.data().categoriaServicioId)
        ) {
          lote.update(servicioDoc.ref, {
            categoriaServicioId: null,
            actualizadoEn: FieldValue.serverTimestamp(),
          });
        }
      }
      await lote.commit();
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
   * Sube una foto de portada o galería del negocio propio
   * (POST /negocios/mio/fotos). Valida el contenido real del archivo, la guarda
   * en Supabase Storage y anota su id y URL estable en negocios/{uid}.fotos.
   */
  async subirFoto(
    usuario: UsuarioAutenticado | undefined,
    dto: SubirFotoDto,
    archivo?: ArchivoSubido,
  ): Promise<FotoDto> {
    const uid = this.validarEsCuentaNegocio(usuario);

    if (dto?.tipo !== 'portada' && dto?.tipo !== 'galeria') {
      throw new BadRequestException(
        'El tipo de foto debe ser "portada" o "galeria".',
      );
    }

    // Sin Supabase configurado, la ruta responde 503 antes de subir nada.
    const storage = this.supabaseRequerido();
    const { tipo, contenido } = validarFoto(archivo);
    const fotoId = randomUUID();
    const ruta = `negocios/${uid}/${fotoId}.${extensionImagen(tipo)}`;
    const url = await storage.subir(ruta, contenido, mimeImagen(tipo));

    let urlAnterior: string | null = null;
    try {
      urlAnterior = await this.actualizarFotosEnTransaccion(uid, (fotos) => {
        if (dto.tipo === 'portada') {
          const anterior = fotos.portada?.url ?? null;
          fotos.portada = { id: fotoId, url };
          return anterior;
        }

        if (fotos.galeria.length >= MAX_FOTOS_GALERIA) {
          throw new ConflictException(
            `La galería ya tiene ${MAX_FOTOS_GALERIA} fotos. Elimina una antes de subir otra.`,
          );
        }
        fotos.galeria.push({ id: fotoId, url });
        return null;
      });
    } catch (error) {
      // Si Firestore falla después de subir, no dejamos basura en Storage.
      await storage.borrar(ruta);
      throw error;
    }

    if (urlAnterior) {
      await storage.borrar(storage.rutaDesdeUrl(urlAnterior));
    }

    return { id: fotoId, url };
  }

  /**
   * Elimina una foto de portada o galería del negocio propio
   * (DELETE /negocios/mio/fotos/{fotoId}). Si el id no existe en el propio
   * negocio responde 404. Después de actualizar Firestore borra el archivo.
   */
  async eliminarFoto(
    usuario: UsuarioAutenticado | undefined,
    fotoId: string,
  ): Promise<void> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const storage = this.supabaseRequerido();
    const db = this.firebase.firestore();
    const docRef = db.collection('negocios').doc(uid);
    let urlEliminada: string | null = null;

    await db.runTransaction(async (transaccion) => {
      const snapshot = await transaccion.get(docRef);
      if (!snapshot.exists) {
        throw new NotFoundException('La foto no existe en este negocio.');
      }

      const datos = snapshot.data() ?? {};
      this.validarNegocioActivo(datos);
      const fotos = normalizarFotos(datos.fotos);

      if (fotos.portada?.id === fotoId) {
        urlEliminada = fotos.portada.url;
        fotos.portada = null;
      } else {
        const indice = fotos.galeria.findIndex((foto) => foto.id === fotoId);
        if (indice < 0) {
          throw new NotFoundException('La foto no existe en este negocio.');
        }
        urlEliminada = fotos.galeria[indice].url;
        fotos.galeria.splice(indice, 1);
      }

      transaccion.update(docRef, {
        fotos,
        actualizadoEn: FieldValue.serverTimestamp(),
      });
    });

    if (urlEliminada) {
      await storage.borrar(storage.rutaDesdeUrl(urlEliminada));
    }
  }

  /**
   * Lee y actualiza `fotos` dentro de una transacción. Así dos subidas
   * simultáneas no pueden dejar la galería con más de 5 fotos.
   */
  private async actualizarFotosEnTransaccion(
    uid: string,
    mutar: (fotos: FotosNegocioDto) => string | null,
  ): Promise<string | null> {
    const db = this.firebase.firestore();
    const docRef = db.collection('negocios').doc(uid);
    let urlAnterior: string | null = null;

    await db.runTransaction(async (transaccion) => {
      const snapshot = await transaccion.get(docRef);
      if (!snapshot.exists) {
        throw new NotFoundException('La foto no existe en este negocio.');
      }

      const datos = snapshot.data() ?? {};
      this.validarNegocioActivo(datos);

      const fotos = normalizarFotos(datos.fotos);
      urlAnterior = mutar(fotos);
      transaccion.update(docRef, {
        fotos,
        actualizadoEn: FieldValue.serverTimestamp(),
      });
    });

    return urlAnterior;
  }

  private supabaseRequerido(): SupabaseService {
    if (!this.supabase) {
      throw new ServiceUnavailableException(
        'Supabase Storage no está configurado en el servidor.',
      );
    }
    this.supabase.verificarConfigurado();
    return this.supabase;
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
    const nombresCategorias = await this.nombresCategoriasServicio([
      data.categoriaServicioId,
    ]);
    return {
      id: snapshot.id,
      nombre: data.nombre ?? '',
      descripcion: data.descripcion ?? '',
      precio: Number(data.precio ?? 0),
      duracionMin: Number(data.duracionMin ?? 0),
      activo: Boolean(data.activo ?? true),
      imagenes: normalizarImagenesServicio(data.imagenes),
      ...this.categoriaDeServicio(data, nombresCategorias),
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
    if (typeof dto.categoriaServicioId === 'string') {
      await this.asegurarCatalogoServicio();
    }

    return db.runTransaction(async (transaction) => {
      const negocioSnap = await transaction.get(negocioRef);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      const negocioData = negocioSnap.data() ?? {};
      this.validarNegocioActivo(
        negocioData,
        'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
      );

      const servicioSnap = await transaction.get(servicioRef);
      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};

      const nuevoNombre = dto.nombre.trim();
      const nuevaDescripcion = dto.descripcion.trim();
      const nuevoPrecio = Number(dto.precio);
      const nuevaDuracion = Number(dto.duracionMin);
      const estaActivo = Boolean(servicioData.activo ?? true);

      // Categoría (HU-N28, HU-N34): se valida y se lee antes de escribir.
      const categoria = await this.resolverCategoriaServicio(
        transaction,
        negocioData,
        dto,
        servicioData,
      );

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
        // Solo los campos enviados: ausente = no cambia. `update` (nunca `set`)
        // conserva `imagenes` y el resto del documento.
        ...categoria.cambios,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      return {
        id: servicioId,
        nombre: nuevoNombre,
        descripcion: nuevaDescripcion,
        precio: nuevoPrecio,
        duracionMin: nuevaDuracion,
        activo: estaActivo,
        imagenes: normalizarImagenesServicio(servicioData.imagenes),
        categoriaServicio: categoria.categoriaServicio,
        categoriaPersonalizada: categoria.categoriaPersonalizada,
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
      const negocioSnap = await transaction.get(negocioRef);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      const negocioData = negocioSnap.data() ?? {};
      this.validarNegocioActivo(
        negocioData,
        'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
      );

      const servicioSnap = await transaction.get(servicioRef);
      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};
      const nuevoActivo = Boolean(dto.activo);
      const nombresCategorias =
        await this.nombresCategoriasServicioEnTransaccion(transaction, [
          servicioData.categoriaServicioId,
        ]);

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
        imagenes: normalizarImagenesServicio(servicioData.imagenes),
        ...this.categoriaDeServicio(servicioData, nombresCategorias),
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

    let rutasImagenes: string[] = [];

    const resultado = await db.runTransaction(async (transaction) => {
      const negocioSnap = await transaction.get(negocioRef);

      if (!negocioSnap.exists) {
        throw new NotFoundException('Perfil del negocio no encontrado.');
      }

      const negocioData = negocioSnap.data() ?? {};
      this.validarNegocioActivo(
        negocioData,
        'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
      );

      const servicioSnap = await transaction.get(servicioRef);
      if (!servicioSnap.exists) {
        throw new NotFoundException(
          `El servicio con ID '${servicioId}' no existe en este negocio.`,
        );
      }

      const servicioData = servicioSnap.data() ?? {};

      // Si ya tuvo reservas, no se puede eliminar (RN-23, D6)
      if (servicioData.tuvoReservas === true) {
        throw new ConflictException(
          'Este servicio ya tuvo reservas. Desactívalo en lugar de eliminarlo.',
        );
      }

      // Los archivos de sus imágenes se borran de Supabase después de eliminar
      // el servicio (HU-N27). Con imágenes y sin Supabase responde 503 antes de
      // borrar nada, para no dejar archivos sin dueño.
      const imagenes = normalizarImagenesServicio(servicioData.imagenes);
      rutasImagenes = [];
      if (imagenes.length > 0) {
        const storage = this.supabaseRequerido();
        rutasImagenes = rutasDeImagenesServicio(
          imagenes,
          uid,
          servicioId,
          (url) => storage.rutaDesdeUrl(url),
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

    for (const ruta of rutasImagenes) {
      await this.supabase?.borrar(ruta);
    }
    return resultado;
  }

  /**
   * Publica un nuevo servicio para el negocio propio (POST /negocios/mio/servicios).
   * Cumple con RN-05, RN-10 (perfil completo requerido, 409 si falta),
   * negocio desactivado (403), RN-17 (guarda en subcolección con
   * activo: true y tuvoReservas: false), RN-18 (descripción obligatoria),
   * RN-19 (precio >= 0), RN-20 (duracionMin > 0).
   * En la misma transacción actualiza serviciosActivos (+1), visible y palabrasClave.
   */
  async crearServicio(
    usuario: UsuarioAutenticado | undefined,
    dto: CrearServicioDto,
  ): Promise<RespuestaServicioCreadoDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioRef = db.collection('negocios').doc(uid);
    const serviciosColRef = negocioRef.collection('servicios');
    const nuevoServicioRef = serviciosColRef.doc();
    if (typeof dto.categoriaServicioId === 'string') {
      await this.asegurarCatalogoServicio();
    }

    const nombreLimpio = dto.nombre.trim();
    const descripcionLimpia = dto.descripcion.trim();
    const precio = Number(dto.precio);
    const duracionMin = Number(dto.duracionMin);

    return db.runTransaction(async (transaction) => {
      // 1. Verificar estado del negocio
      const negocioSnap = await transaction.get(negocioRef);
      if (!negocioSnap.exists) {
        throw new ConflictException({
          statusCode: 409,
          message:
            'El perfil del negocio está incompleto. Debe completar el perfil antes de publicar servicios (RN-10).',
          camposFaltantes: [...CAMPOS_PERFIL_COMPLETO],
        });
      }

      const datosNegocio = negocioSnap.data() ?? {};

      // 1.1 Verificar que el negocio esté activo: un negocio desactivado
      // no puede registrar nuevos servicios.
      this.validarNegocioActivo(
        datosNegocio,
        'El negocio está desactivado y no puede registrar nuevos servicios. Reactívalo para poder publicar.',
      );

      const evaluacion = evaluarPerfilCompleto(datosNegocio);

      if (!evaluacion.perfilCompleto || datosNegocio.perfilCompleto === false) {
        throw new ConflictException({
          statusCode: 409,
          message:
            'El perfil del negocio está incompleto. Debe completar el perfil antes de publicar servicios (RN-10).',
          camposFaltantes: evaluacion.camposFaltantes,
        });
      }

      // 1.2 Categoría del servicio (HU-N28, HU-N34): se valida contra la
      // categoría del negocio antes de escribir nada.
      const categoria = await this.resolverCategoriaServicio(
        transaction,
        datosNegocio,
        dto,
        {},
      );

      // 2. Obtener servicios activos actuales dentro de la transacción
      const serviciosActivosQuery = serviciosColRef.where('activo', '==', true);
      const serviciosActivosSnap = await transaction.get(serviciosActivosQuery);

      const nombresServiciosActivos = serviciosActivosSnap.docs
        .map((doc) => doc.data().nombre as string | undefined)
        .filter((n): n is string => Boolean(n && n.trim().length > 0));

      // Agregar el nuevo servicio a la lista de activos
      nombresServiciosActivos.push(nombreLimpio);

      // 3. Recalcular serviciosActivos, visible y palabrasClave
      const metadatos = recalcularMetadatosNegocio({
        nombreNegocio: datosNegocio.nombre ?? '',
        perfilCompleto: true,
        activo: datosNegocio.activo ?? true,
        nombresServiciosActivos,
      });

      // 4. Preparar datos del nuevo servicio
      const ahora = new Date();
      const nuevoServicioData = {
        nombre: nombreLimpio,
        descripcion: descripcionLimpia,
        precio,
        duracionMin,
        activo: true,
        tuvoReservas: false,
        categoriaServicioId: categoria.categoriaServicio?.id ?? null,
        categoriaPersonalizada: categoria.categoriaPersonalizada,
        creadoEn: FieldValue.serverTimestamp(),
        actualizadoEn: FieldValue.serverTimestamp(),
      };

      // 5. Operaciones de escritura en la transacción
      transaction.set(nuevoServicioRef, nuevoServicioData);
      transaction.update(negocioRef, {
        serviciosActivos: metadatos.serviciosActivos,
        visible: metadatos.visible,
        palabrasClave: metadatos.palabrasClave,
        actualizadoEn: FieldValue.serverTimestamp(),
      });

      this.logger.log(
        `Servicio '${nuevoServicioRef.id}' creado exitosamente para negocio '${uid}'.`,
      );

      return {
        id: nuevoServicioRef.id,
        nombre: nombreLimpio,
        descripcion: descripcionLimpia,
        precio,
        duracionMin,
        activo: true,
        tuvoReservas: false,
        categoriaServicio: categoria.categoriaServicio,
        categoriaPersonalizada: categoria.categoriaPersonalizada,
        creadoEn: ahora.toISOString(),
        actualizadoEn: ahora.toISOString(),
      };
    });
  }

  /**
   * Consulta los servicios del negocio propio (GET /negocios/mio/servicios).
   * Devuelve los servicios de negocios/{uid}/servicios ordenados por nombre alfabéticamente.
   * Permite filtrar opcionalmente por estado: 'activos' o 'inactivos'.
   * Si no hay servicios, responde 200 con una lista vacía.
   * Solo para cuentas de negocio (RN-06, RN-07).
   */
  async listarMisServicios(
    usuario: UsuarioAutenticado | undefined,
    filtro?: FiltroServiciosDto,
  ): Promise<RespuestaServicioDto[]> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    let consulta: FirebaseFirestore.Query = db
      .collection('negocios')
      .doc(uid)
      .collection('servicios');

    if (filtro?.estado === 'activos') {
      consulta = consulta.where('activo', '==', true);
    } else if (filtro?.estado === 'inactivos') {
      consulta = consulta.where('activo', '==', false);
    }

    const snapshot = await consulta.get();

    if (snapshot.empty) {
      return [];
    }

    const nombresCategorias = await this.nombresCategoriasServicio(
      snapshot.docs.map((doc) => doc.data().categoriaServicioId),
    );
    const servicios: RespuestaServicioDto[] = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        nombre: data.nombre ?? '',
        descripcion: data.descripcion ?? '',
        precio: Number(data.precio ?? 0),
        duracionMin: Number(data.duracionMin ?? 0),
        activo: Boolean(data.activo ?? true),
        imagenes: normalizarImagenesServicio(data.imagenes),
        ...this.categoriaDeServicio(data, nombresCategorias),
      };
    });

    // Ordenar alfabéticamente por nombre
    servicios.sort((a, b) =>
      a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }),
    );

    return servicios;
  }

  /**
   * Consulta el horario semanal de atención del negocio propio
   * (GET /negocios/mio/horario). Si todavía no se ha guardado, responde
   * `{ configurado: false, dias: null }` (MVP-10).
   */
  async obtenerHorarioMio(
    usuario?: UsuarioAutenticado,
  ): Promise<RespuestaHorarioDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const snapshot = await db
      .collection('negocios')
      .doc(uid)
      .collection('horario')
      .doc('semana')
      .get();

    if (!snapshot.exists) {
      return { configurado: false, dias: null };
    }

    return {
      configurado: true,
      dias: this.normalizarHorarioGuardado(snapshot.data() ?? {}),
    };
  }

  /**
   * Guarda el horario semanal de atención del negocio propio
   * (PUT /negocios/mio/horario). Recibe los 7 días y valida las horas.
   *
   * Antes de guardar busca reservas pendientes o confirmadas que todavía no
   * ocurren y que quedarían fuera del nuevo horario. Si existen y no se envía
   * `confirmar=true`, responde 409 y no guarda nada. En ningún caso modifica
   * el estado de las reservas (MVP-10, RN-25, RN-26, RN-27, RN-28, RN-34).
   */
  async actualizarHorarioMio(
    usuario: UsuarioAutenticado | undefined,
    dto: ActualizarHorarioDto,
    confirmar = false,
    fechaReferencia?: Date,
  ): Promise<RespuestaHorarioDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioRef = db.collection('negocios').doc(uid);
    const negocioDoc = await negocioRef.get();
    const datosNegocio = negocioDoc.exists ? (negocioDoc.data() ?? {}) : {};

    this.validarNegocioActivo(
      datosNegocio,
      'El negocio está desactivado y no puede modificar su horario (RN-08).',
    );

    const zonaHoraria = normalizarZonaHoraria(
      datosNegocio.zonaHoraria as string | undefined,
    );
    const dias = this.validarYNormalizarHorario(dto);
    const tieneHorario = DIAS_HORARIO.some((dia) => dias[dia] !== null);

    // La consulta usa el índice negocioId + estado + inicio de firestore.indexes.json.
    const ahora = fechaReferencia ?? new Date();
    const reservasSnapshot = await db
      .collection('reservas')
      .where('negocioId', '==', uid)
      .where('estado', 'in', ['pendiente', 'confirmada'])
      .where('inicio', '>=', ahora)
      .orderBy('inicio', 'asc')
      .get();

    const reservasFuera: Array<{
      id: string;
      folio: string;
      inicio: string;
      fin: string;
      servicio: { nombre: string };
      estado: string;
    }> = [];

    for (const doc of reservasSnapshot.docs) {
      const datos = doc.data();
      if (!datos.inicio || !datos.fin) {
        continue;
      }

      const inicio = fechaAUtcDate(datos.inicio);
      const fin = fechaAUtcDate(datos.fin);
      if (
        Number.isNaN(inicio.getTime()) ||
        Number.isNaN(fin.getTime()) ||
        !reservaFueraDeHorario(inicio, fin, dias, zonaHoraria)
      ) {
        continue;
      }

      reservasFuera.push({
        id: doc.id,
        folio: (datos.folio as string) ?? '',
        inicio: inicio.toISOString(),
        fin: fin.toISOString(),
        servicio: {
          nombre: (datos.servicio?.nombre as string) ?? '',
        },
        estado: (datos.estado as string) ?? '',
      });
    }

    if (reservasFuera.length > 0 && !confirmar) {
      throw new ConflictException({
        statusCode: 409,
        message:
          'No se puede guardar el horario porque existen reservas activas que quedarían fuera del nuevo horario.',
        reservas: reservasFuera,
      });
    }

    const horarioRef = negocioRef.collection('horario').doc('semana');
    const batch = db.batch();
    batch.set(horarioRef, {
      ...dias,
      actualizadoEn: FieldValue.serverTimestamp(),
    });
    batch.set(
      negocioRef,
      {
        tieneHorario,
        actualizadoEn: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    await batch.commit();

    return { configurado: true, dias };
  }

  private validarYNormalizarHorario(dto: ActualizarHorarioDto): HorarioSemanal {
    const dias = {} as HorarioSemanal;

    for (const dia of DIAS_HORARIO) {
      const valor: unknown = dto[dia];

      if (valor === undefined) {
        throw this.errorHorarioDia(
          dia,
          `El día ${dia} es obligatorio (use null si es de descanso).`,
        );
      }

      if (valor === null) {
        dias[dia] = null;
        continue;
      }

      if (typeof valor !== 'object' || Array.isArray(valor)) {
        throw this.errorHorarioDia(
          dia,
          `El horario del ${dia} debe ser null o un objeto { abre, cierra }.`,
        );
      }

      const intervalo = valor as Record<string, unknown>;
      const abre = horaAMinutos(intervalo.abre);
      const cierra = horaAMinutos(intervalo.cierra);

      if (abre === null || cierra === null) {
        throw this.errorHorarioDia(
          dia,
          `El horario del ${dia} debe usar horas en formato HH:mm (00:00 a 23:59).`,
        );
      }

      if (cierra <= abre) {
        throw this.errorHorarioDia(
          dia,
          `La hora de cierre del ${dia} debe ser posterior a la hora de apertura.`,
        );
      }

      dias[dia] = {
        abre: intervalo.abre as string,
        cierra: intervalo.cierra as string,
      };
    }

    return dias;
  }

  private errorHorarioDia(
    dia: DiaHorario,
    mensaje: string,
  ): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      message: mensaje,
      error: 'Bad Request',
      dia,
      camposConError: [dia],
    });
  }

  private normalizarHorarioGuardado(
    datos: Record<string, any>,
  ): HorarioSemanaDto {
    const horario = {} as HorarioSemanaDto;

    for (const dia of DIAS_HORARIO) {
      const valor = datos[dia];
      if (
        valor &&
        typeof valor === 'object' &&
        typeof valor.abre === 'string' &&
        typeof valor.cierra === 'string'
      ) {
        horario[dia] = { abre: valor.abre, cierra: valor.cierra };
      } else {
        horario[dia] = null;
      }
    }

    return horario;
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

  /** HU-C93: lectura pública; el centro solo vive en esta llamada, sin logs ni escrituras. */
  async listarCercanos(
    filtro: NegociosCercanosDto,
  ): Promise<RespuestaNegociosCercanosDto> {
    const negocios = this.firebase.firestore().collection('negocios');
    const candidatos = new Map<string, NegocioCercanoDto>();
    for (const celda of celdasParaRadio(filtro, filtro.radioKm)) {
      const snapshot = await negocios
        .where('visible', '==', true)
        .orderBy('geohash')
        .startAt(celda)
        .endAt(celda + '~')
        .get();
      for (const doc of snapshot.docs) {
        const datos = doc.data();
        const ubicacion = normalizarUbicacion(datos.ubicacion);
        // RN-08, RN-10, RN-11 y T10: visible manda; activo protege datos desactualizados.
        if (
          datos.visible !== true ||
          datos.activo === false ||
          !ubicacion ||
          typeof datos.geohash !== 'string' ||
          !/^[0-9bcdefghjkmnpqrstuvwxyz]{9}$/.test(datos.geohash)
        )
          continue;
        const distancia = distanciaKm(filtro, ubicacion);
        if (distancia > filtro.radioKm) continue;
        candidatos.set(doc.id, {
          id: doc.id,
          nombre: datos.nombre ?? '',
          categoriaId: datos.categoriaId ?? null,
          fotos: normalizarFotos(datos.fotos),
          aceptaReservas:
            datos.tieneHorario === true && datos.aceptaReservas === true,
          ubicacion,
          distanciaKm: distancia,
        });
      }
    }
    // Ordenar ANTES de redondear y limitar: un mismo decimal no empata distancias reales.
    return {
      items: [...candidatos.values()]
        .sort(
          (a, b) => a.distanciaKm - b.distanciaKm || a.id.localeCompare(b.id),
        )
        .slice(0, 50)
        .map((item) => ({
          id: item.id,
          nombre: item.nombre,
          categoriaId: item.categoriaId,
          fotos: item.fotos,
          aceptaReservas: item.aceptaReservas,
          ubicacion: item.ubicacion,
          distanciaKm: Number(item.distanciaKm.toFixed(1)),
        })),
    };
  }

  /**
   * Consulta el perfil público de un negocio visible (GET /negocios/:id).
   * Solo responde para negocios visibles y activos (RN-08, RN-11, RN-14).
   * Si el negocio no existe, no es visible o está desactivado, responde 404.
   * Devuelve datos generales, estado de aceptaReservas (MVP-13) y horario semanal (MVP-10).
   */
  async obtenerNegocioPublico(id: string): Promise<RespuestaNegocioPublicoDto> {
    const db = this.firebase.firestore();

    const negocioDoc = await db.collection('negocios').doc(id).get();

    if (!negocioDoc.exists) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    const datos = negocioDoc.data() ?? {};

    this.validarNegocioPublicoDisponible(datos);

    // Consultamos el horario semanal configurado en negocios/{id}/horario/semana (MVP-10)
    const horarioDoc = await db
      .collection('negocios')
      .doc(id)
      .collection('horario')
      .doc('semana')
      .get();

    const datosHorario = horarioDoc.exists ? (horarioDoc.data() ?? {}) : {};

    const horarioPorDia = (dia: string): IntervaloHorarioDto | null => {
      const valor = datosHorario[dia];
      if (
        valor &&
        typeof valor === 'object' &&
        typeof valor.abre === 'string' &&
        typeof valor.cierra === 'string'
      ) {
        return { abre: valor.abre, cierra: valor.cierra };
      }
      return null;
    };

    const horario: HorarioSemanaDto = {
      lunes: horarioPorDia('lunes'),
      martes: horarioPorDia('martes'),
      miercoles: horarioPorDia('miercoles'),
      jueves: horarioPorDia('jueves'),
      viernes: horarioPorDia('viernes'),
      sabado: horarioPorDia('sabado'),
      domingo: horarioPorDia('domingo'),
    };

    // aceptaReservas se calcula como en MVP-13 (horario configurado y reservas sin pausa, RN-13, RN-25).
    // Si el negocio guardó los 7 días como descanso, tieneHorario es false y no
    // debe marcar que acepta reservas aunque exista el documento de horario.
    // El fallback a horarioDoc.exists solo aplica a datos anteriores a MVP-10.
    const tieneHorarioConfigurado =
      datos.tieneHorario === true ||
      ((datos.tieneHorario === undefined || datos.tieneHorario === null) &&
        horarioDoc.exists);
    const reservasSinPausa = datos.aceptaReservas !== false;
    const aceptaReservas = tieneHorarioConfigurado && reservasSinPausa;

    return {
      id: negocioDoc.id,
      nombre: datos.nombre ?? '',
      descripcion: datos.descripcion || undefined,
      categoriaId: datos.categoriaId ?? '',
      categoria: datos.categoriaId ?? '',
      ...leerDireccion(datos),
      ubicacion: normalizarUbicacion(datos.ubicacion),
      telefono: datos.telefono ?? '',
      correoContacto: datos.correoContacto || undefined,
      aceptaReservas,
      horario,
      fotos: normalizarFotos(datos.fotos),
    };
  }

  /**
   * Valida que un negocio pueda mostrarse públicamente: debe existir, ser
   * visible y estar activo. Un negocio desactivado (activo: false) no expone
   * sus servicios aunque su campo visible haya quedado desactualizado (RN-08).
   */
  private validarNegocioPublicoDisponible(
    datosNegocio: Record<string, any>,
  ): void {
    if (datosNegocio.visible !== true || datosNegocio.activo === false) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }
  }

  /**
   * Lista los servicios activos de un negocio visible (GET /negocios/:id/servicios).
   * Solo responde si el negocio existe, está activo y tiene visible == true (RN-08, RN-11).
   * Los servicios inactivos nunca se devuelven (RN-16, RN-21).
   * Devuelve los servicios ordenados alfabéticamente por nombre (A-Z).
   */
  async listarServiciosPublicos(
    negocioId: string,
  ): Promise<RespuestaServicioPublicoDto[]> {
    const db = this.firebase.firestore();

    const negocioDoc = await db.collection('negocios').doc(negocioId).get();
    if (!negocioDoc.exists) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    this.validarNegocioPublicoDisponible(negocioDoc.data() ?? {});

    const snapshot = await db
      .collection('negocios')
      .doc(negocioId)
      .collection('servicios')
      .where('activo', '==', true)
      .get();

    const nombresCategorias = await this.nombresCategoriasServicio(
      snapshot.docs.map((doc) => doc.data().categoriaServicioId),
    );
    const servicios: RespuestaServicioPublicoDto[] = snapshot.docs.map(
      (doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          nombre: (data.nombre as string | undefined) ?? '',
          precio: Number(data.precio ?? 0),
          duracionMin: Number(data.duracionMin ?? 0),
          imagenes: normalizarImagenesServicio(data.imagenes),
          ...this.categoriaDeServicio(data, nombresCategorias),
        };
      },
    );

    // Ordenamiento por nombre alfabéticamente (A-Z) en memoria
    // para evitar requerir índices compuestos en Firestore
    servicios.sort((a, b) =>
      a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }),
    );

    return servicios;
  }

  /**
   * Obtiene el detalle con descripción de un servicio activo de un negocio visible (GET /negocios/:id/servicios/:servicioId).
   * Solo responde si el negocio existe, está activo y es visible (RN-08, RN-11).
   * Si el negocio no es visible, o el servicio no existe o está inactivo (activo !== true), responde 404 (RN-16, RN-21).
   */
  async obtenerDetalleServicioPublico(
    negocioId: string,
    servicioId: string,
  ): Promise<RespuestaDetalleServicioPublicoDto> {
    const db = this.firebase.firestore();

    const negocioDoc = await db.collection('negocios').doc(negocioId).get();
    if (!negocioDoc.exists) {
      throw new NotFoundException(
        'Negocio no encontrado o no está disponible.',
      );
    }

    this.validarNegocioPublicoDisponible(negocioDoc.data() ?? {});

    const servicioDoc = await db
      .collection('negocios')
      .doc(negocioId)
      .collection('servicios')
      .doc(servicioId)
      .get();

    if (!servicioDoc.exists) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    const data = servicioDoc.data() ?? {};
    if (data.activo !== true) {
      throw new NotFoundException(
        'Servicio no encontrado o no está disponible.',
      );
    }

    const nombresCategorias = await this.nombresCategoriasServicio([
      data.categoriaServicioId,
    ]);
    return {
      id: servicioDoc.id,
      nombre: (data.nombre as string | undefined) ?? '',
      descripcion: (data.descripcion as string | undefined) ?? '',
      precio: Number(data.precio ?? 0),
      duracionMin: Number(data.duracionMin ?? 0),
      imagenes: normalizarImagenesServicio(data.imagenes),
      ...this.categoriaDeServicio(data, nombresCategorias),
    };
  }

  /**
   * Pausa o reanuda la recepción de reservas para el negocio propio (PATCH /negocios/mio/recepcion-reservas).
   * Solo modifica aceptaReservas y actualizadoEn en negocios/{uid} (RN-13).
   * No altera visible, serviciosActivos ni ningún documento de reservas.
   */
  async actualizarRecepcionReservas(
    usuario: UsuarioAutenticado | undefined,
    dto: ActualizarRecepcionReservasDto,
  ): Promise<RespuestaRecepcionReservasDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const docRef = db.collection('negocios').doc(uid);
    const snapshot = await docRef.get();

    if (snapshot.exists) {
      this.validarNegocioActivo(
        snapshot.data() ?? {},
        'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
      );
      await docRef.update({
        aceptaReservas: dto.aceptaReservas,
        actualizadoEn: FieldValue.serverTimestamp(),
      });
    } else {
      await docRef.set({
        uidDueno: uid,
        aceptaReservas: dto.aceptaReservas,
        creadoEn: FieldValue.serverTimestamp(),
        actualizadoEn: FieldValue.serverTimestamp(),
      });
    }

    return {
      aceptaReservas: dto.aceptaReservas,
    };
  }

  /**
   * Crea un bloqueo de fecha u horario para el negocio propio (POST /negocios/mio/bloqueos).
   * Tres formas: fecha completa, rango de fechas u horas dentro de un día (RN-32).
   * Convierte la hora local del negocio (zonaHoraria) a UTC (RN-33, RN-34).
   * Valida que no se traslape con reservas activas (pendientes o confirmadas) (409).
   */
  async crearBloqueo(
    usuario: UsuarioAutenticado | undefined,
    dto: CrearBloqueoDto,
    fechaReferencia?: Date,
  ): Promise<RespuestaBloqueoDto> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const negocioDoc = await db.collection('negocios').doc(uid).get();
    const datosNegocio = negocioDoc.exists ? (negocioDoc.data() ?? {}) : {};

    this.validarNegocioActivo(
      datosNegocio,
      'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
    );

    const zonaHoraria =
      (datosNegocio.zonaHoraria as string | undefined) ?? 'America/Mexico_City';

    const { inicioUtc, finUtc, motivo } = calcularPeriodoBloqueoUtc(
      dto,
      zonaHoraria,
      fechaReferencia,
    );

    // Búsqueda de reservas activas (pendiente o confirmada) que se traslapen
    // Condición de traslape: reserva.inicio < bloqueo.fin && reserva.fin > bloqueo.inicio
    const reservasSnapshot = await db
      .collection('reservas')
      .where('negocioId', '==', uid)
      .where('estado', 'in', ['pendiente', 'confirmada'])
      .get();

    const reservasTraslapadas = reservasSnapshot.docs
      .map((doc) => {
        const d = doc.data();
        const rInicio = fechaAUtcDate(d.inicio);
        const rFin = fechaAUtcDate(d.fin);
        return {
          id: doc.id,
          folio: (d.folio as string) ?? '',
          inicio: rInicio.toISOString(),
          fin: rFin.toISOString(),
          servicio: {
            nombre: (d.servicio?.nombre as string) ?? '',
          },
          estado: (d.estado as string) ?? '',
          _rInicio: rInicio,
          _rFin: rFin,
        };
      })
      .filter((r) => r._rInicio < finUtc && r._rFin > inicioUtc)
      .map(({ _rInicio, _rFin, ...resto }) => resto);

    if (reservasTraslapadas.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        message:
          'No se puede crear el bloqueo porque existen reservas activas en el período seleccionado.',
        reservas: reservasTraslapadas,
      });
    }

    const bloqueosColRef = db
      .collection('negocios')
      .doc(uid)
      .collection('bloqueos');
    const nuevoBloqueoRef = bloqueosColRef.doc();

    await nuevoBloqueoRef.set({
      inicio: Timestamp.fromDate(inicioUtc),
      fin: Timestamp.fromDate(finUtc),
      motivo,
      activo: true,
      creadoEn: FieldValue.serverTimestamp(),
    });

    return {
      id: nuevoBloqueoRef.id,
      inicio: inicioUtc.toISOString(),
      fin: finUtc.toISOString(),
      motivo,
    };
  }

  /**
   * Lista los bloqueos activos que todavía no terminan del negocio propio (GET /negocios/mio/bloqueos).
   * Ordenados cronológicamente por inicio.
   */
  async listarMisBloqueos(
    usuario: UsuarioAutenticado | undefined,
    fechaReferencia?: Date,
  ): Promise<RespuestaBloqueoDto[]> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const snapshot = await db
      .collection('negocios')
      .doc(uid)
      .collection('bloqueos')
      .where('activo', '==', true)
      .get();

    const ahora = fechaReferencia ?? new Date();
    const items: RespuestaBloqueoDto[] = [];

    for (const doc of snapshot.docs) {
      const d = doc.data();
      const finDate = fechaAUtcDate(d.fin);
      if (finDate.getTime() > ahora.getTime()) {
        items.push({
          id: doc.id,
          inicio: fechaAUtcDate(d.inicio).toISOString(),
          fin: finDate.toISOString(),
          motivo: (d.motivo as string | null) ?? null,
        });
      }
    }

    items.sort(
      (a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime(),
    );

    return items;
  }

  /**
   * Quita un bloqueo del negocio propio (DELETE /negocios/mio/bloqueos/:id).
   * Marca activo: false y actualizadoEn. Responde 204.
   * Si no existe o no pertenece al negocio del token, responde 404.
   */
  async quitarBloqueo(
    usuario: UsuarioAutenticado | undefined,
    bloqueoId: string,
  ): Promise<void> {
    const uid = this.validarEsCuentaNegocio(usuario);
    const db = this.firebase.firestore();

    const docNegocio = await db.collection('negocios').doc(uid).get();
    if (docNegocio.exists) {
      this.validarNegocioActivo(
        docNegocio.data() ?? {},
        'El negocio está desactivado y no puede realizar modificaciones (RN-08).',
      );
    }

    const bloqueoRef = db
      .collection('negocios')
      .doc(uid)
      .collection('bloqueos')
      .doc(bloqueoId);

    const snap = await bloqueoRef.get();
    if (!snap.exists) {
      throw new NotFoundException(
        'El bloqueo no existe en el negocio autenticado.',
      );
    }

    const data = snap.data() ?? {};
    if (data.activo === false) {
      throw new NotFoundException(
        'El bloqueo no existe o ya ha sido quitado previamente.',
      );
    }

    await bloqueoRef.update({
      activo: false,
      actualizadoEn: FieldValue.serverTimestamp(),
    });
  }

  /**
   * Catálogo de categorías de servicio (GET /categorias-servicio). Solo las
   * activas, ordenadas; con `categoriaId`, solo las de esa categoría del
   * negocio (404 si esa categoría no existe). Sin índices compuestos: se
   * consulta por `activo` y se ordena en memoria.
   */
  async listarCategoriasServicio(
    categoriaId?: string,
  ): Promise<CategoriaServicioDto[]> {
    const db = this.firebase.firestore();

    if (categoriaId !== undefined) {
      const ref = db.collection('categorias').doc(categoriaId);
      let existe = await ref.get();
      if (!existe.exists) {
        // `categorias` se siembra sola la primera vez (GET /categorias).
        await this.listarCategorias();
        existe = await ref.get();
      }
      if (!existe.exists || existe.data()?.activo !== true) {
        throw new NotFoundException(MENSAJE_CATEGORIA_NEGOCIO_NO_EXISTE);
      }
    }

    await this.asegurarCatalogoServicio();
    const snapshot = await db
      .collection('categoriasServicio')
      .where('activo', '==', true)
      .get();

    const lista: CategoriaServicioDto[] = snapshot.docs
      .map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          nombre: (data.nombre as string | undefined) ?? '',
          categoriaId: (data.categoriaId as string | undefined) ?? '',
          orden: Number(data.orden ?? 0),
        };
      })
      .filter(
        (c) => categoriaId === undefined || c.categoriaId === categoriaId,
      );
    lista.sort((a, b) => a.orden - b.orden);
    return lista;
  }

  /** Siembra `categoriasServicio` solo si la colección está vacía. */
  private async asegurarCatalogoServicio(): Promise<void> {
    const db = this.firebase.firestore();
    const existente = await db.collection('categoriasServicio').limit(1).get();
    if (existente.empty) {
      await this.sembrarCategoriasServicio();
    }
  }

  /**
   * Carga el catálogo inicial de categorías de servicio (mismo mecanismo que
   * `sembrarCategorias`; también lo corre `scripts/sembrar-categorias.ts`).
   */
  async sembrarCategoriasServicio(): Promise<void> {
    const db = this.firebase.firestore();
    const batch = db.batch();

    for (const cat of CATEGORIAS_SERVICIO_INICIALES) {
      batch.set(
        db.collection('categoriasServicio').doc(cat.id),
        {
          categoriaId: cat.categoriaId,
          nombre: cat.nombre,
          orden: cat.orden,
          activo: cat.activo,
          creadoEn: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    await batch.commit();
    this.logger.log(
      'Catálogo de categorías de servicio sembrado en Firestore.',
    );
  }

  /** Nombres del catálogo por id (lectura; el nombre no se copia al servicio). */
  private async nombresCategoriasServicio(
    ids: unknown[],
  ): Promise<Map<string, string>> {
    const unicos = [
      ...new Set(
        ids.filter((id): id is string => typeof id === 'string' && id !== ''),
      ),
    ];
    const nombres = new Map<string, string>();
    if (unicos.length === 0) return nombres;
    const db = this.firebase.firestore();
    const docs = await db.getAll(
      ...unicos.map((id) => db.collection('categoriasServicio').doc(id)),
    );
    for (const doc of docs) {
      const nombre = doc.data()?.nombre;
      if (doc.exists && typeof nombre === 'string') nombres.set(doc.id, nombre);
    }
    return nombres;
  }

  private async nombresCategoriasServicioEnTransaccion(
    transaction: FirebaseFirestore.Transaction,
    ids: unknown[],
  ): Promise<Map<string, string>> {
    const nombres = new Map<string, string>();
    const db = this.firebase.firestore();
    for (const id of new Set(ids)) {
      if (typeof id !== 'string' || id === '') continue;
      const doc = await transaction.get(
        db.collection('categoriasServicio').doc(id),
      );
      const nombre = doc.data()?.nombre;
      if (doc.exists && typeof nombre === 'string') nombres.set(id, nombre);
    }
    return nombres;
  }

  /** `categoriaServicio` y `categoriaPersonalizada` de un servicio; null si no los tiene. */
  private categoriaDeServicio(
    data: Record<string, any>,
    nombres: ReadonlyMap<string, string>,
  ): {
    categoriaServicio: { id: string; nombre: string } | null;
    categoriaPersonalizada: string | null;
  } {
    return {
      categoriaServicio: armarCategoriaServicio(
        normalizarCategoriaServicioId(data.categoriaServicioId),
        nombres,
      ),
      categoriaPersonalizada: normalizarCategoriaPersonalizada(
        data.categoriaPersonalizada,
      ),
    };
  }

  /**
   * Valida y resuelve la categoría de un servicio al crearlo o editarlo
   * (HU-N28, HU-N31 a HU-N34). Ausente = no cambia; `null` = quita. Las dos son
   * excluyentes: si el resultado final las dejara con valor, 400. El id debe
   * existir, estar activo y ser de la categoría del negocio (la de D7).
   * Debe llamarse antes de cualquier escritura de la transacción.
   */
  private async resolverCategoriaServicio(
    transaction: FirebaseFirestore.Transaction,
    negocioData: Record<string, any>,
    dto: {
      categoriaServicioId?: string | null;
      categoriaPersonalizada?: string | null;
    },
    servicioActual: Record<string, any>,
  ): Promise<{
    categoriaServicio: { id: string; nombre: string } | null;
    categoriaPersonalizada: string | null;
    cambios: Record<string, string | null>;
  }> {
    const id =
      dto.categoriaServicioId !== undefined
        ? dto.categoriaServicioId
        : normalizarCategoriaServicioId(servicioActual.categoriaServicioId);
    const personalizada =
      dto.categoriaPersonalizada !== undefined
        ? (dto.categoriaPersonalizada?.trim() ?? null)
        : normalizarCategoriaPersonalizada(
            servicioActual.categoriaPersonalizada,
          );

    if (id !== null && personalizada !== null) {
      throw new BadRequestException(MENSAJE_CATEGORIAS_EXCLUYENTES);
    }

    const cambios: Record<string, string | null> = {};
    if (dto.categoriaServicioId !== undefined) {
      cambios.categoriaServicioId = dto.categoriaServicioId;
    }
    if (dto.categoriaPersonalizada !== undefined) {
      cambios.categoriaPersonalizada = personalizada;
    }

    let categoriaServicio: { id: string; nombre: string } | null = null;
    if (id !== null) {
      const doc = await transaction.get(
        this.firebase.firestore().collection('categoriasServicio').doc(id),
      );
      const data = doc.data();
      if (typeof dto.categoriaServicioId === 'string') {
        // Cambio de categoría: debe ser válida y de la categoría del negocio.
        if (!doc.exists || data?.activo !== true) {
          throw new BadRequestException(MENSAJE_CATEGORIA_SERVICIO_INVALIDA);
        }
        if (
          !negocioData.categoriaId ||
          data.categoriaId !== negocioData.categoriaId
        ) {
          throw new BadRequestException(MENSAJE_CATEGORIA_SERVICIO_AJENA);
        }
      }
      if (doc.exists && typeof data?.nombre === 'string') {
        categoriaServicio = { id, nombre: data.nombre };
      }
    }

    return {
      categoriaServicio,
      categoriaPersonalizada: personalizada,
      cambios,
    };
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
      id: uid,
      uidDueno: uid,
      nombre: datos.nombre ?? '',
      descripcion: datos.descripcion || undefined,
      categoriaId: datos.categoriaId || undefined,
      categoria: datos.categoriaId || undefined,
      telefono: datos.telefono ?? '',
      correoContacto: datos.correoContacto || undefined,
      ...leerDireccion(datos),
      ubicacion: normalizarUbicacion(datos.ubicacion),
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
      fotos: normalizarFotos(datos.fotos),
      creadoEn: this.formatearFechaIso(creadoEnTimestamp ?? datos.creadoEn),
      actualizadoEn: this.formatearFechaIso(datos.actualizadoEn),
    };
  }
}
