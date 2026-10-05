import { Test } from '@nestjs/testing';
import { FirebaseService } from '../comun/firebase/firebase.service.js';
import { SaludController } from './salud.controller.js';

describe('SaludController', () => {
  async function crear(configurado: boolean) {
    const modulo = await Test.createTestingModule({
      controllers: [SaludController],
      providers: [{ provide: FirebaseService, useValue: { configurado } }],
    }).compile();
    return modulo.get(SaludController);
  }

  it('responde ok con la hora actual', async () => {
    const salud = (await crear(true)).revisar();
    expect(salud.estado).toBe('ok');
    expect(new Date(salud.hora).getTime()).not.toBeNaN();
  });

  it('indica si Firebase está configurado', async () => {
    expect((await crear(true)).revisar().firebase).toBe(true);
    expect((await crear(false)).revisar().firebase).toBe(false);
  });
});
