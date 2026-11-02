import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { exceptionFactoryValidacion } from './comun/validacion/validacion.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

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

  const swagger = new DocumentBuilder()
    .setTitle('API de Servia')
    .setDescription('API para la app del cliente y el panel del negocio.')
    .setVersion('0.1.0')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      description: 'ID token de Firebase Authentication',
    })
    .build();
  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, swagger),
  );

  await app.listen(config.get<number>('puerto') ?? 3000);
}
await bootstrap();
