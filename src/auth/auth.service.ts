import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { FieldValue } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type {
  TipoCuenta,
  UsuarioAutenticado,
} from '../comun/auth/usuario-autenticado.js';
import type { RegistroClienteDto } from './dto/registro-cliente.dto.js';
import type { RegistroNegocioDto } from './dto/registro-negocio.dto.js';
import type { RespuestaRegistroClienteDto } from './dto/respuesta-registro-cliente.dto.js';
import type { RespuestaRegistroNegocioDto } from './dto/respuesta-registro-negocio.dto.js';
import type { RespuestaNegocioGoogleDto } from './dto/respuesta-negocio-google.dto.js';
import type { RespuestaYoDto } from './dto/respuesta-yo.dto.js';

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

const NOMBRE_NEGOCIO_PROVISIONAL = 'Mi negocio';
const MENSAJE_CUENTA_DESACTIVADA =
  'La cuenta está desactivada y no puede usar el sistema.';

/**
 * Documentos que se crean al dar de alta una cuenta de negocio (MVP-02, RN-10):
 * usuarios/{uid} y negocios/{uid}. Los comparten el registro con contraseña y
 * el alta con Google para que ambos produzcan exactamente la misma forma.
 */
function documentosIniciales(datos: {
  uid: string;
  nombre: string;
  correo: string;
  telefono: string;
}) {
  const datosUsuario = {
    tipo: 'negocio',
    nombre: datos.nombre,
    correo: datos.correo,
    telefono: datos.telefono,
    activo: true,
    creadoEn: FieldValue.serverTimestamp(),
    actualizadoEn: FieldValue.serverTimestamp(),
  };

  const datosNegocio = {
    uidDueno: datos.uid,
    nombre: datos.nombre,
    telefono: datos.telefono,
    correoContacto: datos.correo,
    zonaHoraria: 'America/Mexico_City',
    activo: true,
    perfilCompleto: false,
    visible: false,
    aceptaReservas: true,
    tieneHorario: false,
    serviciosActivos: 0,
    palabrasClave: normalizarPalabrasClave(datos.nombre),
    creadoEn: FieldValue.serverTimestamp(),
    actualizadoEn: FieldValue.serverTimestamp(),
  };

  return { datosUsuario, datosNegocio };
}

