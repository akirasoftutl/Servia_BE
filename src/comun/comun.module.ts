import { Global, Module } from '@nestjs/common';
import { FirebaseService } from './firebase/firebase.service.js';

// Piezas compartidas por todos los módulos: Firebase, el guard de autenticación
// y los decoradores. Es global para no importarlo en cada módulo.
@Global()
@Module({
  providers: [FirebaseService],
  exports: [FirebaseService],
})
export class ComunModule {}
