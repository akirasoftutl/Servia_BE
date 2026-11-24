import {
  MapaEstaticoService,
  CLIENTE_HTTP_MAPA,
  type ClienteHttpMapa,
} from './mapa-estatico.service.js';
import { Module } from '@nestjs/common';
import { EstadisticasNegocioController } from './estadisticas-negocio.controller.js';
import { EstadisticasNegocioService } from './estadisticas-negocio.service.js';
import {
  CategoriasController,
  CategoriasServicioController,
} from './categorias.controller.js';
import { DisponibilidadService } from './disponibilidad.service.js';
import { ImagenesServicioService } from './imagenes-servicio.service.js';
import { NegociosController } from './negocios.controller.js';
import { NegociosPublicosController } from './negocios-publicos.controller.js';
import { NegociosPublicosService } from './negocios-publicos.service.js';
import { NegociosService } from './negocios.service.js';
import { ResumenNegocioService } from './resumen-negocio.service.js';

// Perfil del negocio (MVP-06), servicios, horario, bloqueos y disponibilidad.
@Module({
  controllers: [
    // Antes de NegociosController: sus rutas fijas (GET /negocios/destacados)
    // no deben caer en GET /negocios/:id (BE#118).
    NegociosPublicosController,
    EstadisticasNegocioController,
    NegociosController,
    CategoriasController,
    CategoriasServicioController,
  ],
  providers: [
    MapaEstaticoService,
    {
      provide: CLIENTE_HTTP_MAPA,
      useValue: ((url, init) => fetch(url, init)) satisfies ClienteHttpMapa,
    },
    NegociosService,
    ImagenesServicioService,
    NegociosPublicosService,
    DisponibilidadService,
    EstadisticasNegocioService,
    ResumenNegocioService,
  ],
  exports: [NegociosService, DisponibilidadService],
})
export class NegociosModule {}
