import { SoporteModule } from './soporte/soporte.module.js';
import { FavoritosModule } from './favoritos/favoritos.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientesNegocioModule } from './clientes/clientes-negocio.module.js';
import { AuthModule } from './auth/auth.module.js';
import { FirebaseAuthGuard } from './comun/auth/firebase-auth.guard.js';
import { TipoCuentaGuard } from './comun/auth/tipo-cuenta.guard.js';
import { ComunModule } from './comun/comun.module.js';
import configuracion from './configuracion.js';
import { LugaresModule } from './lugares/lugares.module.js';
import { NegociosModule } from './negocios/negocios.module.js';
import { NotificacionesModule } from './notificaciones/notificaciones.module.js';
import { ReservasModule } from './reservas/reservas.module.js';
import { SaludModule } from './salud/salud.module.js';
import { UsuariosModule } from './usuarios/usuarios.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuracion] }),
    ScheduleModule.forRoot(),
    ComunModule,
    SaludModule,
    AuthModule,
    UsuariosModule,
    NegociosModule,
    NotificacionesModule,
    ReservasModule,
    ClientesNegocioModule,
    LugaresModule,
    SoporteModule,
    FavoritosModule,
  ],
  // Todas las rutas piden un token de Firebase, salvo las marcadas con @Publico().
  // El guard de tipo corre después del de Firebase para ver el usuario ya validado.
  providers: [
    { provide: APP_GUARD, useClass: FirebaseAuthGuard },
    { provide: APP_GUARD, useClass: TipoCuentaGuard },
  ],
})
export class AppModule {}
