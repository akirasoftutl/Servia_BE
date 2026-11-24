import { Module } from '@nestjs/common';
import { FotoPerfilService } from './foto-perfil.service.js';
import { UsuariosController } from './usuarios.controller.js';
import { UsuariosService } from './usuarios.service.js';

// Perfil del cliente (MVP-05), su foto (HU-C11) y datos de los usuarios en Firestore.
@Module({
  controllers: [UsuariosController],
  providers: [UsuariosService, FotoPerfilService],
  // La foto de perfil se reutiliza al eliminar la cuenta (BE#116).
  exports: [FotoPerfilService],
})
export class UsuariosModule {}
