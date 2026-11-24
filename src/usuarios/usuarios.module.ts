import { Module } from '@nestjs/common';
import { EliminarCuentaService } from './eliminar-cuenta.service.js';
import { FotoPerfilService } from './foto-perfil.service.js';
import { UsuariosController } from './usuarios.controller.js';
import { UsuariosService } from './usuarios.service.js';

// Perfil del cliente (MVP-05), su foto (HU-C11), eliminar la cuenta (HU-C14) y datos de los usuarios en Firestore.
@Module({
  controllers: [UsuariosController],
  providers: [UsuariosService, FotoPerfilService, EliminarCuentaService],
  exports: [FotoPerfilService],
})
export class UsuariosModule {}
