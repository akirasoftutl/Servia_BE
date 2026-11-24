import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module.js';
import { NegociosService } from '../negocios.service.js';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  try {
    const negociosService = app.get(NegociosService);
    console.log('Sembrando categorías iniciales en Firestore...');
    await negociosService.sembrarCategorias();
    console.log('Sembrando categorías de servicio...');
    await negociosService.sembrarCategoriasServicio();
    console.log('¡Categorías sembradas exitosamente!');
  } catch (error) {
    console.error('Error al sembrar categorías:', error);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

await main();
