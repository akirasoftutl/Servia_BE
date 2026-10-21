import {
  Body,
  Controller,
  INestApplication,
  Post,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exceptionFactoryValidacion } from '../../comun/validacion/validacion.js';
import { CrearServicioDto } from './crear-servicio.dto.js';

const datosValidos = {
  nombre: 'Corte clásico',
  descripcion: 'Corte de cabello para caballero con máquina y tijera',
  precio: 150,
  duracionMin: 30,
};

/**
 * Aplica las reglas del DTO como lo hace el ValidationPipe global.
 */
async function validarDto(dto: Partial<CrearServicioDto>) {
  const instancia = plainToInstance(CrearServicioDto, dto);
  return validate(instancia);
}

function camposConError(errores: Awaited<ReturnType<typeof validarDto>>) {
  return errores.map((error) => error.property);
}

describe('CrearServicioDto (RN-18, RN-19, RN-20)', () => {
  it('acepta un servicio válido', async () => {
    const errores = await validarDto(datosValidos);
    expect(errores).toHaveLength(0);
  });

  it('rechaza que falte el nombre (RN-18)', async () => {
    const errores = await validarDto({
      ...datosValidos,
      nombre: undefined,
    });

    expect(camposConError(errores)).toContain('nombre');
  });

  it('rechaza que falte la descripción (RN-18)', async () => {
    const errores = await validarDto({
      ...datosValidos,
      descripcion: undefined,
    });

    expect(camposConError(errores)).toContain('descripcion');
  });

  it('rechaza que falte el precio (RN-19)', async () => {
    const errores = await validarDto({
      ...datosValidos,
      precio: undefined,
    });

    expect(camposConError(errores)).toContain('precio');
  });

  it('rechaza que falte la duración (RN-20)', async () => {
    const errores = await validarDto({
      ...datosValidos,
      duracionMin: undefined,
    });

    expect(camposConError(errores)).toContain('duracionMin');
  });

  it('rechaza un nombre con solo espacios en blanco (RN-18)', async () => {
    const errores = await validarDto({ ...datosValidos, nombre: '   ' });

    expect(camposConError(errores)).toContain('nombre');
  });

  it('rechaza un precio negativo (RN-19)', async () => {
    const errores = await validarDto({ ...datosValidos, precio: -1 });

    expect(camposConError(errores)).toContain('precio');
  });

  it('acepta un precio de 0 (RN-19)', async () => {
    const errores = await validarDto({ ...datosValidos, precio: 0 });

    expect(errores).toHaveLength(0);
  });

  it('rechaza una duración de 0 (RN-20)', async () => {
    const errores = await validarDto({ ...datosValidos, duracionMin: 0 });

    expect(camposConError(errores)).toContain('duracionMin');
  });

  it('rechaza una duración negativa (RN-20)', async () => {
    const errores = await validarDto({ ...datosValidos, duracionMin: -15 });

    expect(camposConError(errores)).toContain('duracionMin');
  });
});

@Controller('scratch-servicios')
class ControllerDePrueba {
  @Post()
  crear(@Body() dto: CrearServicioDto) {
    return dto;
  }
}

describe('Respuesta HTTP de la validación (ValidationPipe global)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [ControllerDePrueba],
    }).compile();

    app = modulo.createNestApplication();
    // Mismas opciones que main.ts.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: exceptionFactoryValidacion,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 400 e indica el campo que falta: nombre', async () => {
    const { nombre, ...resto } = datosValidos;
    void nombre;

    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send(resto);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.statusCode).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['nombre']);
    expect(respuesta.body.message).toContain(
      'El nombre del servicio es obligatorio.',
    );
  });

  it('responde 400 e indica el campo que falta: descripción', async () => {
    const { descripcion, ...resto } = datosValidos;
    void descripcion;

    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send(resto);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['descripcion']);
    expect(respuesta.body.message).toContain(
      'La descripción del servicio es obligatoria.',
    );
  });

  it('responde 400 e indica el campo que falta: precio', async () => {
    const { precio, ...resto } = datosValidos;
    void precio;

    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send(resto);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['precio']);
    expect(respuesta.body.message).toContain('El precio es obligatorio.');
  });

  it('responde 400 e indica el campo que falta: duración', async () => {
    const { duracionMin, ...resto } = datosValidos;
    void duracionMin;

    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send(resto);

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['duracionMin']);
    expect(respuesta.body.message).toContain('La duración es obligatoria.');
  });

  it('responde 400 con el campo precio cuando el precio es negativo', async () => {
    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send({ ...datosValidos, precio: -50 });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['precio']);
    expect(respuesta.body.message).toContain(
      'El precio debe ser un número mayor o igual a 0.',
    );
  });

  it('responde 400 con el campo duracionMin cuando la duración es 0', async () => {
    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send({ ...datosValidos, duracionMin: 0 });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['duracionMin']);
    expect(respuesta.body.message).toContain(
      'La duración debe ser un entero mayor a 0.',
    );
  });

  it('responde 400 cuando se manda un campo no permitido', async () => {
    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send({ ...datosValidos, campoExtra: 'no permitido' });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.camposConError).toEqual(['campoExtra']);
  });

  it('acepta un precio de 0 y deja pasar la petición', async () => {
    const respuesta = await request(app.getHttpServer())
      .post('/scratch-servicios')
      .send({ ...datosValidos, precio: 0 });

    expect(respuesta.status).toBe(201);
    expect(respuesta.body.precio).toBe(0);
  });
});
