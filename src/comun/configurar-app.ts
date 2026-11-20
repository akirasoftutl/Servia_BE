import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { exceptionFactoryValidacion } from './validacion/validacion.js';

/**
 * Configuración HTTP compartida por la API real y las pruebas e2e: CORS y el
 * ValidationPipe global. Así las pruebas validan exactamente igual que la API.
 */
export function configurarApp(
  app: INestApplication,
  config: ConfigService,
): void {
  app.enableCors({
    origin: config.get<string[]>('corsOrigenes'),
    exposedHeaders: ['X-Servicios-Activos', 'X-Visible'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: exceptionFactoryValidacion,
    }),
  );
}
