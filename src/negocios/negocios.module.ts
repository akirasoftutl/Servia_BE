import { Module } from '@nestjs/common';
import { CategoriasController } from './categorias.controller.js';
import { NegociosController } from './negocios.controller.js';
import { NegociosService } from './negocios.service.js';

// Perfil del negocio (MVP-06), servicios, horario y bloqueos.
@Module({
  controllers: [NegociosController, CategoriasController],
  providers: [NegociosService],
  exports: [NegociosService],
})
export class NegociosModule {}
