import { Module } from '@nestjs/common';
import { ClientesNegocioController } from './clientes-negocio.controller.js';
import { ClientesNegocioService } from './clientes-negocio.service.js';

// FirebaseService es global. Sin ReservasModule ni NegociosModule: evita ciclos.
@Module({
  controllers: [ClientesNegocioController],
  providers: [ClientesNegocioService],
})
export class ClientesNegocioModule {}
