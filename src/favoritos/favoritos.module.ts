import { Module } from '@nestjs/common';
import { FavoritosServiciosController } from './favoritos-servicios.controller.js';
import { FavoritosServiciosService } from './favoritos-servicios.service.js';
import { FavoritosController } from './favoritos.controller.js';
import { FavoritosService } from './favoritos.service.js';

@Module({
  controllers: [FavoritosController, FavoritosServiciosController],
  providers: [FavoritosService, FavoritosServiciosService],
})
export class FavoritosModule {}
