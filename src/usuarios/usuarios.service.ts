import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { ActualizarPerfilClienteDto } from './dto/actualizar-perfil-cliente.dto.js';
import type { RespuestaPerfilClienteDto } from './dto/respuesta-perfil-cliente.dto.js';

// Perfil del cliente (MVP-05). El uid siempre viene del token (RN-04, RN-09):
// este servicio no recibe uid de la URL ni del cuerpo.
@Injectable()
export class UsuariosService {
  private readonly logger = new Logger(UsuariosService.name);

  constructor(private readonly firebase: FirebaseService) {}

  /** GET /usuarios/yo: nombre, correo y teléfono de `usuarios/{uid}`. */
  async obtenerPerfil(uid: string): Promise<RespuestaPerfilClienteDto> {
    const datos = await this.leerPerfilCliente(uid);
    return aPerfil(datos);
  }

  /**
   * PATCH /usuarios/yo: cambia nombre, teléfono y correo del cliente.
   * El correo es único entre todas las cuentas, de cliente o de negocio (RN-02, D10):
   * la unicidad la garantiza Firebase Authentication al hacer updateUser, de forma
   * atómica, así que dos cuentas que piden el mismo correo a la vez no pueden
   * quedarse las dos con él. Si el correo está ocupado responde 409 sin escribir nada.
   * Si falla Firestore después de cambiar el correo en Auth, lo revierte.
   */
  async actualizarPerfil(
    uid: string,
    dto: ActualizarPerfilClienteDto,
  ): Promise<RespuestaPerfilClienteDto> {
    // Misma normalización que el registro de cliente (AuthService.registrarCliente).
    const cambios: Record<string, string> = {};
    if (typeof dto.nombre === 'string') cambios.nombre = dto.nombre.trim();
    if (typeof dto.telefono === 'string')
      cambios.telefono = dto.telefono.trim();
    if (typeof dto.correo === 'string')
      cambios.correo = dto.correo.trim().toLowerCase();

    if (Object.keys(cambios).length === 0) {
      throw new BadRequestException(
        'Envía al menos un campo para actualizar: nombre, telefono o correo.',
      );
    }
    if (cambios.nombre !== undefined && cambios.nombre.length < 2) {
      throw new BadRequestException(
        'El nombre debe tener al menos 2 caracteres.',
      );
    }

    const actuales = await this.leerPerfilCliente(uid);
    const auth = this.firebase.auth();

    // Solo se toca Auth si el correo cambia: mandar el propio correo no es un 409.
    let correoAnterior: string | undefined;
    if (cambios.correo !== undefined) {
      const cuenta = await auth.getUser(uid);
      const correoActual = cuenta.email?.trim().toLowerCase();
      if (cambios.correo !== correoActual) {
        try {
          await auth.updateUser(uid, { email: cambios.correo });
        } catch (error: unknown) {
          const codigo = (error as { code?: string } | null)?.code;
          if (
            codigo === 'auth/email-already-exists' ||
            codigo === 'auth/email-already-in-use'
          ) {
            throw new ConflictException(
              'El correo ya está registrado en otra cuenta.',
            );
          }
          this.logger.error(
            `No se pudo cambiar el correo de ${uid} en Firebase Auth.`,
            error,
          );
          throw new InternalServerErrorException(
            'No se pudo cambiar el correo. Tu perfil no cambió.',
          );
        }
        correoAnterior = cuenta.email;
      }
    }

    try {
      await this.firebase
        .firestore()
        .collection('usuarios')
        .doc(uid)
        .update({ ...cambios, actualizadoEn: FieldValue.serverTimestamp() });
    } catch (error) {
      this.logger.error(
        `Error al actualizar usuarios/${uid} en Firestore.`,
        error,
      );
      if (correoAnterior !== undefined) {
        try {
          await auth.updateUser(uid, { email: correoAnterior });
          this.logger.log(`Reversión completada: correo de ${uid} restaurado.`);
        } catch (errorReversion) {
          this.logger.error(
            `Fallo crítico al revertir el correo de ${uid} en Firebase Auth.`,
            errorReversion,
          );
        }
      }
      throw new InternalServerErrorException(
        'No se pudo actualizar el perfil. Tu perfil no cambió.',
      );
    }

    return aPerfil({ ...actuales, ...cambios });
  }

  // Lee usuarios/{uid} y comprueba que sea una cuenta de cliente activa.
  private async leerPerfilCliente(uid: string): Promise<DocumentData> {
    const documento = await this.firebase
      .firestore()
      .collection('usuarios')
      .doc(uid)
      .get();

    if (!documento.exists) {
      throw new NotFoundException(
        'La cuenta no tiene un perfil registrado en el sistema.',
      );
    }

    const datos = documento.data() ?? {};

    // Igual que GET /auth/yo: la cuenta desactivada no puede usar el sistema (RN-08).
    if (datos.activo === false) {
      throw new ForbiddenException(
        'La cuenta está desactivada y no puede usar el sistema.',
      );
    }

    // Defensa adicional al claim del token: el documento debe ser de cliente (RN-09).
    if (datos.tipo !== undefined && datos.tipo !== 'cliente') {
      throw new ForbiddenException(
        'Esta ruta solo está disponible para cuentas de cliente.',
      );
    }

    return datos;
  }
}

function aPerfil(datos: DocumentData): RespuestaPerfilClienteDto {
  return {
    nombre: (datos.nombre as string | undefined) ?? '',
    correo: (datos.correo as string | undefined) ?? '',
    telefono: (datos.telefono as string | undefined) ?? '',
  };
}
