import { Module } from '@nestjs/common';
import { CategoriasController } from './categorias.controller.js';
import { DisponibilidadService } from './disponibilidad.service.js';
import { NegociosController } from './negocios.controller.js';
import { NegociosPublicosController } from './negocios-publicos.controller.js';
import { NegociosPublicosService } from './negocios-publicos.service.js';
import { NegociosService } from './negocios.service.js';
import { ResumenNegocioService } from './resumen-negocio.service.js';

// Perfil del negocio (MVP-06), servicios, horario, bloqueos y disponibilidad.
@Module({
  controllers: [
    NegociosController,
    CategoriasController,
    NegociosPublicosController,
  ],
  providers: [
    NegociosService,
    NegociosPublicosService,
    DisponibilidadService,
    ResumenNegocioService,
  ],
  exports: [NegociosService, DisponibilidadService],
})
export class NegociosModule {}
