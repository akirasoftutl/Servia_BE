# Servia_BE

API de Servia, hecha con NestJS y Firebase (Authentication, Firestore y Cloud Messaging).

Es la única pieza que escribe en la base de datos y la que aplica las reglas de negocio: cuentas, servicios, horarios, disponibilidad, reservas y avisos. La usan la app del cliente (`Servia_Movil`) y el panel del negocio (`Servia_UI`).

## Parte de Servia

| Repo | Qué es |
|---|---|
| [Servia_BE](https://github.com/akirasoftutl/Servia_BE) | API (NestJS + Firebase) |
| [Servia_UI](https://github.com/akirasoftutl/Servia_UI) | Panel del negocio (PWA con React + Vite) |
| [Servia_Movil](https://github.com/akirasoftutl/Servia_Movil) | App del cliente (Flutter) |
| [Servia_Contexto](https://github.com/akirasoftutl/Servia_Contexto) | Documentación, historias de usuario y contexto del proyecto |

El alcance del MVP, las reglas de negocio y las decisiones del proyecto están en [Servia_Contexto](https://github.com/akirasoftutl/Servia_Contexto).

## Ramas

- `main`: lo entregable. Solo recibe `dev` al cierre de cada sprint.
- `dev`: integración y QA. Es la rama por defecto.
- Una rama por issue (`feature/`, `fix/`, `chore/`, `docs/`) que sale de `dev` y regresa a `dev` con un pull request.

El paso a paso está en la [guía de Git](https://github.com/akirasoftutl/Servia_Contexto/blob/main/docs/flujo-de-trabajo-git.md).

## Cómo correrlo

Necesitas **Node.js 22 o más nuevo** y npm.

```bash
npm install
cp .env.example .env      # llena los valores; ver docs/firebase.md (Servia_BE#20)
npm run start:dev         # http://localhost:3000, se recarga al guardar
```

- **Swagger:** http://localhost:3000/docs. Para probar rutas protegidas, usa *Authorize* con un ID token de Firebase.
- **Salud:** `GET /salud` responde `{ "estado": "ok", "firebase": true|false }`. `firebase` dice si las credenciales están configuradas.
- **Sin credenciales de Firebase** la API arranca igual, pero los endpoints que usan Firebase responden 503.

| Comando | Para qué |
|---|---|
| `npm run start:dev` | Correr en desarrollo con recarga automática |
| `npm run build` y `npm run start:prod` | Compilar y correr la versión compilada |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run test:e2e` | Pruebas de punta a punta (`test/`) |
| `npm run lint` | Revisar el código (oxlint) |
| `npm run format` | Dar formato (Prettier) |

## Integración continua

El workflow de GitHub Actions revisa el código con oxlint, ejecuta las pruebas y compila la API en cada pull request hacia `dev` y `main`, y en cada push a esas ramas. Las pruebas no necesitan credenciales de Firebase. Un PR con un error de lint, una prueba fallida o un build roto queda en rojo.

Para correr las mismas revisiones en local:

```bash
npm ci && npm run lint && npm test && npm run build
```

## Estructura

```
src/
├── main.ts              Arranque: CORS, validación global y Swagger en /docs
├── app.module.ts        Módulos y guard global de autenticación
├── configuracion.ts     Lee las variables de entorno
├── comun/
│   ├── firebase/        FirebaseService: Auth, Firestore y Messaging (único acceso a Firebase)
│   └── auth/            Guard del token de Firebase y decoradores @Publico() y @UsuarioActual()
├── salud/               GET /salud
├── auth/                Registro y sesión (MVP-01, MVP-02, MVP-03)
├── usuarios/            Perfil del cliente (MVP-05)
└── negocios/            Perfil del negocio, servicios y horario (MVP-06 en adelante)
```

**Todas las rutas piden token** (`Authorization: Bearer <ID token de Firebase>`), salvo las marcadas con `@Publico()`. En el handler, el usuario llega con `@UsuarioActual()`: `uid`, `correo` y `tipo` (`cliente` o `negocio`).
