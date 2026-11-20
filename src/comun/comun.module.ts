import { Global, Module } from '@nestjs/common';
import { FirebaseService } from './firebase/firebase.service.js';
import { SupabaseService } from './supabase/supabase.service.js';

// Piezas compartidas por todos los módulos: Firebase, Supabase Storage, el
// guard de autenticación y los decoradores. Es global para no importarlo en
// cada módulo.
@Global()
@Module({
  providers: [FirebaseService, SupabaseService],
  exports: [FirebaseService, SupabaseService],
})
export class ComunModule {}
