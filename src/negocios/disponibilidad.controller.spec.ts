import 'reflect-metadata';
import type { MapaEstaticoService } from './mapa-estatico.service.js';
import { RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import type { DisponibilidadService } from './disponibilidad.service.js';
import { DisponibilidadQueryDto } from './dto/disponibilidad-query.dto.js';
import type { ImagenesServicioService } from './imagenes-servicio.service.js';
import { NegociosController } from './negocios.controller.js';
import type { NegociosService } from './negocios.service.js';
import type { ResumenNegocioService } from './resumen-negocio.service.js';

function metodoConsultarDisponibilidad(): () => void {
  return Object.getOwnPropertyDescriptor(
    NegociosController.prototype,
    'consultarDisponibilidad',
  )!.value as () => void;
}

describe('MVP-17 disponibilidad en NegociosController', () => {
  it('marca la ruta como pública para poder consultarse sin token', () => {
    const reflector = new Reflector();
    const metodo = metodoConsultarDisponibilidad();
    const objetivos = [metodo, NegociosController];

    expect(reflector.getAllAndOverride(ES_PUBLICO, objetivos)).toBe(true);
    expect(reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, objetivos)).toBe(
      'negocio',
    );
  });

  it('expone GET /negocios/:id/servicios/:servicioId/disponibilidad', () => {
    const metodo = metodoConsultarDisponibilidad();

    expect(Reflect.getMetadata('path', metodo)).toBe(
      ':id/servicios/:servicioId/disponibilidad',
    );
    expect(Reflect.getMetadata('method', metodo)).toBe(RequestMethod.GET);
  });

  it('documenta en Swagger la ventana, las reglas y los errores', () => {
    const metodo = metodoConsultarDisponibilidad();
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);

    expect(operacion.summary).toContain('MVP-17');
    for (const texto of [
      '30 días',
      'cada 30 minutos',
      'fecha',
      'RN-28',
      'RN-30',
      'RN-33',
      'RN-34',
      'RN-38',
      'RN-39',
      'zonaHoraria',
    ]) {
      expect(operacion.description).toContain(texto);
    }
    expect(respuestas[400].description).toContain('fecha');
    expect(respuestas[400].description).toContain('30 días');
    expect(respuestas[404].description).toContain('servicio');
    expect(respuestas[404].description).toContain('RN-11');
  });

  it('delega la consulta al servicio de disponibilidad', async () => {
    const resultado = [{ fecha: '2026-11-05', disponible: true }];
    const consultar = vi.fn().mockResolvedValue(resultado);
    const controlador = new NegociosController(
      {} as NegociosService,
      { consultar } as unknown as DisponibilidadService,
      {} as ResumenNegocioService,
      {} as MapaEstaticoService,
      {} as ImagenesServicioService,
    );

    expect(
      await controlador.consultarDisponibilidad('negocio-1', 'servicio-1', {
        fecha: '2026-11-05',
      }),
    ).toBe(resultado);
    expect(consultar).toHaveBeenCalledExactlyOnceWith(
      'negocio-1',
      'servicio-1',
      '2026-11-05',
    );
  });

  it('acepta la consulta sin fecha y delega fecha undefined', async () => {
    const consultar = vi.fn().mockResolvedValue([]);
    const controlador = new NegociosController(
      {} as NegociosService,
      { consultar } as unknown as DisponibilidadService,
      {} as ResumenNegocioService,
      {} as MapaEstaticoService,
      {} as ImagenesServicioService,
    );

    await controlador.consultarDisponibilidad('negocio-1', 'servicio-1', {});

    expect(consultar).toHaveBeenCalledExactlyOnceWith(
      'negocio-1',
      'servicio-1',
      undefined,
    );
  });
});

describe('DisponibilidadQueryDto', () => {
  async function errores(fecha?: string) {
    return validate(
      plainToInstance(
        DisponibilidadQueryDto,
        fecha === undefined ? {} : { fecha },
      ),
    );
  }

  it('acepta una fecha AAAA-MM-DD o su ausencia', async () => {
    expect(await errores()).toHaveLength(0);
    expect(await errores('2026-11-05')).toHaveLength(0);
  });

  it.each(['05-11-2026', '2026-1-5', 'ayer', '2026-11-05T10:00:00'])(
    'rechaza el formato inválido %s con 400',
    async (fecha) => {
      const resultado = await errores(fecha);
      expect(resultado).toHaveLength(1);
      expect(resultado[0].constraints?.matches).toBe(
        'La fecha debe tener el formato AAAA-MM-DD.',
      );
    },
  );
});
