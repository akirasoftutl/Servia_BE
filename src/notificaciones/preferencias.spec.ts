import { describe, it, expect, vi } from 'vitest';
import { FirestoreEnMemoria } from '../../test/firestore-en-memoria.js';
import type { FirebaseService } from '../comun/firebase/firebase.service.js';
import { NotificacionesService } from './notificaciones.service.js';

function preparar() {
  const db = new FirestoreEnMemoria();
  const enviar = vi.fn().mockResolvedValue({ responses: [] });
  const servicio = new NotificacionesService({
    firestore: () => db,
    messaging: () => ({ sendEachForMulticast: enviar }),
  } as unknown as FirebaseService);
  return { db, enviar, servicio };
}
const negocio = { uid: 'n1', tipo: 'negocio' as const };
describe('Preferencias push HU-N109', () => {
  it('ambas activadas por defecto', async () => {
    const { servicio } = preparar();
    expect(await servicio.obtenerPreferencias(negocio)).toEqual({
      nuevaSolicitud: true,
      reservaCancelada: true,
      recordatorioCita: true,
    });
  });
  it('persiste y aísla las cuentas RN-46', async () => {
    const { servicio } = preparar();
    const valores = {
      nuevaSolicitud: false,
      reservaCancelada: true,
      recordatorioCita: false,
    };
    expect(await servicio.guardarPreferencias(negocio, valores)).toEqual(
      valores,
    );
    expect(await servicio.obtenerPreferencias(negocio)).toEqual(valores);
    expect(
      await servicio.obtenerPreferencias({ uid: 'n2', tipo: 'negocio' }),
    ).toEqual({
      nuevaSolicitud: true,
      reservaCancelada: true,
      recordatorioCita: true,
    });
  });
  it('un PUT sin recordatorioCita conserva lo guardado (BE#112)', async () => {
    const { servicio } = preparar();
    await servicio.guardarPreferencias(negocio, {
      nuevaSolicitud: true,
      reservaCancelada: true,
      recordatorioCita: false,
    });
    expect(
      await servicio.guardarPreferencias(negocio, {
        nuevaSolicitud: false,
        reservaCancelada: true,
      }),
    ).toEqual({
      nuevaSolicitud: false,
      reservaCancelada: true,
      recordatorioCita: false,
    });
    expect((await servicio.obtenerPreferencias(negocio)).recordatorioCita).toBe(
      false,
    );
  });
  it('un PUT sin recordatorioCita y sin nada guardado lo deja activado', async () => {
    const { servicio } = preparar();
    expect(
      await servicio.guardarPreferencias(negocio, {
        nuevaSolicitud: true,
        reservaCancelada: false,
      }),
    ).toEqual({
      nuevaSolicitud: true,
      reservaCancelada: false,
      recordatorioCita: true,
    });
  });
  it.each([
    'NUEVA_SOLICITUD',
    'RESERVA_CANCELADA_CLIENTE',
    'RECORDATORIO_CITA_NEGOCIO',
  ])(
    'apagar %s conserva bandeja y no altera otros tipos ni cuentas',
    async (tipo) => {
      const { db, enviar, servicio } = preparar();
      for (const uid of ['n1', 'n2'])
        db.sembrar(`usuarios/${uid}/tokens/t1`, {
          token: uid,
          activo: true,
          plataforma: 'web',
        });
      await servicio.guardarPreferencias(negocio, {
        nuevaSolicitud: tipo !== 'NUEVA_SOLICITUD',
        reservaCancelada: tipo !== 'RESERVA_CANCELADA_CLIENTE',
        recordatorioCita: tipo !== 'RECORDATORIO_CITA_NEGOCIO',
      });
      const datos = { uid: 'n1', tipo, titulo: 'Aviso', cuerpo: 'Cuerpo' };
      await servicio.notificar(datos);
      expect(db.documentos('notificaciones').map((d) => d.datos)).toEqual([
        expect.objectContaining(datos),
      ]);
      expect(enviar).not.toHaveBeenCalled();
      await servicio.notificar({
        ...datos,
        tipo:
          tipo === 'NUEVA_SOLICITUD'
            ? 'RESERVA_CANCELADA_CLIENTE'
            : 'NUEVA_SOLICITUD',
      });
      await servicio.notificar({ ...datos, tipo: 'RESERVA_CONFIRMADA' });
      await servicio.notificar({ ...datos, uid: 'n2' });
      expect(enviar).toHaveBeenCalledTimes(3);
    },
  );
});
