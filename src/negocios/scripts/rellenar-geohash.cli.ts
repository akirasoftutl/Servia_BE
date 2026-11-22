import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import configuracion from '../../configuracion.js';
import { FirebaseService } from '../../comun/firebase/firebase.service.js';
import { rellenarGeohash } from './rellenar-geohash.js';

// Contexto mínimo: no inicia HTTP, tareas programadas ni semillas de AppModule.
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [configuracion] })],
  providers: [FirebaseService],
})
class RellenoGeohashModule {}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(RellenoGeohashModule, {
    logger: ['warn', 'error'],
  });
  try {
    const cantidad = await rellenarGeohash(app.get(FirebaseService));
    console.log(`Geohash rellenado en ${cantidad} negocios.`);
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch {
  console.error(
    'No se pudo completar el relleno del geohash. Revise la configuración y vuelva a intentarlo.',
  );
  process.exitCode = 1;
}
