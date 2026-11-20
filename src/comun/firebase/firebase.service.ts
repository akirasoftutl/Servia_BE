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
