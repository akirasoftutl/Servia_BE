import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { RequestMethod } from '@nestjs/common';
import { RespuestaDetalleReservaNegocioDto } from './dto/respuesta-detalle-reserva-negocio.dto.js';
import { ReservasNegocioController } from './reservas-negocio.controller.js';
import type { ReservasNegocioService } from './reservas-negocio.service.js';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';

const metodo = Object.getOwnPropertyDescriptor(
  ReservasNegocioController.prototype,
  'completar',
)!.value as (...args: unknown[]) => unknown;
describe('Completar: contrato del controlador (MVP-27)', () => {
  it('C1/C5: expone PATCH privado solo para negocio, sin cuerpo', () => {
    expect(Reflect.getMetadata('path', metodo)).toBe('negocio/:id/completar');
    expect(Reflect.getMetadata('method', metodo)).toBe(RequestMethod.PATCH);
    expect(
      Reflect.getMetadata(TIPO_CUENTA_REQUERIDO, ReservasNegocioController),
    ).toBe('negocio');
    expect(Reflect.getMetadata(ES_PUBLICO, metodo)).toBeUndefined();
    expect(
      Reflect.getMetadata(ES_PUBLICO, ReservasNegocioController),
    ).toBeUndefined();
    expect(metodo.length).toBe(2);
  });
  it('C1: delega usuario e id al servicio y devuelve el detalle', async () => {
    const resultado = { id: 'r1', estado: 'completada' };
    const completar = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasNegocioController({
      completar,
    } as unknown as ReservasNegocioService);
    const usuario = { uid: 'n1', tipo: 'negocio' as const };
    expect(await controlador.completar(usuario, 'r1')).toBe(resultado);
    expect(completar).toHaveBeenCalledExactlyOnceWith(usuario, 'r1');
  });
  it('C6: documenta operación, reglas, contrato y todos los códigos Swagger', () => {
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    expect(operacion.summary).toContain('MVP-27');
    for (const texto of [
      'Sin cuerpo',
      'RN-46',
      'RN-51',
      'RN-54',
      'inicio <= ahora',
      'completadaEn',
      'actualizadaEn',
      'rechazada_vencimiento',
    ]) {
      expect(operacion.description).toContain(texto);
    }
    expect(Object.keys(respuestas).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '409',
    ]);
    expect(respuestas[200].type).toBe(RespuestaDetalleReservaNegocioDto);
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('negocio');
    expect(respuestas[404].description).toContain('La reserva no existe.');
    expect(respuestas[409].description).toContain(
      'La cita todavía no empieza; solo puedes marcar como completada una reserva cuando ya comenzó.',
    );
    expect(respuestas[409].description).toContain(
      'Esta reserva no se puede marcar como completada porque está <estado>.',
    );
  });
});
