import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DocumentData } from 'firebase-admin/firestore';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import type { RespuestaPerfilClienteDto } from './dto/respuesta-perfil-cliente.dto.js';

// Perfil del cliente (MVP-05). El uid siempre viene del token (RN-04, RN-09):
// este servicio no recibe uid de la URL ni del cuerpo.
@Injectable()
export class UsuariosService {
  constructor(private readonly firebase: FirebaseService) {}

  /** GET /usuarios/yo: nombre, correo y teléfono de `usuarios/{uid}`. */
  async obtenerPerfil(uid: string): Promise<RespuestaPerfilClienteDto> {
    const datos = await this.leerPerfilCliente(uid);
    return aPerfil(datos);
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
