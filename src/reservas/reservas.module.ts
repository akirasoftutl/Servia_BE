import { Module } from '@nestjs/common';
import { ReservasNegocioController } from './reservas-negocio.controller.js';
import { ReservasNegocioService } from './reservas-negocio.service.js';

// Reservas del negocio (MVP-22).
@Module({
  controllers: [ReservasNegocioController],
  providers: [ReservasNegocioService],
})
export class ReservasModule {}
