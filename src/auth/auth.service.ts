import {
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
import type { RespuestaRegistroClienteDto } from './dto/respuesta-registro-cliente.dto.js';
import type { RespuestaYoDto } from './dto/respuesta-yo.dto.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(private readonly firebase: FirebaseService) { }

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
      if (error?.code === 'auth/email-already-in-use') {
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

    if (datos.activo === false) {
      throw new ForbiddenException(
        'La cuenta está desactivada y no puede usar el sistema.',
      );
    }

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
}
