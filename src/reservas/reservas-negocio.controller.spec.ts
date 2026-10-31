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
});
