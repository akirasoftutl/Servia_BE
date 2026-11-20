import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  LIMITE_POR_MINUTO,
  LimitePeticionesService,
  MENSAJE_LIMITE,
  VENTANA_MS,
} from './limite-peticiones.service.js';

function crear() {
  let ahora = 1_000_000;
  const servicio = new LimitePeticionesService(() => ahora);
  return {
    servicio,
    avanzar: (ms: number) => {
      ahora += ms;
    },
  };
}

function capturar(fn: () => void): HttpException | undefined {
  try {
    fn();
  } catch (error) {
    return error as HttpException;
  }
  return undefined;
}

describe('LimitePeticionesService (Servia_BE#61)', () => {
  it('permite 30 peticiones por minuto y la 31 responde 429 en español', () => {
    const { servicio } = crear();
    for (let i = 0; i < LIMITE_POR_MINUTO; i++) {
      expect(() => servicio.registrar('n1')).not.toThrow();
    }

    const error = capturar(() => servicio.registrar('n1'));
    expect(error).toBeInstanceOf(HttpException);
    expect(error!.getStatus()).toBe(429);
    expect(error!.message).toBe(MENSAJE_LIMITE);
  });

  it('cuenta por negocio: otro negocio no se ve afectado', () => {
    const { servicio } = crear();
    for (let i = 0; i < LIMITE_POR_MINUTO; i++) servicio.registrar('n1');

    expect(() => servicio.registrar('n2')).not.toThrow();
    expect(() => servicio.registrar('n1')).toThrow(HttpException);
  });

  it('una ventana nueva reinicia el conteo', () => {
    const { servicio, avanzar } = crear();
    for (let i = 0; i < LIMITE_POR_MINUTO; i++) servicio.registrar('n1');
    avanzar(VENTANA_MS - 1);
    expect(() => servicio.registrar('n1')).toThrow(HttpException);

    avanzar(1);
    for (let i = 0; i < LIMITE_POR_MINUTO; i++) {
      expect(() => servicio.registrar('n1')).not.toThrow();
    }
    expect(() => servicio.registrar('n1')).toThrow(HttpException);
  });

  it('limpia las ventanas vencidas de otros negocios', () => {
    const { servicio, avanzar } = crear();
    servicio.registrar('n1');
    servicio.registrar('n2');
    expect(servicio.tamano).toBe(2);

    avanzar(VENTANA_MS);
    servicio.registrar('n3');
    expect(servicio.tamano).toBe(1);
  });
});
