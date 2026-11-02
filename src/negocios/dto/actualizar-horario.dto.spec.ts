import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ActualizarHorarioDto } from './actualizar-horario.dto.js';

function horarioValido() {
  return {
    lunes: { abre: '09:00', cierra: '18:00' },
    martes: { abre: '09:00', cierra: '18:00' },
    miercoles: { abre: '09:00', cierra: '18:00' },
    jueves: { abre: '09:00', cierra: '18:00' },
    viernes: { abre: '09:00', cierra: '18:00' },
    sabado: null,
    domingo: null,
  };
}

async function validar(datos: Record<string, unknown>) {
  return validate(plainToInstance(ActualizarHorarioDto, datos), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

describe('ActualizarHorarioDto', () => {
  it('acepta los 7 días con días de descanso en null', async () => {
    const errores = await validar(horarioValido());
    expect(errores).toHaveLength(0);
  });

  it('acepta un horario con los 7 días de descanso', async () => {
    const errores = await validar({
      lunes: null,
      martes: null,
      miercoles: null,
      jueves: null,
      viernes: null,
      sabado: null,
      domingo: null,
    });
    expect(errores).toHaveLength(0);
  });

  it('rechaza un horario al que le falta un día e indica el día', async () => {
    const datos = horarioValido();
    delete (datos as Partial<typeof datos>).domingo;

    const errores = await validar(datos);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('domingo');
    expect(errores[0].constraints?.isNotEmpty).toContain('domingo');
  });

  it('rechaza una hora con formato inválido e indica el día', async () => {
    const datos = horarioValido();
    datos.lunes = { abre: '9:00', cierra: '18:00' };

    const errores = await validar(datos);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('lunes');
    expect(errores[0].constraints?.esHorarioDiaValido).toContain('lunes');
  });

  it('rechaza un cierre igual o anterior a la apertura e indica el día', async () => {
    const datos = horarioValido();
    datos.martes = { abre: '18:00', cierra: '09:00' };

    const errores = await validar(datos);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('martes');
    expect(errores[0].constraints?.esHorarioDiaValido).toContain('martes');

    const iguales = horarioValido();
    iguales.miercoles = { abre: '09:00', cierra: '09:00' };
    const erroresIguales = await validar(iguales);
    expect(erroresIguales).toHaveLength(1);
    expect(erroresIguales[0].property).toBe('miercoles');
  });

  it('rechaza propiedades adicionales dentro de un día', async () => {
    const datos = horarioValido();
    datos.jueves = {
      abre: '09:00',
      cierra: '18:00',
      descanso: false,
    };

    const errores = await validar(datos);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('jueves');
  });
});
