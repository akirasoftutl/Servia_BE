import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { ReservasNegocioService } from './reservas-negocio.service.js';
import { ReservasNegocioController } from './reservas-negocio.controller.js';
import type { ListarReservasNegocioDto } from './dto/listar-reservas-negocio.dto.js';

const usuario: UsuarioAutenticado = { uid: 'negocio-1', tipo: 'negocio' };

describe('ReservasNegocioController (MVP-22)', () => {
  it('exige una cuenta de negocio y no es público (RN-07)', () => {
    const reflector = new Reflector();
    expect(
      reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, [
        ReservasNegocioController,
      ]),
    ).toBe('negocio');
    expect(
      reflector.getAllAndOverride(ES_PUBLICO, [ReservasNegocioController]),
    ).toBeUndefined();
  });

  it('documenta las reglas, filtros y errores en Swagger', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      ReservasNegocioController.prototype,
      'listarNegocio',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);

    expect(operacion.summary).toContain('MVP-22');
    for (const texto of [
      'RN-46',
      'RN-57',
      'RN-58',
      'estado',
      'desde',
      'hasta',
      'vista=proximas',
      'venceEn',
      'rechazada_vencimiento',
      'limite',
      'cursor',
    ]) {
      expect(operacion.description).toContain(texto);
    }
    for (const texto of ['Estado', 'fecha', 'cursor', 'vista=proximas']) {
      expect(respuestas[400].description).toContain(texto);
    }
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('negocio');
  });

  it('delega los filtros y el usuario autenticado al servicio', async () => {
    const resultado = { items: [], siguiente: null };
    const listar = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasNegocioController({
      listar,
    } as unknown as ReservasNegocioService);
    const filtro = {
      limite: 2,
      estado: 'confirmada',
      desde: '2026-11-02',
      hasta: '2026-11-08',
      cursor: 'reserva-1',
    } as ListarReservasNegocioDto;

    expect(await controlador.listarNegocio(usuario, filtro)).toBe(resultado);
    expect(listar).toHaveBeenCalledExactlyOnceWith(usuario, filtro);
  });
  it('documenta el detalle en Swagger (MVP-23)', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      ReservasNegocioController.prototype,
      'obtenerDetalle',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    const parametros = Reflect.getMetadata('swagger/apiParameters', metodo);

    expect(operacion.summary).toContain('MVP-23');
    expect(operacion.description).toContain('RN-46');
    expect(respuestas[200].description).toContain('Detalle de la reserva');
    expect(respuestas[400].description).toContain('La reserva no es válida.');
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('negocio');
    expect(respuestas[404].description).toContain('Reserva no encontrada.');
    expect(parametros).toBeDefined();
  });

  it('delega el id y el usuario autenticado al servicio para obtenerDetalle', async () => {
    const detalleFalso = { id: 'res-1' } as any;
    const obtenerDetalle = vi.fn().mockResolvedValue(detalleFalso);
    const controlador = new ReservasNegocioController({
      obtenerDetalle,
    } as unknown as ReservasNegocioService);

    expect(await controlador.obtenerDetalle(usuario, 'res-1')).toBe(
      detalleFalso,
    );
    expect(obtenerDetalle).toHaveBeenCalledExactlyOnceWith(usuario, 'res-1');
  });
  it('documenta aceptar en Swagger (MVP-24)', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      ReservasNegocioController.prototype,
      'aceptar',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    const parametros = Reflect.getMetadata('swagger/apiParameters', metodo);

    expect(operacion.summary).toContain('MVP-24');
    expect(operacion.description).toContain('RN-61');
    expect(respuestas[200].description).toContain('aceptada');
    expect(respuestas[400].description).toContain('La reserva no es válida.');
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('negocio');
    expect(respuestas[404].description).toContain('Reserva no encontrada.');
    expect(respuestas[409].description).toContain('409');
    expect(parametros).toBeDefined();
  });

  it('delega aceptar al servicio', async () => {
    const resultado = { id: 'res-1', estado: 'confirmada' } as any;
    const aceptar = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasNegocioController({
      aceptar,
    } as unknown as ReservasNegocioService);

    expect(await controlador.aceptar(usuario, 'res-1')).toBe(resultado);
    expect(aceptar).toHaveBeenCalledExactlyOnceWith(usuario, 'res-1');
  });

  it('documenta rechazar en Swagger (MVP-24)', () => {
    const metodo = Object.getOwnPropertyDescriptor(
      ReservasNegocioController.prototype,
      'rechazar',
    )!.value as () => void;
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    const parametros = Reflect.getMetadata('swagger/apiParameters', metodo);

    expect(operacion.summary).toContain('MVP-24');
    expect(operacion.description).toContain('RN-56');
    expect(respuestas[200].description).toContain('rechazada');
    expect(respuestas[400].description).toContain('La reserva no es válida');
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('negocio');
    expect(respuestas[404].description).toContain('Reserva no encontrada.');
    expect(respuestas[409].description).toContain('409');
    expect(parametros).toBeDefined();
  });

  it('delega rechazar al servicio con motivo', async () => {
    const resultado = { id: 'res-1', estado: 'rechazada' } as any;
    const rechazar = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasNegocioController({
      rechazar,
    } as unknown as ReservasNegocioService);
    const dto = { motivo: 'No hay disponibilidad.' };

    expect(await controlador.rechazar(usuario, 'res-1', dto)).toBe(resultado);
    expect(rechazar).toHaveBeenCalledExactlyOnceWith(usuario, 'res-1', dto);
  });
});
