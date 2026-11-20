import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { TipoCuenta } from '../src/comun/auth/usuario-autenticado.js';

/**
 * Utilidades para las pruebas e2e contra los emuladores de Firebase.
 *
 * `firebase emulators:exec` publica FIREBASE_AUTH_EMULATOR_HOST y
 * FIRESTORE_EMULATOR_HOST. Si no existen, las pruebas que usan el emulador se
 * omiten y la suite unitaria sigue funcionando sin Java.
 */
const PROYECTO = process.env.GCLOUD_PROJECT ?? 'demo-servia';
const HOST_AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const HOST_FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST;

export const hayEmulador = Boolean(HOST_AUTH && HOST_FIRESTORE);

function hostAuth(): string {
  if (!HOST_AUTH) {
    throw new Error('Falta FIREBASE_AUTH_EMULATOR_HOST.');
  }
  return HOST_AUTH;
}

function hostFirestore(): string {
  if (!HOST_FIRESTORE) {
    throw new Error('Falta FIRESTORE_EMULATOR_HOST.');
  }
  return HOST_FIRESTORE;
}

/** Obtiene un ID token del emulador con correo y contraseña. */
export async function iniciarSesion(
  correo: string,
  contrasena: string,
): Promise<string> {
  const respuesta = await fetch(
    `http://${hostAuth()}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=api-key-de-prueba`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: correo,
        password: contrasena,
        returnSecureToken: true,
      }),
    },
  );
  if (!respuesta.ok) {
    throw new Error(
      `No se pudo iniciar sesión en el emulador (${respuesta.status}): ${await respuesta.text()}`,
    );
  }
  const datos = (await respuesta.json()) as { idToken?: string };
  if (!datos.idToken) {
    throw new Error('El emulador no devolvió idToken.');
  }
  return datos.idToken;
}

/** Borra todas las cuentas y documentos del emulador entre pruebas. */
export async function limpiarEmulador(): Promise<void> {
  if (!hayEmulador) {
    return;
  }
  const respuestas = await Promise.all([
    fetch(`http://${hostAuth()}/emulator/v1/projects/${PROYECTO}/accounts`, {
      method: 'DELETE',
    }),
    fetch(
      `http://${hostFirestore()}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`,
      { method: 'DELETE' },
    ),
  ]);
  for (const respuesta of respuestas) {
    if (!respuesta.ok) {
      throw new Error(
        `No se pudo limpiar el emulador (${respuesta.status}): ${await respuesta.text()}`,
      );
    }
  }
}

/** Marca la cuenta como desactivada en Firestore (RN-08). */
export async function desactivarCuenta(uid: string): Promise<void> {
  await getFirestore()
    .collection('usuarios')
    .doc(uid)
    .set(
      { activo: false, actualizadoEn: FieldValue.serverTimestamp() },
      { merge: true },
    );
}

interface DatosCuenta {
  correo: string;
  contrasena: string;
  nombre: string;
  telefono?: string;
}

async function crearCuenta(
  tipo: TipoCuenta,
  datos: DatosCuenta,
): Promise<string> {
  const auth = getAuth();
  const usuario = await auth.createUser({
    email: datos.correo,
    password: datos.contrasena,
    displayName: datos.nombre,
  });
  await auth.setCustomUserClaims(usuario.uid, { tipo });

  const db = getFirestore();
  const telefono = datos.telefono ?? '4771234567';
  const ahora = FieldValue.serverTimestamp();
  await db.collection('usuarios').doc(usuario.uid).set({
    tipo,
    nombre: datos.nombre,
    correo: datos.correo,
    telefono,
    activo: true,
    creadoEn: ahora,
    actualizadoEn: ahora,
  });

  if (tipo === 'negocio') {
    await db.collection('negocios').doc(usuario.uid).set({
      uidDueno: usuario.uid,
      nombre: datos.nombre,
      telefono,
      correoContacto: datos.correo,
      zonaHoraria: 'America/Mexico_City',
      activo: true,
      perfilCompleto: false,
      visible: false,
      aceptaReservas: true,
      tieneHorario: false,
      serviciosActivos: 0,
      palabrasClave: [],
      creadoEn: ahora,
      actualizadoEn: ahora,
    });
  }

  return usuario.uid;
}

/** Crea una cuenta de cliente directamente en el emulador. */
export function crearCuentaCliente(datos: DatosCuenta): Promise<string> {
  return crearCuenta('cliente', datos);
}

/** Crea una cuenta de negocio directamente en el emulador. */
export function crearCuentaNegocio(datos: DatosCuenta): Promise<string> {
  return crearCuenta('negocio', datos);
}
