import { Module } from '@nestjs/common';
import {
  LimitePeticionesService,
  RELOJ_LUGARES,
  type Reloj,
} from './limite-peticiones.service.js';
import { LugaresController } from './lugares.controller.js';
import {
  CLIENTE_HTTP_LUGARES,
  type ClienteHttp,
  LugaresService,
} from './lugares.service.js';

// Autocompletado del domicilio del negocio con Google Places (Servia_BE#61).
// No exige la llave para arrancar: sin ella la ruta responde 503.
@Module({
  controllers: [LugaresController],
  providers: [
    LugaresService,
    LimitePeticionesService,
    {
      provide: CLIENTE_HTTP_LUGARES,
      useValue: ((url, init) => fetch(url, init)) satisfies ClienteHttp,
    },
    { provide: RELOJ_LUGARES, useValue: (() => Date.now()) satisfies Reloj },
  ],
})
export class LugaresModule {}
