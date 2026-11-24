import { Module } from '@nestjs/common';
import { NegociosModule } from '../negocios/negocios.module.js';
import { NotificacionesModule } from '../notificaciones/notificaciones.module.js';
import { ReservasClienteController } from './reservas-cliente.controller.js';
import { ReservasClienteService } from './reservas-cliente.service.js';
import { ReservasNegocioController } from './reservas-negocio.controller.js';
import { ReservasNegocioService } from './reservas-negocio.service.js';
import { RecordatoriosCitaService } from './recordatorios-cita.service.js';
import { VencimientoReservasService } from './vencimiento-reservas.service.js';

// Reservas del negocio (MVP-22) y solicitud de reserva del cliente (MVP-18).
@Module({
  imports: [NegociosModule, NotificacionesModule],
  controllers: [ReservasClienteController, ReservasNegocioController],
  providers: [
    ReservasClienteService,
    ReservasNegocioService,
    VencimientoReservasService,
    RecordatoriosCitaService,
  ],
})
export class ReservasModule {}
