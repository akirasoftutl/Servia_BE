# Firebase en Servia

Qué hay en el proyecto de Firebase y cómo conectar cada repo. Aquí **no** van secretos: la llave de la cuenta de servicio se comparte por un canal privado y nunca se sube a un repo.

## El proyecto

| Dato | Valor |
|---|---|
| Nombre | Servia |
| ID del proyecto | `servia-akirasoft` |
| Número del proyecto (ID del remitente de FCM) | `233165998391` |
| Plan | Spark (gratuito) |
| Consola | https://console.firebase.google.com/project/servia-akirasoft |

Google Analytics y Gemini están apagados.

## Qué está activo

| Servicio | Cómo quedó |
|---|---|
| **Authentication** | Proveedor de correo y contraseña. |
| **Firestore** | Base `(default)`, edición Standard, ubicación `nam5 (United States)`. La ubicación ya no se puede cambiar. |
| **Reglas de Firestore** | Modo producción: niegan toda lectura y escritura desde las apps. Solo la API escribe y lee, con la cuenta de servicio (el Admin SDK no pasa por las reglas). |
| **Cloud Messaging** | API v1 habilitada. Hay un par de claves para push web (clave VAPID). |
| **Copias de seguridad** | No hay. Piden el plan Blaze de pago. |

### Apps registradas

| App | Plataforma | Identificador |
|---|---|---|
| Servia Panel (PWA) | Web | App ID `1:233165998391:web:ea0a9f4c2d0b1bae2172b2` |
| Servia Cliente (Android) | Android | Paquete `com.akirasoft.servia` |

iOS no está registrada. Se agrega solo si alguien del equipo va a probar en iPhone.

## Servia_BE (esta API)

La API usa una **cuenta de servicio**. Su llave es un archivo JSON que da acceso total al proyecto, así que:

- La genera el Product Owner en *Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada*.
- Se comparte por un canal privado, nunca por un repo, issue o chat de grupo.
- Si se filtra, se borra esa llave en Google Cloud (*IAM → Cuentas de servicio*) y se genera otra.

Del JSON se copian tres campos a tu `.env`:

| Variable en `.env` | Campo del JSON |
|---|---|
| `FIREBASE_PROJECT_ID` | `project_id` (es `servia-akirasoft`) |
| `FIREBASE_CLIENT_EMAIL` | `client_email` |
| `FIREBASE_PRIVATE_KEY` | `private_key`, en una sola línea, entre comillas y con los `\n` tal cual |

Las fotos de los negocios **no** se guardan en Firebase: viven en Supabase Storage. Ver `docs/supabase.md`.

Para comprobarlo, corre `npm run start:dev` y abre http://localhost:3000/salud: debe responder `"firebase": true`.

El tipo de cuenta (`cliente` o `negocio`) viaja en el token como *custom claim* `tipo`. Lo pone la API al registrar la cuenta (MVP-01 y MVP-02); el guard lo lee y lo deja en `@UsuarioActual()`.

## Servia_UI (panel del negocio)

La configuración de una app web **no es secreta**: viaja en el código que descarga el navegador. Aun así, la API key y la clave VAPID no se escriben en los repos para no disparar alertas de llaves expuestas.

Tu `.env` queda así:

| Variable | Valor o de dónde sale |
|---|---|
| `VITE_FIREBASE_API_KEY` | *Configuración del proyecto → General → Tus apps → Servia Panel (PWA)*, campo `apiKey` |
| `VITE_FIREBASE_AUTH_DOMAIN` | `servia-akirasoft.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | `servia-akirasoft` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `233165998391` |
| `VITE_FIREBASE_APP_ID` | `1:233165998391:web:ea0a9f4c2d0b1bae2172b2` |
| `VITE_FIREBASE_VAPID_KEY` | *Configuración del proyecto → Cloud Messaging → Certificados push web*, el par de claves |

Para comprobarlo, corre `npm run dev`: la consola del navegador ya no avisa que faltan las variables `VITE_FIREBASE_*`.

## Servia_Movil (app del cliente)

La app Flutter se conecta con [FlutterFire CLI](https://firebase.google.com/docs/flutter/setup), que genera `lib/firebase_options.dart` y `android/app/google-services.json`:

```bash
dart pub global activate flutterfire_cli
firebase login
flutterfire configure --project=servia-akirasoft --platforms=android
```

Al preguntar por la app Android, elige la que ya existe (`com.akirasoft.servia`) en lugar de crear otra. Esos dos archivos tampoco son secretos y sí se suben al repo, para que todos usen la misma configuración.

## Acceso a la consola

Los cuatro integrantes entran con su cuenta de Google. Para dar acceso: *Configuración del proyecto → Usuarios y permisos → Agregar miembro*, con rol **Editor**. Solo el Product Owner es **Propietario**.
