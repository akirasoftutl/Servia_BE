import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { App, cert, initializeApp } from 'firebase-admin/app';
import { Auth, getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import { Messaging, getMessaging } from 'firebase-admin/messaging';
import type { Configuracion } from '../../configuracion.js';

// Único punto de acceso a Firebase. La API es la única pieza que escribe en
// Firestore; las apps cliente nunca lo hacen directamente. Los archivos de
// fotos viven en Supabase Storage (ver SupabaseService).
@Injectable()
export class FirebaseService {
  private readonly logger = new Logger(FirebaseService.name);
  private readonly app?: App;

  constructor(config: ConfigService) {
    const { projectId, clientEmail, privateKey } =
      config.get<Configuracion['firebase']>('firebase') ?? {};
    const authEmulador = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    const firestoreEmulador = process.env.FIRESTORE_EMULATOR_HOST;

    if (authEmulador && firestoreEmulador) {
      // Con los emuladores no se usa llave de servicio. El projectId del
      // emulador manda sobre el del .env para no escribir en el proyecto real.
      this.app = initializeApp({
        projectId:
          process.env.GCLOUD_PROJECT ??
          proyectoDelEmulador() ??
          'demo-servia',
      });
      this.logger.log(
        `Firebase conectado a los emuladores (${authEmulador}, ${firestoreEmulador}).`,
      );
      return;
    }

    if (projectId && clientEmail && privateKey) {
      this.app = initializeApp({
        credential: cert({ projectId, clientEmail, privateKey }),
      });
    } else {
      this.logger.warn(
        'Faltan las variables FIREBASE_* (ver .env.example): la API arranca, pero los endpoints que usan Firebase responderán 503.',
      );
    }
  }

  get configurado(): boolean {
    return this.app !== undefined;
  }

  auth(): Auth {
    return getAuth(this.appConfigurada());
  }

  firestore(): Firestore {
    return getFirestore(this.appConfigurada());
  }

  messaging(): Messaging {
    return getMessaging(this.appConfigurada());
  }

  private appConfigurada(): App {
    if (!this.app) {
      throw new ServiceUnavailableException(
        'Firebase no está configurado en el servidor.',
      );
    }
    return this.app;
  }
}

/** projectId que publica `firebase emulators:exec` en FIREBASE_CONFIG. */
function proyectoDelEmulador(): string | undefined {
  const configuracion = process.env.FIREBASE_CONFIG;
  if (!configuracion) {
    return undefined;
  }
  try {
    const { projectId } = JSON.parse(configuracion) as {
      projectId?: unknown;
    };
    return typeof projectId === 'string' && projectId.length > 0
      ? projectId
      : undefined;
  } catch {
    return undefined;
  }
}
