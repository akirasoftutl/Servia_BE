#!/usr/bin/env node
// Preparación: npm run build
// Prueba (solo lectura): node scripts/migrar-direcciones.mjs
// Escritura explícita: node scripts/migrar-direcciones.mjs --aplicar
// Usa la configuración FIREBASE_* del proceso, sin cargar archivos .env.
import { pathToFileURL } from 'node:url';

function cambioPara(datos) {
  if (typeof datos.direccion !== 'string') return { estado: 'omitido' };
  // Nunca sobrescribir un texto diferente que también deba conservarse.
  if (
    datos.direccionTexto != null &&
    datos.direccionTexto !== datos.direccion
  ) {
    return { estado: 'conflicto' };
  }
  return {
    estado: 'pendiente',
    cambio: { direccionTexto: datos.direccion, direccion: null },
  };
}

export async function migrarDirecciones(
  db,
  { aplicar = false, informar = console.log } = {},
) {
  const documentos = await db.collection('negocios').get();
  const resumen = { pendientes: 0, aplicados: 0, omitidos: 0, conflictos: 0 };
  for (const documento of documentos.docs) {
    const previsto = cambioPara(documento.data());
    if (previsto.estado === 'omitido') {
      resumen.omitidos++;
      continue;
    }
    if (previsto.estado === 'conflicto') {
      resumen.conflictos++;
      informar(
        `Conflicto en ${documento.id}: se conservan ambos valores sin escribir.`,
      );
      continue;
    }
    if (!aplicar) {
      resumen.pendientes++;
      informar(
        `Prueba: se movería la dirección de ${documento.id} a direccionTexto.`,
      );
      continue;
    }
    // Releer dentro de la transacción evita pisar una edición concurrente.
    const resultado = await db.runTransaction(async (transaccion) => {
      const actual = await transaccion.get(documento.ref);
      if (!actual.exists) return 'omitido';
      const propuesta = cambioPara(actual.data());
      if (propuesta.cambio) transaccion.update(documento.ref, propuesta.cambio);
      return propuesta.estado;
    });
    if (resultado === 'pendiente') resumen.aplicados++;
    else if (resultado === 'conflicto') resumen.conflictos++;
    else resumen.omitidos++;
  }
  informar(JSON.stringify(resumen));
  return resumen;
}

export async function ejecutar(args, crearContexto) {
  if (args.some((arg) => arg !== '--aplicar')) {
    throw new Error(
      'Argumento no permitido. Use solo --aplicar para escribir; sin argumentos es modo de prueba.',
    );
  }
  const contexto = await crearContexto();
  try {
    return await migrarDirecciones(contexto.db, {
      aplicar: args.includes('--aplicar'),
    });
  } finally {
    await contexto.cerrar();
  }
}

async function crearContextoFirebase() {
  const { Module } = await import('@nestjs/common');
  const { NestFactory } = await import('@nestjs/core');
  const { ConfigService } = await import('@nestjs/config');
  const { FirebaseService } =
    await import('../dist/comun/firebase/firebase.service.js');
  // Contexto mínimo: no inicia la API ni los sembradores del catálogo.
  class ContextoMigracion {}
  Module({
    providers: [
      {
        provide: ConfigService,
        useValue: new ConfigService({
          firebase: {
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
          },
        }),
      },
      FirebaseService,
    ],
  })(ContextoMigracion);
  const app = await NestFactory.createApplicationContext(ContextoMigracion, {
    logger: false,
  });
  try {
    return {
      db: app.get(FirebaseService).firestore(),
      cerrar: () => app.close(),
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  ejecutar(process.argv.slice(2), crearContextoFirebase).catch((error) => {
    console.error(`No se pudo migrar: ${error.message}`);
    process.exitCode = 1;
  });
}
