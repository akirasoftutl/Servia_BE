import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ES_PUBLICO,
  TIPO_CUENTA_REQUERIDO,
} from '../comun/auth/decoradores.js';
import type { UsuarioAutenticado } from '../comun/auth/usuario-autenticado.js';
import type { ListarReservasClienteDto } from './dto/listar-reservas-cliente.dto.js';
import type { ReservasClienteService } from './reservas-cliente.service.js';
import { ReservasClienteController } from './reservas-cliente.controller.js';

const cliente: UsuarioAutenticado = { uid: 'c1', tipo: 'cliente' };
const metodoDe = (nombre: string) =>
  Object.getOwnPropertyDescriptor(ReservasClienteController.prototype, nombre)!
    .value as () => void;

describe('ReservasClienteController (Mis reservas)', () => {
  it('exige una cuenta de cliente y no es público (RN-45)', () => {
    const reflector = new Reflector();
    const metodo = metodoDe('listarMias');
    expect(
      reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, [
        ReservasClienteController,
        metodo,
      ]),
    ).toBe('cliente');
    expect(
      reflector.getAllAndOverride(ES_PUBLICO, [
        ReservasClienteController,
        metodo,
      ]),
    ).toBeUndefined();
  });

  it('documenta las vistas, el cursor y los errores en Swagger', () => {
    const metodo = metodoDe('listarMias');
    const operacion = Reflect.getMetadata('swagger/apiOperation', metodo);
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);

    expect(operacion.summary.toLowerCase()).toContain('mis reservas');
    for (const texto of [
      'RN-45',
      'RN-58',
      'MVP-25',
      'D5',
      'proximas',
      'historial',
      'venceEn',
      'rechazada_vencimiento',
      'negocio',
      'servicio',
      'limite',
      'cursor',
    ]) {
      expect(operacion.description).toContain(texto);
    }
    expect(respuestas[200].description).toContain('Reservas del cliente');
    expect(respuestas[400].description).toContain('Vista');
    expect(respuestas[401].description).toContain('token');
    expect(respuestas[403].description).toContain('cliente');
  });

  it('delega los filtros y el usuario autenticado al servicio', async () => {
    const resultado = { items: [], siguiente: null };
    const listar = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasClienteController({
      listar,
    } as unknown as ReservasClienteService);
    const filtro = {
      vista: 'historial',
      limite: 2,
      cursor: 'res_1',
    } as ListarReservasClienteDto;

    expect(await controlador.listarMias(cliente, filtro)).toBe(resultado);
    expect(listar).toHaveBeenCalledExactlyOnceWith(cliente, filtro);
  });
});

describe('ReservasClienteController (Detalle MVP-20)', () => {
  it('C5: exige cliente autenticado y documenta los códigos y el DTO', () => {
    const metodo = metodoDe('obtenerDetalle');
    const reflector = new Reflector();
    expect(
      reflector.getAllAndOverride(TIPO_CUENTA_REQUERIDO, [
        metodo,
        ReservasClienteController,
      ]),
    ).toBe('cliente');
    expect(
      reflector.getAllAndOverride(ES_PUBLICO, [
        metodo,
        ReservasClienteController,
      ]),
    ).toBeUndefined();
    const respuestas = Reflect.getMetadata('swagger/apiResponse', metodo);
    expect(Object.keys(respuestas).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
    ]);
    expect(respuestas[200].type.name).toBe('RespuestaDetalleReservaClienteDto');
    expect(respuestas[400].description).toBe('La reserva no es válida.');
    expect(respuestas[404].description).toBe('Reserva no encontrada.');
    const descripcion = Reflect.getMetadata(
      'swagger/apiOperation',
      metodo,
    ).description;
    for (const texto of [
      'RN-45',
      'RN-58',
      'D5',
      'motivo',
      'negocio',
      'servicio',
    ]) {
      expect(descripcion).toContain(texto);
    }
  });

  it('C1: delega el id y el usuario del token al servicio', async () => {
    const resultado = { id: 'r1' };
    const obtenerDetalle = vi.fn().mockResolvedValue(resultado);
    const controlador = new ReservasClienteController({
      obtenerDetalle,
    } as unknown as ReservasClienteService);
    expect(await controlador.obtenerDetalle(cliente, 'r1')).toBe(resultado);
    expect(obtenerDetalle).toHaveBeenCalledExactlyOnceWith(cliente, 'r1');
  });
});