/** Lanza 403 si el perfil guardado está desactivado (RN-08). */
function exigirCuentaActiva(datos: Record<string, unknown>): void {
  if (datos.activo === false) {
    throw new ForbiddenException(MENSAJE_CUENTA_DESACTIVADA);
  }
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(private readonly firebase: FirebaseService) {}

  /**
   * Registra una nueva cuenta de negocio (POST /auth/registro/negocio).
   * Cumple con RN-02 (unicidad de correo), RN-05 (cuenta requerida),
   * RN-09 (tipo de cuenta) y RN-10 (perfilCompleto: false al inicio).
   */
  async registrarNegocio(
    dto: RegistroNegocioDto,
  ): Promise<RespuestaRegistroNegocioDto> {
    const auth = this.firebase.auth();
    const db = this.firebase.firestore();

    const correoNormalizado = dto.correo.trim().toLowerCase();
    const nombreNormalizado = dto.nombreNegocio.trim();
    const telefonoNormalizado = dto.telefono.trim();

    // 1. Crear el usuario en Firebase Authentication
    let userRecord;
    try {
      userRecord = await auth.createUser({
        email: correoNormalizado,
        password: dto.contrasena,
        displayName: nombreNormalizado,
      });
    } catch (error: any) {
      if (
        error?.code === 'auth/email-already-exists' ||
        error?.code === 'auth/email-already-in-use'
      ) {
        throw new ConflictException(
          'El correo ya está registrado en otra cuenta.',
        );
      }
      this.logger.error('Error al crear usuario en Firebase Auth:', error);
      throw new InternalServerErrorException(
        'No se pudo registrar la cuenta en el sistema de autenticación.',
      );
    }

    const uid = userRecord.uid;

    try {
      // 2. Asignar custom claim tipo: 'negocio' (RN-09)
      await auth.setCustomUserClaims(uid, { tipo: 'negocio' });

      // 3. Preparar documentos para persistencia atómica en Firestore
      const { datosUsuario, datosNegocio } = documentosIniciales({
        uid,
        nombre: nombreNormalizado,
        correo: correoNormalizado,
        telefono: telefonoNormalizado,
      });

      const batch = db.batch();
      batch.set(db.collection('usuarios').doc(uid), datosUsuario);
      batch.set(db.collection('negocios').doc(uid), datosNegocio);

      await batch.commit();

      this.logger.log(`Negocio registrado exitosamente con UID: ${uid}`);

      return {
        id: uid,
        nombreNegocio: nombreNormalizado,
        correo: correoNormalizado,
        telefono: telefonoNormalizado,
        tipo: 'negocio',
        perfilCompleto: false,
      };
    } catch (error) {
      // 4. Mecanismo de compensación / Rollback si algo falla
      this.logger.error(
        `Error durante el registro del negocio ${uid}. Ejecutando rollback...`,
        error,
      );

      try {
        await auth.deleteUser(uid);
        this.logger.log(
          `Rollback completado: usuario ${uid} eliminado de Firebase Auth.`,
        );
      } catch (rollbackError) {
        this.logger.error(
          `Fallo crítico durante el rollback de ${uid} en Firebase Auth:`,
          rollbackError,
        );
      }

      throw new InternalServerErrorException(
        'Ocurrió un error al registrar el negocio. Ninguna cuenta fue creada.',
      );
    }
  }

  /**
   * Registra una nueva cuenta de cliente (POST /auth/registro/cliente).
   * Cumple con RN-01 (cuenta para reservar), RN-02 (unicidad de correo)
   * y RN-09 (tipo de cuenta cliente con reclamo personalizado).
   * La contraseña NUNCA se guarda en Firestore ni se imprime en logs.
   */
  async registrarCliente(
    dto: RegistroClienteDto,
  ): Promise<RespuestaRegistroClienteDto> {
    const auth = this.firebase.auth();
    const db = this.firebase.firestore();

    const correoNormalizado = dto.correo.trim().toLowerCase();
    const nombreNormalizado = dto.nombre.trim();
    const telefonoNormalizado = dto.telefono.trim();

    // 1. Crear el usuario en Firebase Authentication
    let userRecord;
    try {
      userRecord = await auth.createUser({
        email: correoNormalizado,
        password: dto.contrasena,
        displayName: nombreNormalizado,
      });
    } catch (error: any) {
      if (
        error?.code === 'auth/email-already-exists' ||
        error?.code === 'auth/email-already-in-use'
      ) {
        throw new ConflictException(
          'El correo ya está registrado en otra cuenta.',
        );
      }
      this.logger.error('Error al crear cliente en Firebase Auth:', error);
      throw new InternalServerErrorException(
        'No se pudo registrar la cuenta en el sistema de autenticación.',
      );
    }

    const uid = userRecord.uid;

    try {
      // 2. Asignar custom claim tipo: 'cliente' (RN-09)
      await auth.setCustomUserClaims(uid, { tipo: 'cliente' });

      // 3. Guardar en Firestore usuarios/{uid} (sin contraseña)
      const datosUsuario = {
        tipo: 'cliente',
        nombre: nombreNormalizado,
        correo: correoNormalizado,
        telefono: telefonoNormalizado,
        activo: true,
        creadoEn: FieldValue.serverTimestamp(),
        actualizadoEn: FieldValue.serverTimestamp(),
      };

      await db.collection('usuarios').doc(uid).set(datosUsuario);

      this.logger.log(`Cliente registrado exitosamente con UID: ${uid}`);

      return {
        id: uid,
        nombre: nombreNormalizado,
        correo: correoNormalizado,
        telefono: telefonoNormalizado,
        tipo: 'cliente',
        activo: true,
      };
    } catch (error) {
      // 4. Mecanismo de compensación / Rollback si Firestore falla
      this.logger.error(
        `Error al guardar datos de cliente ${uid} en Firestore. Ejecutando rollback...`,
        error,
      );

      try {
        await auth.deleteUser(uid);
        this.logger.log(
          `Rollback completado: usuario ${uid} eliminado de Firebase Auth.`,
        );
      } catch (rollbackError) {
        this.logger.error(
          `Fallo crítico durante el rollback de ${uid} en Firebase Auth:`,
          rollbackError,
        );
      }

      throw new InternalServerErrorException(
        'Ocurrió un error al registrar el cliente. Ninguna cuenta fue creada.',
      );
    }
  }

  /**
   * Devuelve los datos del usuario autenticado (GET /auth/yo).
   * El perfil se lee de Firestore usuarios/{uid}. Si la cuenta está
   * desactivada (activo: false) responde 403 (RN-08).
   */
  async obtenerYo(usuario: UsuarioAutenticado): Promise<RespuestaYoDto> {
    const db = this.firebase.firestore();
    const documento = await db.collection('usuarios').doc(usuario.uid).get();

    if (!documento.exists) {
      throw new UnauthorizedException(
        'La cuenta no tiene un perfil registrado en el sistema.',
      );
    }

    const datos = documento.data() ?? {};

    exigirCuentaActiva(datos);

    const tipo = (datos.tipo ?? usuario.tipo) as TipoCuenta;
    const respuesta: RespuestaYoDto = {
      uid: usuario.uid,
      nombre: (datos.nombre as string | undefined) ?? '',
      correo: (datos.correo as string | undefined) ?? usuario.correo ?? '',
      tipo,
    };

    // El ID del negocio es el uid del dueño (ver docs/modelo-de-datos.md).
    if (tipo === 'negocio') {
      respuesta.negocioId = usuario.uid;
    }

    return respuesta;
  }

  /**
   * Prepara el perfil de una cuenta que entró con Google (POST /auth/google).
   * El frontend llama a esta ruta cuando GET /auth/yo responde 401: el usuario
   * ya existe en Authentication pero todavía no tiene usuarios/{uid}.
   * Los datos vienen del ID token verificado por el guard, no del cliente.
   */
  async asegurarPerfilGoogle(
    usuario: UsuarioAutenticado,
  ): Promise<RespuestaYoDto> {
    if (usuario.proveedor !== 'google.com') {
      throw new ForbiddenException(
        'Esta ruta solo aplica a cuentas de Google.',
      );
    }
    if (!usuario.correo) {
      throw new BadRequestException(
        'La cuenta de Google no trae un correo verificable.',
      );
    }
    if (usuario.correoVerificado === false) {
      throw new ForbiddenException('Necesitas verificar tu correo de Google.');
    }

    const auth = this.firebase.auth();
    const referencia = this.firebase
      .firestore()
      .collection('usuarios')
      .doc(usuario.uid);
    const documento = await referencia.get();

    if (documento.exists) {
      const datos = documento.data() ?? {};
      exigirCuentaActiva(datos);
      const tipo = (datos.tipo ?? usuario.tipo) as TipoCuenta | undefined;
      if (tipo !== 'cliente') {
        throw new ForbiddenException('Esta app es solo para clientes.');
      }
      return {
        uid: usuario.uid,
        nombre: (datos.nombre as string | undefined) ?? '',
        correo: (datos.correo as string | undefined) ?? usuario.correo,
        tipo: 'cliente',
      };
    }

    const correo = usuario.correo.trim().toLowerCase();
    const nombre =
      usuario.nombre?.trim() || correo.split('@')[0] || 'Cliente de Servia';
    const datosUsuario = {
      tipo: 'cliente',
      nombre: nombre.slice(0, 100),
      correo,
      telefono: '',
      activo: true,
      creadoEn: FieldValue.serverTimestamp(),
      actualizadoEn: FieldValue.serverTimestamp(),
    };

    await auth.setCustomUserClaims(usuario.uid, { tipo: 'cliente' });
    await referencia.set(datosUsuario);

    this.logger.log(`Perfil de Google creado para ${usuario.uid}`);
    return {
      uid: usuario.uid,
      nombre: datosUsuario.nombre,
      correo,
      tipo: 'cliente',
    };
  }

  /**
   * Alta o inicio de sesión de un negocio con Google (POST /auth/google/negocio).
   * Primera vez: crea usuarios/{uid} y negocios/{uid} en una transacción, con
   * los mismos valores iniciales que el registro con contraseña, y fija el
   * claim tipo: negocio. Después es idempotente. Los datos salen solo del ID
   * token verificado por el guard (MVP-02, RN-08, RN-09, RN-10).
   */
  async asegurarNegocioGoogle(
    usuario: UsuarioAutenticado,
  ): Promise<RespuestaNegocioGoogleDto> {
    if (usuario.proveedor !== 'google.com') {
      throw new ForbiddenException(
        'Esta ruta solo aplica a cuentas de Google.',
      );
    }
    const correo = usuario.correo?.trim().toLowerCase();
    if (!correo) {
      throw new ForbiddenException(
        'La cuenta de Google no trae un correo verificable.',
      );
    }
    if (usuario.correoVerificado === false) {
      throw new ForbiddenException('Necesitas verificar tu correo de Google.');
    }

    const db = this.firebase.firestore();
    const refUsuario = db.collection('usuarios').doc(usuario.uid);
    const refNegocio = db.collection('negocios').doc(usuario.uid);
    const nombre = (usuario.nombre?.trim() || NOMBRE_NEGOCIO_PROVISIONAL).slice(
      0,
      100,
    );

    const resultado = await db.runTransaction(
      async (transaccion): Promise<RespuestaNegocioGoogleDto> => {
        const documento = await transaccion.get(refUsuario);

        if (documento.exists) {
          const datos = documento.data() ?? {};
          exigirCuentaActiva(datos);
          const tipo = (datos.tipo ?? usuario.tipo) as TipoCuenta | undefined;
          if (tipo !== 'negocio') {
            throw new ForbiddenException(
              'Esta cuenta ya está registrada como cliente. Usa otro correo para tu negocio.',
            );
          }
          return {
            uid: usuario.uid,
            nombre: (datos.nombre as string | undefined) ?? '',
            correo: (datos.correo as string | undefined) ?? correo,
            tipo: 'negocio',
            negocioId: usuario.uid,
            nuevaCuenta: false,
          };
        }

        const { datosUsuario, datosNegocio } = documentosIniciales({
          uid: usuario.uid,
          nombre,
          correo,
          telefono: '',
        });
        transaccion.set(refUsuario, datosUsuario);
        transaccion.set(refNegocio, datosNegocio);
        return {
          uid: usuario.uid,
          nombre,
          correo,
          tipo: 'negocio',
          negocioId: usuario.uid,
          nuevaCuenta: true,
        };
      },
    );

    // El claim va después de confirmar los documentos. Si falla aquí, repetir
    // la llamada lo fija: un token sin claim de negocio lo vuelve a pedir.
    if (resultado.nuevaCuenta || usuario.tipo !== 'negocio') {
      await this.firebase
        .auth()
        .setCustomUserClaims(usuario.uid, { tipo: 'negocio' });
    }
    if (resultado.nuevaCuenta) {
      this.logger.log(`Negocio de Google creado para ${usuario.uid}`);
    }
    return resultado;
  }
}
