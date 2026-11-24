import { Module } from '@nestjs/common';
import { FavoritosController } from './favoritos.controller.js';
import { FavoritosService } from './favoritos.service.js';

@Module({ controllers: [FavoritosController], providers: [FavoritosService] })
export class FavoritosModule {}
