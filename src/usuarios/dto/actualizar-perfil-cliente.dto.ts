import { PartialType, PickType } from '@nestjs/swagger';
import { RegistroClienteDto } from '../../auth/dto/registro-cliente.dto.js';

// PATCH /usuarios/yo (MVP-05): nombre, teléfono y correo, todos opcionales,
// con las mismas validaciones y mensajes que el registro de cliente (MVP-01):
// teléfono de 10 dígitos y correo con formato válido. No hay campo uid: sale del token.
export class ActualizarPerfilClienteDto extends PartialType(
  PickType(RegistroClienteDto, ['nombre', 'telefono', 'correo'] as const),
) {}
