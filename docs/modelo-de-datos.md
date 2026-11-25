# Modelo de datos de Firestore

## 1. Objetivo

Este documento define el modelo de datos de Cloud Firestore utilizado por **Servia** durante el MVP.

El modelo debe permitir almacenar y consultar:

- cuentas de clientes y negocios;
- categorías;
- perfiles de negocios;
- servicios;
- horarios y bloqueos;
- reservas;
- notificaciones y tokens de Firebase Cloud Messaging.

La API (`Servia_BE`) es la única pieza autorizada para escribir en Firestore. Las aplicaciones cliente (`Servia_Movil` y `Servia_UI`) se autentican con Firebase Authentication y consumen la API mediante HTTPS.

## 2. Principios del modelo

1. **Firebase Authentication administra las credenciales.** Firestore no almacena contraseñas.
2. **La API es la única escritora.** Las apps no crean, actualizan ni eliminan documentos directamente.
3. **Los identificadores de Firebase Authentication son `uid`.**
4. **Las fechas y horas reales se almacenan como `Timestamp` en UTC.**
5. **Los horarios semanales se expresan como horas locales del negocio** (`HH:mm`). La API convierte las fechas de reserva a UTC.
6. **Una reserva conserva una copia del servicio reservado**, incluyendo nombre, precio y duración, para preservar el historial aunque el servicio cambie posteriormente.
7. **Las reservas `pendiente` y `confirmada` ocupan el horario.** Los demás estados lo liberan (RN-41, D2).
8. **No se permiten traslapes** entre reservas activas del mismo negocio.
9. Una reserva pendiente tiene `venceEn` y expira como máximo dos horas después de su creación, o antes si la cita comienza antes. Al vencer pasa a `rechazada_vencimiento` (RN-58).
10. La duración de una reserva se obtiene del servicio al crearla y se congela en la reserva.

## 3. Estructura de colecciones

```text
usuarios/{uid}
    ├── tokens/{token}
    ├── favoritos/{negocioId}
    └── favoritosServicios/{negocioId}_{servicioId}

categorias/{id}

categoriasServicio/{id}

negocios/{id}
    ├── servicios/{id}
    ├── horario/semana
    └── bloqueos/{id}

reservas/{id}

notificaciones/{id}
```

## 4. `usuarios/{uid}`

Representa el perfil de una cuenta autenticada.

El documento utiliza como ID el mismo `uid` entregado por Firebase Authentication.

### Campos

| Campo | Tipo Firestore | Requerido | Descripción |
|---|---|---:|---|
| `tipo` | string | Sí | `cliente` o `negocio`. Debe coincidir con el custom claim `tipo`. |
| `nombre` | string | Sí | Nombre del cliente. En una cuenta de negocio, el nombre del negocio que se captura al registrarse (MVP-02). |
| `correo` | string | Sí | Correo de la cuenta. La unicidad la administra Firebase Authentication. |
| `telefono` | string | Sí | Teléfono de contacto (MVP-01, MVP-02). |
| `activo` | boolean | Sí | Indica si la cuenta puede utilizar el sistema. Al desactivarla, la API también deshabilita al usuario en Firebase Authentication para que no pueda iniciar sesión (RN-08, MVP-03). |
| `eliminandoEn` | timestamp | No | Marca temporal que escribe `DELETE /usuarios/yo` cuando el cliente pide eliminar su cuenta (HU-C14, T18, BE#116). Mientras exista, la cuenta no puede crear reservas ni usar el perfil. Se quita si falla Authentication (la cuenta sigue intacta); el documento se borra al terminar la limpieza y, si esta falla, se conserva con la marca como rastro. |
| `foto` | map `{ id, url }` | No | Foto de perfil del cliente (HU-C11, T18). `id` es un UUID y `url` la dirección pública y estable en Supabase Storage (nunca la ruta interna). Ausente si no hay foto; solo clientes, una por cliente. La escribe solo la API (`POST` y `DELETE /usuarios/yo/foto`) y solo la ve el propio cliente en `GET /usuarios/yo`; el archivo está en `clientes/{uid}/{id}.{jpg\|png\|webp}` del bucket (`docs/supabase.md`). |
| `creadoEn` | timestamp | Sí | Fecha de creación en UTC. |
| `actualizadoEn` | timestamp | Sí | Última actualización en UTC. |

### Ejemplo

```json
{
  "tipo": "cliente",
  "nombre": "Juan Pérez",
  "correo": "juan@example.com",
  "telefono": "4771234567",
  "activo": true,
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp"
}
```

### Reglas

- No almacenar `password`.
- El `uid` de Firebase Authentication es la identidad de la cuenta.
- `foto`: al reemplazarla o quitarla la API borra el archivo anterior de Supabase. Al eliminar la cuenta del cliente (Servia_BE#116) también se borra el archivo (`FotoPerfilService.borrarArchivo`); ningún dato de `foto` se expone en las rutas del negocio (reservas, clientes).
- La API valida el custom claim `tipo` para proteger endpoints específicos de cliente o negocio.
- Un usuario no puede modificar directamente su documento desde las aplicaciones.

### Autenticación con Google (cliente y negocio)

Una cuenta de Google ya existe en Firebase Authentication cuando llega a la API, pero no tiene `usuarios/{uid}` ni claim `tipo`. Cada app llama a su ruta tras iniciar sesión; ambas son idempotentes, toman nombre y correo solo del ID token verificado (nunca del cuerpo) y exigen `firebase.sign_in_provider = google.com`.

- `POST /auth/google` (app de clientes): crea `usuarios/{uid}` con `tipo: cliente` y el claim. Si la cuenta es de negocio, 403.
- `POST /auth/google/negocio` (panel del negocio, sin cuerpo): responde 200 con `RespuestaYoDto` más `nuevaCuenta`.
  - Primera vez (`nuevaCuenta: true`): en una transacción crea `usuarios/{uid}` con `tipo: negocio` y `negocios/{uid}` con los mismos valores iniciales que el registro con contraseña (`perfilCompleto: false`, `visible: false`, `telefono: ''`, `zonaHoraria` y demás), con el nombre de la cuenta de Google como nombre provisional del negocio («Mi negocio» si no trae uno). Después fija el claim `tipo: negocio`.
  - Cuenta de negocio existente (`nuevaCuenta: false`): devuelve el mismo perfil sin escribir ni pisar datos; solo repara el claim si el token no lo trae.
  - 403 con mensaje en español si el proveedor no es Google, falta el correo o no está verificado, la cuenta ya es de cliente («Esta cuenta ya está registrada como cliente. Usa otro correo para tu negocio.») o está desactivada (RN-08). 401 sin token válido.

### Eliminar la cuenta del cliente (HU-C14, T18, Servia_BE#116)

`DELETE /usuarios/yo` (solo clientes, sin cuerpo; el `uid` sale del token, RN-04) responde 204. Política confirmada por el PO: **solo se puede si el cliente no tiene reservas por atender**.

**Qué lo impide (409, no cambia nada).** Una reserva con `clienteUid` igual al del token, `inicio` futuro y estado efectivo `pendiente` (no vencida) o `confirmada` (`estadoEfectivo`, RN-57 a RN-59: una Pendiente con `venceEn` pasado cuenta como Rechazada por vencimiento aunque la tarea programada no haya corrido). No impiden la baja: Rechazada, Rechazada por vencimiento, Cancelada, Completada ni una Confirmada cuya cita ya empezó. El cuerpo del 409 es `{ statusCode, message, error, total, reservas: [{ id, folio, estado, inicio }] }`, con las más cercanas primero y hasta 10 en `reservas` (`total` es el número real; con más de 10, el mensaje añade «y N más»).

**Orden de la baja** (una petición; Authentication se borra antes de la limpieza, criterio 6 de la issue):

1. Transacción: lee las reservas futuras y el perfil; si ninguna impide la baja, escribe `eliminandoEn` en `usuarios/{uid}`.
2. Borra el usuario de Firebase Authentication. **Si falla** (`auth/user-not-found` cuenta como hecho), responde **503** y, como todavía no se borró nada, **quita `eliminandoEn`**: el perfil, los tokens, los favoritos y lo demás quedan intactos, la cuenta sigue usable (puede crear reservas) y repetir `DELETE /usuarios/yo` es seguro.
3. Limpieza de **mejor esfuerzo**, con la marca `eliminandoEn` puesta mientras dura. Cada paso se intenta aunque otro haya fallado; los fallos se registran con el `uid` (sin datos personales) y la respuesta es **204** igual:
   1. Borra los avisos del propio cliente (`notificaciones` con su `uid`), por lotes de 500.
   2. Cambia el nombre del cliente por «Cliente eliminado» en los avisos que recibió el negocio sobre sus reservas (`NUEVA_SOLICITUD`, `RESERVA_CANCELADA_CLIENTE`, `RESERVA_REPROGRAMADA`; el texto empieza con el nombre). Recorre las reservas del cliente por páginas de 500 y actualiza por lotes.
   3. Borra las subcolecciones de `usuarios/{uid}`: `tokens`, `preferencias`, `limites`, `favoritos`, `favoritosServicios` y las que existan.
   4. Borra la foto en Supabase (`FotoPerfilService.borrarArchivo`). **Si Supabase falla o no está configurado solo se registra en el log y la baja continúa** (lo pide la issue): el archivo queda en el almacenamiento y hay que borrarlo a mano. No retiene el perfil.
   5. Borra `usuarios/{uid}`, **solo si los pasos de Firestore (a, b y c) terminaron**.

**Si la limpieza falla.** No hay reintento: al borrarse el usuario de Authentication su token deja de servir, así que el cliente ya no puede repetir la petición. Puede quedar huérfano, según el paso que falló: sus avisos propios en `notificaciones`, el nombre del cliente en el texto de avisos del negocio, subcolecciones de `usuarios/{uid}` (`tokens`, `preferencias`, `limites`, `favoritos`, `favoritosServicios`) y la foto en Supabase. **Rastro recuperable:** si falló algún paso de Firestore, `usuarios/{uid}` no se borra y sigue con `eliminandoEn` (más su `foto` y su nombre); soporte o un barrido puede buscar los perfiles con `eliminandoEn` (el usuario ya no existe en Authentication), terminar la limpieza a mano y borrar el documento. Mientras tanto la marca impide crear reservas y el negocio ve «Cliente eliminado». Un fallo de Supabase por sí solo no deja ese rastro: el perfil se borra y solo queda el aviso en el log con la ruta del archivo.

**Qué se conserva.** Todas las reservas del cliente, sin cambios. La reserva no copia nombre, teléfono ni correo, solo `clienteUid` (un id que ya no apunta a ningún perfil), así que no hay datos personales que borrar en `reservas`. El negocio ve al cliente como **«Cliente eliminado»** (`telefono` y `correo` en `null`) cuando `usuarios/{uid}` no existe o tiene `eliminandoEn`: detalle y listado de reservas, al completar una reserva y en Clientes e historial. El historial y las estadísticas del negocio no cambian. Los reportes a soporte (`reportes`) y `observaciones` de las reservas **no se tocan**: están por confirmar con el PO.

**Carrera con una reserva nueva.** `ReservasClienteService.crear` lee `usuarios/{uid}` dentro de su transacción y responde 403 si la cuenta tiene `eliminandoEn` o ya no tiene perfil. Como la baja escribe esa marca en una transacción que también leyó las reservas futuras, Firestore serializa las dos: o la reserva se crea antes y la baja responde 409, o la baja marca primero y la reserva se rechaza. La marca se conserva durante toda la limpieza y, si falla Authentication, se quita para que la cuenta siga usable. Quedan fuera (sin datos personales): un favorito o un token de push registrado entre el borrado de las subcolecciones y el del perfil quedaría huérfano bajo un perfil ya borrado.

---

## 5. `usuarios/{uid}/tokens/{token}`

Subcolección para almacenar tokens de Firebase Cloud Messaging asociados con un usuario.

El ID del documento es el **SHA-256 del token en hexadecimal**; el token real se guarda como campo. Así el token no aparece en la ruta del documento y el mismo token produce siempre el mismo id.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `token` | string | Sí | Token FCM. |
| `plataforma` | string | Sí | `android`, `ios` o `web`. |
| `creadoEn` | timestamp | Sí | Fecha en que se registró el token. |
| `actualizadoEn` | timestamp | No | Última actualización o confirmación del token. |
| `activo` | boolean | Sí | Permite desactivar tokens que ya no son válidos. |

### Ejemplo

```json
{
  "token": "fcm-token...",
  "plataforma": "android",
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp",
  "activo": true
}
```

La API utiliza estos documentos para enviar notificaciones push mediante Firebase Cloud Messaging.

### Reglas

- Registrar el mismo token otra vez es idempotente: conserva `creadoEn` y solo refresca `actualizadoEn` (y lo vuelve a activar si estaba inactivo).
- Un token solo pertenece a un usuario a la vez. Si se registra un token que estaba activo en otra cuenta, se marca `activo: false` en la cuenta anterior.
- Al cerrar sesión, la app llama a `DELETE /notificaciones/tokens` y el token queda con `activo: false`.
- Los tokens que FCM rechaza como no registrados o inválidos también se marcan con `activo: false`.
- El push usa `notification { title, body }` para que Android lo muestre con la app cerrada y `data { tipo, reservaId, notificacionId }` para que la app navegue al detalle.
- En los tokens de plataforma `web`, el push del negocio incluye además `webpush.notification.icon: "/pwa-192x192.png"` (MVP-29). Los tokens nativos ignoran esa configuración.

---

## 5.1 `usuarios/{uid}/favoritos/{negocioId}`

Negocios que un cliente guardó como favoritos (HU-C81 a C83, T17, Servia_BE#111). Solo existe en cuentas de cliente. Los favoritos de **servicios** (HU-C84) viven en otra subcolección: ver 5.2.

El ID del documento es el **id del negocio**: así un negocio no se puede guardar dos veces. El `uid` del dueño de la subcolección sale siempre del token de la sesión, nunca del cuerpo ni de la ruta, y cada cliente solo lee y escribe los suyos (RN-46).

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `negocioId` | string | Sí | Id del negocio (igual al ID del documento). |
| `creadoEn` | timestamp | Sí | Cuándo se guardó. Define el orden de la lista (más reciente primero). |

```json
{
  "negocioId": "uidDelNegocio",
  "creadoEn": "Timestamp"
}
```

### Reglas

- `PUT /favoritos/negocios/{negocioId}` crea el documento en una **transacción** que lee el negocio, el favorito y los favoritos guardados. Repetirlo no escribe: no duplica ni cambia `creadoEn`.
- Solo se puede guardar un negocio que existe y es visible (`visible == true` y `activo != false`; RN-08, RN-10, RN-11, T10). Si no, 404 «Negocio no encontrado o no está disponible.» y no se escribe nada. Un id inválido (vacío, con `/`, `.`, `..` o de la forma `__x__`) también da 404 sin tocar Firestore.
- **Tope técnico: 100 favoritos por cliente** (constante `MAX_FAVORITOS_NEGOCIOS` en `src/favoritos/favoritos.constantes.ts`, único lugar donde vive el número). **Es una propuesta de la issue, por confirmar con el PO** (T17). Con el tope alcanzado, guardar uno nuevo responde 409 sin escribir; repetir uno ya guardado sigue dando 204. La transacción evita que altas simultáneas lo superen.
- `GET /favoritos/negocios` lee los favoritos (`orderBy creadoEn DESC`, máximo el tope) y los negocios con un solo `getAll`. Devuelve `id`, `nombre`, `categoriaId`, `fotos` y `aceptaReservas` (la misma forma que `NegocioPublicoDto`; ningún dato privado del negocio) y **omite** los negocios que ya no existen o no son visibles. No borra esos favoritos: si el negocio vuelve a ser visible, reaparece.
- `DELETE /favoritos/negocios/{negocioId}` borra el favorito propio y responde 204 siempre, aunque no existiera o el negocio ya no sea visible.
- Sin índice compuesto nuevo: la consulta ordena por un solo campo dentro de la subcolección. Firestore administra ese índice simple. El emulador no valida índices.
- `firestore.rules` no lista esta subcolección, así que las apps no pueden leerla ni escribirla directamente; solo la API (T3).

---

## 5.2 `usuarios/{uid}/favoritosServicios/{negocioId}_{servicioId}`

Servicios que un cliente guardó como favoritos (HU-C84, T18, Servia_BE#122), sobre los favoritos de negocios (5.1). Solo existe en cuentas de cliente. Es una colección aparte de `favoritos`: los tres endpoints de negocios no cambian. El `uid` sale siempre del token y cada cliente solo lee y escribe los suyos (RN-46).

El ID del documento es `{negocioId}_{servicioId}`: así un servicio no se puede guardar dos veces. Para que dos parejas distintas nunca den el mismo id, la API trata como inválido (404) un `negocioId` con `_` (los ids de negocio son uid de Firebase Auth y no lo llevan). Los dos ids viajan además como campos; la API lee de los campos, no del id.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `negocioId` | string | Sí | Id del negocio dueño del servicio. |
| `servicioId` | string | Sí | Id del servicio (`negocios/{negocioId}/servicios/{servicioId}`). |
| `creadoEn` | timestamp | Sí | Cuándo se guardó. Define el orden de la lista (más reciente primero). |

```json
{
  "negocioId": "uidDelNegocio",
  "servicioId": "idDelServicio",
  "creadoEn": "Timestamp"
}
```

### Reglas

- `PUT /favoritos/servicios/{negocioId}/{servicioId}` crea el documento en una **transacción** que lee el negocio, el servicio, el favorito y los favoritos guardados. Repetirlo no escribe: no duplica ni cambia `creadoEn`.
- Solo se puede guardar un servicio con `activo == true` de un negocio visible (`visible == true` y `activo != false`; RN-08, RN-10, RN-11, RN-16, RN-21, T10). Si no, 404 «Servicio no encontrado o no está disponible.» (el mismo criterio y mensaje de `obtenerDetalleServicioPublico`) y no se escribe nada. Un id inválido (vacío, con `/`, `.`, `..` o de la forma `__x__`) también da 404 sin tocar Firestore.
- **Tope técnico: 100 servicios favoritos por cliente**, aparte del de negocios (constante `MAX_FAVORITOS_SERVICIOS` en `src/favoritos/favoritos.constantes.ts`, único lugar donde vive el número). **Es una propuesta de la issue, por confirmar con el PO** (T18). Con el tope alcanzado, guardar uno nuevo responde 409 «Llegaste al máximo de 100 servicios favoritos. Quita alguno para agregar otro.» sin escribir; repetir uno ya guardado sigue dando 204. La transacción evita que altas simultáneas lo superen.
- `GET /favoritos/servicios` lee los favoritos (`orderBy creadoEn DESC`, máximo el tope) y, en **un solo `getAll`**, los negocios (sin repetir) y los servicios. Devuelve `servicioId`, `nombre`, `precio`, `duracionMin`, `negocioId`, `negocioNombre` y `aceptaReservas` del negocio (horario configurado y reservas sin pausa; la app lo necesita para abrir el detalle). Nunca devuelve datos privados del negocio ni la descripción del servicio. **Omite** los servicios que ya no existen o están inactivos y los de negocios que no existen o no son visibles. No borra esos favoritos: si vuelven a estar disponibles, reaparecen.
- `DELETE /favoritos/servicios/{negocioId}/{servicioId}` borra el favorito propio y responde 204 siempre, aunque no existiera o el servicio ya no esté disponible.
- Sin índice compuesto nuevo: la consulta ordena por un solo campo dentro de la subcolección. Firestore administra ese índice simple. El emulador no valida índices.
- `firestore.rules` no lista esta subcolección, así que las apps no pueden leerla ni escribirla directamente; solo la API (T3).
- **Eliminar la cuenta del cliente** (HU-C14, Servia_BE#116) también borra esta subcolección (`favoritosServicios`), igual que `favoritos` y `tokens`: recorre todas las subcolecciones de `usuarios/{uid}`.

---

## 6. `categorias/{id}`

Catálogo de categorías de negocios.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `nombre` | string | Sí | Nombre visible de la categoría. |
| `orden` | number | Sí | Orden de presentación. |
| `activo` | boolean | Sí | Indica si la categoría está disponible. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |
| `actualizadoEn` | timestamp | No | Última modificación. |

### Ejemplo

```json
{
  "nombre": "Cuidado del Cabello y Barba",
  "orden": 1,
  "activo": true,
  "creadoEn": "Timestamp"
}
```

La categoría se referencia desde `negocios.categoriaId`.

### Catálogo inicial

Sector **Belleza y Bienestar Lifestyle** (D7, aprobado por el PO el 06/10/2026). El catálogo completo, con sus subcategorías, está en `docs/producto.md` de Servia_Contexto. La API carga estos documentos al iniciar si no existen:

| ID | `nombre` | `orden` |
|---|---|---:|
| `cabello-barba` | Cuidado del Cabello y Barba | 1 |
| `estetica-facial-corporal` | Estética Facial y Corporal | 2 |
| `unas-pestanas-cejas` | Uñas, Pestañas y Cejas | 3 |
| `fitness` | Fitness y Acondicionamiento Físico | 4 |
| `maquillaje-imagen` | Maquillaje e Imagen Personal | 5 |

Las categorías de servicio (HU-N28, T18) salen de otro catálogo, `categoriasServicio/{id}` (sección 6.1). **`categorias` no cambia** (D7).

**Pendiente del PO:** decidir si el negocio elige solo la categoría o también una subcategoría. Si elige subcategoría, se agrega `subcategorias` (array de `{ id, nombre }`) a cada categoría y `subcategoriaId` al negocio; el filtro de búsqueda sigue siendo por `categoriaId`.

---

## 6.1 `categoriasServicio/{id}`

Catálogo de categorías para clasificar los **servicios** de un negocio (HU-N28, HU-N31 a HU-N34, T18, Servia_BE#120). Depende de la categoría del negocio de D7: cada categoría de servicio pertenece a una de las 5 de `categorias`, que **no cambia**. Solo la API lee y escribe (T3); `firestore.rules` lo cierra a las apps.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `categoriaId` | string | Sí | ID de la categoría del negocio (`categorias/{id}`) a la que pertenece. |
| `nombre` | string | Sí | Nombre visible. |
| `orden` | number | Sí | Orden de presentación dentro de su categoría del negocio. |
| `activo` | boolean | Sí | Si se puede asignar a un servicio. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |

### Ejemplo

```json
{
  "categoriaId": "cabello-barba",
  "nombre": "Corte de caballero",
  "orden": 1,
  "activo": true,
  "creadoEn": "Timestamp"
}
```

### Catálogo inicial

Propuesta del equipo y de la issue Servia_BE#120, **aprobada por el PO el 24/11/2026** como catálogo de arranque (editable en la base). Vive solo en `CATEGORIAS_SERVICIO_INICIALES` (`src/negocios/categorias-servicio.util.ts`). Se siembra con el mismo mecanismo que `categorias`: la primera vez que se consulta `GET /categorias-servicio` (o al asignar una categoría) si la colección está vacía, y con `src/negocios/scripts/sembrar-categorias.ts`; el sembrado usa `merge`, no pisa los cambios de nombre u orden hechos a mano.

| Categoría del negocio | ID → `nombre` (orden 1, 2, ...) |
|---|---|
| `cabello-barba` | `corte-caballero` Corte de caballero · `corte-dama` Corte y peinado de dama · `barba-afeitado` Barba y afeitado · `color-alaciado` Color y alaciado · `tratamiento-capilar` Tratamientos capilares |
| `estetica-facial-corporal` | `masajes-relajacion` Masajes y relajación · `limpieza-facial` Limpieza y cuidado facial · `depilacion` Depilación · `tratamiento-corporal` Tratamientos corporales |
| `unas-pestanas-cejas` | `manicura-pedicura` Manicura y pedicura · `unas-acrilico-gel` Uñas acrílicas y gel · `cejas` Cejas y microblading · `pestanas` Pestañas |
| `fitness` | `clases-grupales` Clases grupales · `entrenamiento-personal` Entrenamiento personal · `yoga-pilates` Yoga y pilates · `baile-danza` Baile y danza |
| `maquillaje-imagen` | `maquillaje-eventos` Maquillaje para eventos · `peinados-eventos` Peinados para eventos · `asesoria-imagen` Asesoría de imagen · `clases-automaquillaje` Clases de automaquillaje |

### Consulta

`GET /categorias-servicio?categoriaId=<id>` (pública) devuelve `[{ id, nombre, categoriaId, orden }]` de las activas, ordenadas por `orden`; con `categoriaId`, solo las de esa categoría del negocio (404 si no existe); sin él, todas (ordenadas por `orden`, y dentro de un mismo `orden` en el orden que devuelva Firestore). Se consulta por `activo` y se ordena en memoria: **no necesita índice compuesto**.

---

## 7. `negocios/{id}`

Representa el perfil público y operativo de un negocio.

El ID del documento es el **`uid` del dueño**. Así cada cuenta de negocio tiene exactamente un negocio y las reglas comprueban la propiedad sin leer otro documento.

El documento se crea al registrarse (MVP-02) con `nombre`, `telefono`, `perfilCompleto: false` y `visible: false`. El resto se llena al completar el perfil (MVP-06).

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `uidDueno` | string | Sí | UID del dueño. Es igual al ID del documento; se guarda también como campo para las consultas. |
| `nombre` | string | Sí | Nombre comercial. |
| `descripcion` | string | Perfil completo | Descripción del negocio. |
| `categoriaId` | string | Perfil completo | ID de `categorias/{id}` (D7). |
| `telefono` | string | Sí | Teléfono de contacto. |
| `correoContacto` | string | Perfil completo | Correo público del negocio. |
| `direccion` | map | Perfil completo | Dirección por campos: `calle`, `numeroExterior`, `numeroInterior` opcional, `colonia`, `codigoPostal`, `municipio` y `estado`. La dirección en texto sigue cubriendo RN-10 y D8; la API conserva compatibilidad con texto legado. |
| `ubicacion` | map o null | No | Coordenadas numéricas `{ lat, lng }` opcionales (HU-N104); no es GeoPoint ni requisito de perfil completo. Ausente en negocios anteriores: la API devuelve `null`, sin migración. |
| `geohash` | string o null | No | Índice interno HU-C93 de 9 caracteres, calculado a partir de `ubicacion` ya redondeada. No se expone en perfiles ni listados. Ausente en documentos anteriores al relleno. |
| `zonaHoraria` | string | Sí | Zona horaria IANA para interpretar el horario local. Por defecto `America/Mexico_City`, la del sistema. |
| `activo` | boolean | Sí | Indica si el negocio está activo. Si está en `false`, la API responde **403** y no permite registrar nuevos servicios (MVP-07). |
| `perfilCompleto` | boolean | Sí | `true` cuando tiene nombre, descripción, categoría, teléfono, correo de contacto y dirección (RN-10, MVP-06). Sin perfil completo no puede crear servicios (MVP-07). |
| `aceptaReservas` | boolean | Sí | Indica si recibe nuevas solicitudes de reserva. |
| `tieneHorario` | boolean | Sí | Indica si tiene horario configurado. |
| `serviciosActivos` | number | Sí | Cantidad de servicios activos. |
| `visible` | boolean | Sí | `activo && perfilCompleto && serviciosActivos > 0`. Solo los negocios visibles aparecen en la lista y la búsqueda (RN-11, MVP-13). La API lo recalcula cada vez que cambia alguno de esos campos. |
| `palabrasClave` | array<string> | Sí | Palabras normalizadas para búsqueda. |
| `fotos` | map | No | Fotos del negocio: `{ portada: { id, url } \| null, galeria: [{ id, url }] }`. Ver la sección de fotos. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |
| `actualizadoEn` | timestamp | Sí | Última actualización. |

### Ubicación opcional después del MVP (HU-N104)

Amplía solo el detalle del domicilio de T13, fuera de las 29 historias del MVP.
D8 y RN-10 conservan sus requisitos: `ubicacion` no afecta `perfilCompleto`,
`camposFaltantes` ni `visible`. Solo la API escribe en Firestore (T3).

- `GET /lugares/detalle` pide `addressComponents,location` a Places (New), con la llave solo en el servidor. Mapea `location.latitude/longitude` a `ubicacion.lat/lng`; devuelve `null` si no son números finitos. El autocompletar sigue sin coordenadas y ambos comparten sesión y límite de 30 peticiones por minuto por negocio.
- `PUT /negocios/mio`: `{ "ubicacion": { "lat": 21.123456, "lng": -101.678901 } }` guarda un mapa numérico; `{ "ubicacion": null }` borra el pin; omitirlo conserva la ubicación. Si cambian los campos de `direccion` y no se envía `ubicacion`, se guarda `null`; la misma dirección la conserva. Una ubicación explícita tiene prioridad al cambiar la dirección.
- La API exige ambas coordenadas numéricas finitas dentro de México: latitud 14.5–32.8 y longitud −118.5 a −86.5 (también dentro de los rangos globales ±90 y ±180). Valida antes de redondear a 6 decimales. Datos inválidos: 400 en español y ninguna escritura. Guardar no consulta Google; acepta también un pin manual.
- `GET /negocios/mio`, la respuesta del `PUT` y `GET /negocios/{id}` devuelven `ubicacion: { lat, lng } | null`. Un negocio anterior sin campo se lee como `null`, sin escribir ni migrar. Cliente o sin sesión no pueden modificarlo: 403/401 (RN-07). El perfil público desactivado o no visible sigue en 404 (RN-08).
- No incluye negocios cercanos, geohash, pantallas ni rutas.

### Ejemplo

```json
{
  "uidDueno": "firebase-user-uid",
  "nombre": "Salón XYZ",
  "descripcion": "Salón de belleza",
  "categoriaId": "cabello-barba",
  "telefono": "4771234567",
  "correoContacto": "contacto@example.com",
  "direccion": {
    "calle": "Blvd. Adolfo López Mateos",
    "numeroExterior": "123",
    "colonia": "Centro",
    "codigoPostal": "37000",
    "municipio": "León",
    "estado": "Guanajuato"
  },
  "ubicacion": { "lat": 21.123456, "lng": -101.678901 },
  "geohash": "9ez8njrtj",
  "zonaHoraria": "America/Mexico_City",
  "activo": true,
  "perfilCompleto": true,
  "visible": true,
  "aceptaReservas": true,
  "tieneHorario": true,
  "serviciosActivos": 2,
  "palabrasClave": [
    "salon",
    "xyz",
    "corte",
    "cabello"
  ],
  "fotos": {
    "portada": {
      "id": "9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f",
      "url": "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/fotos-negocios/negocios/firebase-user-uid/9f4c2a1e.jpg"
    },
    "galeria": []
  },
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp"
}
```

### Geohash y negocios cercanos (HU-C93, T18)

Función propia en `src/negocios/geohash.util.ts`, sin dependencias nuevas.
`PUT /negocios/mio` escribe `ubicacion` y `geohash` juntos: calcula el hash con
las coordenadas guardadas (6 decimales), lo actualiza al mover el pin y lo deja
`null` al borrar la ubicación o cambiar la dirección sin enviar un pin nuevo.
La misma dirección o una edición sin ubicación conserva el pin y su hash.
El cliente no puede enviar `geohash`. Los perfiles propio, público y la respuesta
del PUT nunca lo exponen. D8 y RN-10 mantienen el perfil completo por dirección
textual; las coordenadas no se vuelven obligatorias para publicar.

`GET /negocios/cercanos?lat=21.123456&lng=-101.678901&radioKm=5` es público.
`lat` y `lng` son obligatorios, numéricos y finitos, con rangos [-90, 90] y
[-180, 180]. `radioKm` es opcional (5 km por omisión), mayor que 0 y hasta 20;
valores vacíos, no numéricos o fuera de rango producen **400 en español**.

La consulta cubre la envolvente esférica con prefijos geohash de precisión
adaptativa (también las celdas vecinas, polos y antimeridiano). Por cada celda
aplica `where('visible', '==', true).orderBy('geohash').startAt(celda).endAt(celda + '~')`.
Une por id, filtra la distancia real con Haversine (Tierra de radio 6371 km),
descarta distancias mayores al radio, ordena antes de redondear y toma 50.
La respuesta es `{ items }`, sin cursor; cada tarjeta conserva los campos de
`NegocioPublicoDto` (`id`, `nombre`, `categoriaId`, `fotos`, `aceptaReservas`) y añade
`ubicacion` (`{ lat, lng }`, o `null` si no es válida) y `distanciaKm` redondeada a un
decimal. Nunca expone `geohash`. El JSON puede representar `1.0` como `1`.

Solo aparecen `visible == true`, activos, con ubicación y geohash válidos
(RN-08, RN-10, RN-11, T10). La pausa de reservas no los oculta: `aceptaReservas`
se calcula con `tieneHorario` y `aceptaReservas`, como en el listado existente.
La ruta fija se declara antes de `GET /negocios/{id}`. Las coordenadas del cliente
solo viven durante el cálculo: no se persisten ni se registran en logs.

#### Relleno de negocios existentes e índice

El script `src/negocios/scripts/rellenar-geohash.ts` recorre páginas de 200
negocios y calcula el hash únicamente cuando hay coordenadas válidas y el hash
está ausente, es `null` o está vacío. Conserva todos los demás campos; omite los
hashes existentes y ubicaciones inválidas o ausentes. Relee cada documento en
una transacción para respetar ediciones concurrentes. Es idempotente: se puede
repetir después de un fallo. El proceso usa únicamente `FirebaseService`, sin
iniciar HTTP, semillas ni tareas programadas; imprime solo el total actualizado.

Para ejecutarlo posteriormente en un entorno autorizado y configurado:

```bash
npm ci
npm run build
npm run rellenar:geohash
```

Para un emulador local, configurar `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`,
`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` y `GCLOUD_PROJECT=demo-servia` antes del
comando. No requiere Google Places ni nuevas credenciales para el emulador.
No ejecutar contra producción sin coordinar el relleno con el despliegue.

El índice compuesto `negocios: visible ASC, geohash ASC` está declarado en
`firestore.indexes.json`. Desplegarlo desde la raíz de Servia_BE con
`firebase deploy --only firestore` y esperar a que quede habilitado antes de
usar la consulta; sin él Firestore de producción rechaza el rango con igualdad.
El relleno y el despliegue real **no se ejecutaron** en la construcción de #121;
las pruebas usan Firestore en memoria, que no verifica disponibilidad de índices.

### `palabrasClave`

Las palabras se almacenan:

- en minúsculas;
- sin acentos;
- sin duplicados;
- derivadas del nombre del negocio y de los nombres de sus servicios activos.

Ejemplo:

```text
"Salón de Belleza López"
```

puede producir:

```text
["salon", "belleza", "lopez"]
```

La búsqueda con `array-contains` no es un motor de búsqueda de texto completo. Para el MVP se limita a coincidencia por palabra normalizada.

### Campos obligatorios

- **Sí:** se guarda desde el registro del negocio.
- **Perfil completo:** puede faltar mientras el negocio completa su perfil, pero sin él `perfilCompleto` es `false` y el negocio no puede publicar servicios. La API le dice qué le falta (MVP-06).

### Acepta reservas

El negocio se muestra como "Acepta reservas" y recibe solicitudes solo si `visible`, `tieneHorario` y `aceptaReservas` son `true` (RN-13, RN-14, RN-25, MVP-12, MVP-13).

### Fotos del negocio

El campo `fotos` guarda la portada y la galería que el panel sube para que los clientes vean el negocio antes de reservar.

```json
{
  "portada": {
    "id": "9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f",
    "url": "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/fotos-negocios/negocios/firebase-user-uid/9f4c2a1e.jpg"
  },
  "galeria": [
    {
      "id": "3b8d6f20-1c4e-4a7b-8d9f-0e1f2a3b4c5d",
      "url": "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/fotos-negocios/negocios/firebase-user-uid/3b8d6f20.png"
    }
  ]
}
```

Reglas:

- `portada` es `null` cuando el negocio no tiene portada; `galeria` es `[]` cuando no tiene fotos. La API siempre devuelve ambas propiedades en `GET /negocios/mio` y `GET /negocios/{id}`.
- La galería admite como máximo 5 fotos. La sexta subida responde **409** y no modifica el documento. El conteo se hace dentro de una transacción para que dos subidas simultáneas no dejen 6.
- Una portada nueva reemplaza la anterior y la API borra el archivo anterior de Supabase Storage.
- Los archivos viven en `negocios/{uid}/{fotoId}.{ext}`, donde `fotoId` es aleatorio y `ext` es `jpg`, `png` o `webp`.
- La API valida el contenido real del archivo por sus primeros bytes (JPEG, PNG o WebP), no por la extensión ni por el `Content-Type`. El tamaño máximo es 5 MB.
- Antes de guardar, la API quita los metadatos EXIF (incluidas las coordenadas GPS) de JPEG, PNG y WebP sin recomprimir la imagen.
- La `url` es pública y estable (no es una URL firmada que caduca). Las aplicaciones solo guardan y muestran `id` y `url`; la ruta interna del bucket no se expone en las respuestas.
- Si Firestore falla después de subir el archivo, la API borra el archivo para no dejar basura.
- Solo la API escribe en el bucket. El bucket es público para lectura por URL y la API lo modifica con la service role key; las aplicaciones nunca suben ni borran archivos. Ver `docs/supabase.md`.

---

## 8. `negocios/{negocioId}/servicios/{servicioId}`

Representa los servicios ofrecidos por un negocio.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `nombre` | string | Sí | Nombre del servicio. |
| `descripcion` | string | Sí | Descripción del servicio (RN-18, MVP-07). |
| `precio` | number | Sí | Precio actual. Debe ser mayor o igual a 0 (RN-19). |
| `duracionMin` | number | Sí | Duración en minutos. Debe ser mayor que 0 (RN-20). |
| `activo` | boolean | Sí | Indica si puede reservarse. |
| `tuvoReservas` | boolean | Sí | Indica si el servicio tiene historial de reservas. |
| `categoriaServicioId` | string \| null | No | ID de `categoriasServicio/{id}` (HU-N28). Los servicios anteriores no lo tienen y la API lo lee como `null`, sin migración. |
| `categoriaPersonalizada` | string \| null | No | Categoría escrita por el negocio (HU-N34), hasta 40 caracteres, recortada. Excluyente con `categoriaServicioId`. No entra en ningún filtro ni en `palabrasClave`. |
| `imagenes` | array | No | Imágenes del servicio: `[{ id, url }]`, en orden de subida, hasta 3 (HU-N27, T18, BE#114). Los servicios anteriores no tienen el campo y la API los lee como `[]`, sin migración. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |
| `actualizadoEn` | timestamp | Sí | Última actualización. |

### Ejemplo

```json
{
  "nombre": "Corte de cabello",
  "descripcion": "Corte para caballero",
  "precio": 150,
  "duracionMin": 60,
  "activo": true,
  "tuvoReservas": false,
  "categoriaServicioId": "corte-caballero",
  "categoriaPersonalizada": null,
  "imagenes": [
    {
      "id": "9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f",
      "url": "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/fotos-negocios/negocios/firebase-user-uid/servicios/srv_123abc/9f4c2a1e-7b3d-4c8a-9e2f-1a2b3c4d5e6f.jpg"
    }
  ],
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp"
}
```

### Reglas

- Un servicio pertenece a exactamente un negocio por su ruta.
- Solo se puede registrar un servicio nuevo si el negocio tiene `activo: true`. Si el negocio está desactivado, la API responde **403** y no crea el servicio (MVP-07).
- Si falta el nombre o la descripción, la API responde **400** (RN-18); si el precio es negativo, **400** (RN-19); si la duración es 0 o negativa, **400** (RN-20). Un precio de `0` sí se acepta (RN-19).
- Las respuestas **400** de validación incluyen `camposConError` con los nombres de los campos que fallaron, además del arreglo `message` con el detalle.
- Si el perfil del negocio está incompleto, la API responde **409** con `camposFaltantes` y no crea el servicio (RN-10).
- Un servicio inactivo no puede utilizarse para crear nuevas reservas.
- Un servicio solo se elimina si `tuvoReservas` es `false`. Si ya tuvo reservas, no se puede eliminar: se desactiva para conservar el historial (D6, RN-23, RN-24).
- Al activar, desactivar o eliminar un servicio, la API actualiza `serviciosActivos`, `visible` y `palabrasClave` del negocio (MVP-09).
- `precio` y `duracionMin` se copian a la reserva al momento de crearla.

### Imágenes del servicio (HU-N27, HU-C32, T18, BE#114)

- `imagenes` guarda `{ id, url }` por imagen: la URL pública y estable de Supabase Storage, nunca la ruta interna (igual que `fotos` del negocio). El archivo vive en `negocios/{uid}/servicios/{servicioId}/{imagenId}.{ext}` (`jpg`, `png` o `webp`), en el mismo bucket. Solo la API escribe (T3).
- **Tope: 3 imágenes por servicio.** Es una propuesta de la issue, **por confirmar con el PO** (constante `MAX_IMAGENES_SERVICIO` en `src/negocios/imagenes-servicio.util.ts`, único lugar donde vive el número). La cuarta responde **409** y no escribe nada, ni en Firestore ni en Supabase. El conteo se hace dentro de una transacción sobre el documento del servicio, así que subidas simultáneas no pueden dejar 4; si pierde la carrera, el archivo recién subido se borra.
- Mismo mecanismo y validaciones que las fotos del negocio: contenido real JPEG, PNG o WebP, hasta 5 MB, sin metadatos EXIF (400 y 413).
- Subir (`POST /negocios/mio/servicios/{servicioId}/imagenes`) y quitar (`DELETE .../imagenes/{imagenId}`) son solo de cuentas de negocio (RN-07), con negocio activo (RN-08). El servicio se busca bajo el negocio del token: uno de otro negocio responde 404 (RN-15). **Un servicio inactivo también admite imágenes** (propuesta, por confirmar con el PO).
- Quitar una imagen borra el archivo. **Eliminar el servicio** (solo si nunca tuvo reservas, D6, RN-23) borra también todos sus archivos; con reservas sigue respondiendo 409 y no toca nada. **Desactivarlo** no borra nada (RN-24). Si el servicio tiene imágenes y Supabase no está configurado, eliminarlo responde 503 sin borrar nada, para no dejar archivos sin dueño.
- Se devuelven como `imagenes: [{ id, url }]` en `GET /negocios/mio/servicios`, `GET /negocios/mio/servicios/{id}` (y las respuestas de editar y cambiar el estado), `GET /negocios/{id}/servicios` y `GET /negocios/{id}/servicios/{servicioId}`; `[]` si no hay. Es un campo nuevo aditivo: no cambia ni quita ninguno anterior. Las rutas públicas siguen mostrando solo servicios activos de negocios visibles (RN-11, RN-16, RN-21).
- La reserva guarda su propia copia congelada del servicio (nombre, precio y duración, D6) y **no** incluye ni lee las imágenes: subir, quitar o eliminar imágenes no cambia ninguna reserva.

### Categoría del servicio (HU-N28, HU-N31 a HU-N34, T18, BE#120)

- **Opcional.** Un servicio sin categoría sigue siendo válido y reservable; los anteriores se leen con `null` en los dos campos, sin migración (propuesta de la issue, confirmada por el PO).
- `POST /negocios/mio/servicios` y `PUT /negocios/mio/servicios/{id}` aceptan `categoriaServicioId` (id del catálogo o `null`) y `categoriaPersonalizada` (texto de hasta 40 caracteres sin espacios al inicio ni al final, o `null`). En el PUT, **ausente = no cambia; `null` = la quita**. PUT usa `update` sobre el servicio: conserva `imagenes`, `tuvoReservas` y todo lo no enviado.
- **400** en español si el `categoriaServicioId` no existe o está inactivo, si **no pertenece a la categoría del negocio** (`negocios/{uid}.categoriaId`, la de D7), si el texto pasa de 40 caracteres o es solo espacios, o si el servicio quedaría con las dos a la vez (son excluyentes). Cambiar de una a otra exige quitar la anterior en la misma petición (`{ "categoriaServicioId": "x", "categoriaPersonalizada": null }`). Nada se escribe si falla.
- Solo el negocio dueño (RN-15): un servicio de otro negocio responde 404. La categoría solo se revalida cuando se envía el `categoriaServicioId`; guardar otros campos no la revisa.
- Se devuelven `categoriaServicio: { id, nombre } | null` y `categoriaPersonalizada: string | null` en `GET /negocios/mio/servicios`, `GET /negocios/mio/servicios/{id}` (y las respuestas de crear, editar y cambiar el estado), `GET /negocios/{id}/servicios` y `GET /negocios/{id}/servicios/{servicioId}`. El **nombre sale del catálogo al leer**, no se copia al servicio (renombrar la categoría se ve en todos). Son campos nuevos aditivos. Las rutas públicas siguen mostrando solo servicios activos de negocios visibles (RN-11, RN-16, RN-21).
- **Si el negocio cambia su categoría** (`PUT /negocios/mio`): la API, en el mismo lote que guarda el perfil, deja `categoriaServicioId: null` en todos sus servicios y conserva `categoriaPersonalizada` (propuesta de la issue, confirmada por el PO; la alternativa era bloquear el cambio).
- **No cambia la búsqueda global** (`palabrasClave`, MVP-14) ni `GET /negocios`: ninguna categoría de servicio entra en un filtro. `GET /categorias` tampoco cambia.
- La reserva guarda su copia congelada del servicio (nombre, precio y duración, D6) y **no** incluye la categoría: la issue no pide congelarla. **Por confirmar con el PO** si debe copiarse a la reserva.

---

## 9. `negocios/{negocioId}/horario/semana`

Documento único que contiene el horario semanal del negocio.

### Estructura

```json
{
  "lunes": {
    "abre": "09:00",
    "cierra": "18:00"
  },
  "martes": {
    "abre": "09:00",
    "cierra": "18:00"
  },
  "miercoles": {
    "abre": "09:00",
    "cierra": "18:00"
  },
  "jueves": {
    "abre": "09:00",
    "cierra": "18:00"
  },
  "viernes": {
    "abre": "09:00",
    "cierra": "18:00"
  },
  "sabado": null,
  "domingo": null,
  "actualizadoEn": "Timestamp"
}
```

### Reglas

- `null` representa día de descanso.
- `abre` y `cierra` utilizan formato `HH:mm`.
- El horario representa la hora local del negocio.
- La API debe comprobar que una reserva esté completamente dentro del horario.
- El horario por sí solo no determina disponibilidad: también se deben considerar reservas y bloqueos.

---

## 10. `negocios/{negocioId}/bloqueos/{bloqueoId}`

Representa períodos en los que el negocio no acepta reservas.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `inicio` | timestamp | Sí | Inicio del bloqueo en UTC. |
| `fin` | timestamp | Sí | Fin del bloqueo en UTC. |
| `motivo` | string | No | Motivo del bloqueo. |
| `activo` | boolean | Sí | Indica si el bloqueo está vigente. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |
| `actualizadoEn` | timestamp | No | Última actualización. |

### Ejemplo

```json
{
  "inicio": "Timestamp",
  "fin": "Timestamp",
  "motivo": "Vacaciones",
  "activo": true,
  "creadoEn": "Timestamp"
}
```

Una reserva no puede traslapar un bloqueo activo.

---

## 11. `reservas/{id}`

Es la colección central del flujo de reservas.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `folio` | string | Sí | Identificador corto que se le muestra al cliente. Lo genera la API: `SRV-` y 6 caracteres en mayúsculas, sin `0`, `O`, `1` ni `I` para que no se confundan (por ejemplo `SRV-7KQ2MX`). Se comprueba que no exista dentro de la misma transacción que crea la reserva. |
| `clienteUid` | string | Sí | UID del cliente que solicita la reserva. Si el cliente elimina su cuenta (HU-C14) la reserva se conserva con este UID, que ya no apunta a ningún perfil: el negocio ve «Cliente eliminado». |
| `negocioId` | string | Sí | ID del negocio. |
| `servicio` | map | Sí | Snapshot del servicio reservado. |
| `inicio` | timestamp | Sí | Inicio de la cita en UTC. |
| `fin` | timestamp | Sí | Fin de la cita en UTC. |
| `estado` | string | Sí | `pendiente`, `confirmada`, `rechazada`, `rechazada_vencimiento`, `cancelada` o `completada` (RN-48). |
| `observaciones` | string | No | Observaciones del cliente. |
| `motivo` | string | No | Motivo del rechazo o de la cancelación por el negocio. Obligatorio en esos dos casos (MVP-24, MVP-26). |
| `venceEn` | timestamp | Sí | Momento máximo en que una reserva pendiente puede ser aceptada. |
| `creadaEn` | timestamp | Sí | Fecha de creación. |
| `actualizadaEn` | timestamp | Sí | Última actualización. |
| `reprogramadaEn` | timestamp | No | Última reprogramación hecha por el cliente (HU-C71 a HU-C73). No se escribe al crear ni al cancelar. |
| `recordatorioEnviadoEn` | timestamp | No | Momento en que la tarea programada marcó la reserva para mandar el recordatorio de la cita (HU-C79, HU-N72, BE#112). Se escribe una sola vez, en la misma transacción que decide mandarlo y antes de crear los avisos. Reprogramar la reserva (BE#117) lo borra, así que al confirmarse de nuevo se recuerda para la nueva hora. No se escribe al crear, aceptar ni cancelar. |
| `completadaEn` | timestamp | No | Momento en que el negocio marcó la reserva como `completada` (MVP-27, `PATCH /reservas/negocio/{id}/completar`). Solo existe en las Completadas, y `GET /negocios/destacados` (HU-C26, BE#118) lo usa para contar las de los últimos 30 días. Las Completadas anteriores a este campo no cuentan para los destacados. |
| `canceladaPor` | string | No | `cliente` o `negocio`, cuando aplique. |
| `canceladaEn` | timestamp | No | Fecha de cancelación. |

### Negocios destacados (HU-C26, BE#118)

`GET /negocios/destacados` (pública, sin token, `{ items }` con la forma de `NegocioPublicoDto` de `GET /negocios`, sin paginación). Fórmula **confirmada por el PO el 24/11/2026 (T19)**. Las constantes están en `src/negocios/destacados.constantes.ts`:

- `VENTANA_DESTACADOS_DIAS = 30`: cuentan las reservas con `estado == "completada"` y `completadaEn >= ahora - 30 días` (hora del servidor; no importa la fecha de la cita).
- `MAX_DESTACADOS = 10`.
- Orden: más Completadas primero; empate por nombre alfabético (sin distinguir mayúsculas ni acentos) y luego por id. Un negocio sin Completadas en la ventana no aparece; sin ninguno, `items` es `[]`.
- Solo negocios que existen, tienen `visible == true` (RN-08, RN-10, RN-11, T10) y `tieneHorario == true` (T19). Se filtra antes del tope de 10, así que un negocio sin horario con muchas Completadas no ocupa un lugar. La pausa de reservas no los oculta: `aceptaReservas` lo indica (`false`). Si un negocio vuelve a ser visible o configura su horario, reaparece.
- Consulta: `reservas` con `estado == "completada"` y `completadaEn >= desde`, con `select("negocioId")`, y los negocios con `getAll` en lotes de 100. No hay caché ni límite en la lectura: se leen todas las Completadas de 30 días en cada petición (suficiente para el tamaño actual). Si pesa, guardar el resultado unos minutos.
- Eliminar la cuenta de un cliente (BE#116) no cambia el conteo: las reservas se conservan y no se lee `usuarios`.
- Índice: `reservas` `estado ASC`, `completadaEn ASC` (sección 15); sin él Firestore rechaza la consulta aunque el emulador la acepte.

### Snapshot del servicio

```json
{
  "id": "servicio-123",
  "nombre": "Corte de cabello",
  "precio": 150,
  "duracionMin": 60
}
```

El snapshot evita que los cambios posteriores del servicio alteren el historial de la reserva.

### Estados

```text
pendiente
    ├── confirmada              el negocio acepta y el horario sigue disponible (RN-61)
    ├── rechazada               el negocio rechaza, con motivo
    ├── rechazada_vencimiento   pasan 2 h o llega la hora de la cita (RN-58)
    └── cancelada               el cliente la retira antes de la cita (D4)

confirmada
    ├── pendiente               el cliente reprograma fecha/hora o servicio hasta 24 h antes de la cita (HU-C71 a HU-C73, T18)
    ├── completada              el negocio la marca después de la hora de inicio (MVP-27)
    └── cancelada               el cliente hasta 24 h antes; el negocio antes de la cita, con motivo (D4, RN-50)
```

Una reserva `rechazada`, `rechazada_vencimiento`, `cancelada` o `completada` no vuelve a `pendiente` ni a `confirmada`, y una `completada` no se modifica (RN-52 a RN-54, RN-59). La única vuelta a `pendiente` es la reprogramación de una `confirmada` por el cliente (decisión T18, confirmada por el PO el 22/11/2026): se permite hasta 24 horas antes de la cita, libera el horario anterior y el negocio debe volver a responder (HU-N69). Una `pendiente` no vencida también se puede reprogramar antes de la cita y sigue `pendiente`; una vencida, rechazada, cancelada, completada o con la cita ya empezada no. El detalle expone `reprogramable`, `reprogramableHasta` y `motivoNoReprogramable` con la misma regla (HU-C74).

### Vencimiento

Para una nueva reserva:

```text
venceEn = min(creadaEn + 2 horas, inicio)
```

Al reprogramar (D5, RN-57; confirmada por el PO, 22-24/11/2026), el plazo depende del estado de partida:

```text
Confirmada -> Pendiente:  venceEn = min(reprogramadaEn + 2 horas, nuevo inicio)
Pendiente  -> Pendiente:  venceEn = min(venceEn original, nuevo inicio)
```

Una Confirmada que vuelve a Pendiente es una solicitud nueva para el negocio y recibe el plazo completo. Una Pendiente conserva su plazo: reprogramarla nunca lo alarga, solo lo acota al nuevo inicio. Una Pendiente vencida no se puede reprogramar, así que `venceEn` nunca queda en el pasado.

Por lo tanto, una solicitud que se crea para una cita muy cercana puede vencer antes de las dos horas.

Cuando `venceEn` pasa:

```json
{
  "estado": "rechazada_vencimiento"
}
```

El horario se libera. El aviso `RESERVA_VENCIDA` al cliente corresponde a MVP-28.

La tarea programada de la API revisa cada minuto las pendientes vencidas (`estado == "pendiente"` y `venceEn <= ahora`) y la API también debe comprobar `venceEn` al consultar o intentar confirmar una reserva, para evitar depender únicamente de la tarea programada. Con `VENCIMIENTO_AUTOMATICO=false` la tarea no corre; el respaldo de las lecturas sigue aplicándose.

### No traslapes

Para el MVP, una reserva `pendiente` o `confirmada` ocupa el horario.

Para una solicitud `[inicio, fin)`, existe traslape si una reserva activa cumple:

```text
reserva.inicio < solicitud.fin
AND
reserva.fin > solicitud.inicio
```

La API debe verificar esta condición dentro de una transacción antes de crear o confirmar una reserva.

Los índices de Firestore ayudan a obtener candidatos, pero la garantía de no traslape pertenece a la lógica transaccional de la API.

---

## 12. `notificaciones/{id}`

Representa una notificación asociada a un usuario.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `uid` | string | Sí | Usuario destinatario. |
| `tipo` | string | Sí | Tipo de evento. |
| `reservaId` | string | No | Reserva relacionada. |
| `titulo` | string | Sí | Título de la notificación. |
| `cuerpo` | string | Sí | Mensaje. |
| `leida` | boolean | Sí | Indica si fue leída. |
| `creadaEn` | timestamp | Sí | Fecha de creación. |

### Tipos iniciales

| Tipo | Destinatario | Cuándo |
|---|---|---|
| `SOLICITUD_REGISTRADA` | Cliente | Su solicitud se registró (MVP-28) |
| `RESERVA_CONFIRMADA` | Cliente | El negocio aceptó (MVP-28) |
| `RESERVA_RECHAZADA` | Cliente | El negocio rechazó; el cuerpo lleva el motivo (MVP-28) |
| `RESERVA_VENCIDA` | Cliente | La solicitud venció (MVP-25, MVP-28) |
| `RESERVA_CANCELADA_NEGOCIO` | Cliente | El negocio canceló; el cuerpo lleva el motivo (MVP-26, MVP-28) |
| `NUEVA_SOLICITUD` | Negocio | Llegó una solicitud nueva (MVP-29) |
| `RESERVA_CANCELADA_CLIENTE` | Negocio | El cliente retiró o canceló una reserva (MVP-21, MVP-29) |
| `RESERVA_REPROGRAMADA` | Negocio | El cliente cambió la fecha, la hora o el servicio de una reserva (HU-N69, T18) |
| `RECORDATORIO_CITA` | Cliente | Su cita Confirmada empieza en 2 horas o menos (HU-C79, BE#112) |
| `RECORDATORIO_CITA_NEGOCIO` | Negocio | Una cita Confirmada del negocio empieza en 2 horas o menos (HU-N72, BE#112) |

Para un negocio, `uid` es el `uid` del dueño, que también es el ID del negocio.

Los avisos del negocio (MVP-29) se crean después de la operación de la reserva: `NUEVA_SOLICITUD` al registrar una solicitud y `RESERVA_CANCELADA_CLIENTE` cuando el cliente retira o cancela. Con la reprogramación se agrega `RESERVA_REPROGRAMADA`: el cuerpo lleva folio, nombre del cliente, servicio, fecha y hora anteriores y nuevas en la zona del negocio y advierte que la solicitud espera su respuesta. Todos llevan `reservaId` para que el push abra el detalle en el panel. El cuerpo usa el nombre del cliente tomado de `usuarios/{clienteUid}` y las fechas y horas en la zona horaria del negocio, con el mismo formato `dd/mm/aaaa` y `HH:mm` que los avisos del cliente. Si el negocio no tiene tokens o el push falla, la reserva se crea, cancela o mueve igual y el aviso sigue disponible en `GET /notificaciones`. El push de `RESERVA_REPROGRAMADA` respeta la preferencia `nuevaSolicitud` del negocio (T15); la bandeja se crea siempre (D9). Cada negocio solo recibe los avisos de sus propias reservas (RN-46). Si el cliente elimina su cuenta (HU-C14), los avisos que recibió el negocio conservan el texto pero con «Cliente eliminado» en lugar del nombre, y los avisos del propio cliente se borran.

### Recordatorio de la cita (HU-C79, HU-N72, T17, BE#112)

`RecordatoriosCitaService` (`src/reservas/`) corre cada minuto dentro de la API (`@Cron`, como el vencimiento de MVP-25) y se apaga con `RECORDATORIOS_AUTOMATICOS=false`. La anticipación es la constante `ANTICIPACION_RECORDATORIO_MIN = 120` (2 horas antes de `inicio`), en `src/reservas/recordatorios-cita.constantes.ts`; es el valor que propuso la issue y el PO confirmó («lo recomendado»), a falta de la revisión de Codex.

- **Qué recuerda:** reservas `confirmada` con `inicio > ahora` e `inicio <= ahora + 2 h` y sin `recordatorioEnviadoEn`. Pendiente, Rechazada, Rechazada por vencimiento, Cancelada y Completada nunca se recuerdan (RN-48), y una cita que ya empezó tampoco.
- **Una sola vez:** cada reserva se relee en una transacción; si sigue `confirmada`, dentro de la ventana y sin marca, se escribe `recordatorioEnviadoEn` y solo entonces se crean los avisos. Dos ejecuciones simultáneas, un reintento o una cancelación entre la consulta y la escritura no duplican ni recuerdan de más. La marca va antes del aviso: si el aviso falla después, no se reintenta.
- **Confirmada con poca anticipación:** si la reserva se confirma con menos de 2 horas de anticipación, el recordatorio sale en el minuto siguiente (mientras la cita no haya empezado). Si el servidor estuvo apagado, el recordatorio sale al volver bajo la misma condición.
- **Reprogramar:** al volver a Pendiente la reserva pierde `recordatorioEnviadoEn` (lo borra la reprogramación, BE#117) y no se recuerda mientras esté Pendiente; si el negocio la confirma, se recuerda de nuevo para la nueva hora.
- **Avisos:** `RECORDATORIO_CITA` para el cliente (`uid` = `clienteUid`) y `RECORDATORIO_CITA_NEGOCIO` para el negocio (`uid` = `negocioId`), ambos con `reservaId`, con fecha y hora en la zona del negocio. El del negocio empieza con el nombre del cliente, así que si el cliente elimina su cuenta se anonimiza como los demás avisos del negocio. La bandeja siempre se crea (D9).
- **Push:** el del cliente siempre se manda (las cuentas de cliente no tienen preferencias). El del negocio respeta la preferencia `recordatorioCita` de `usuarios/{uid}/preferencias/notificaciones` (booleano, `true` por omisión; `GET` y `PUT /notificaciones/preferencias`). En el `PUT` es opcional: si no viene, se conserva lo guardado.
- **Cuentas eliminadas (BE#116):** si `usuarios/{clienteUid}` no existe o tiene `eliminandoEn`, la reserva se marca pero no se manda ningún aviso (ni al cliente ni al negocio) y la tarea sigue con las demás.
- **Fallos:** el aviso del cliente y el del negocio van por separado y un fallo de FCM o de un aviso se registra en el log sin detener las demás reservas ni deshacer la marca.
- **Consulta (14.5.1) e índice:** `estado == "confirmada"`, `inicio > <ahora>`, `inicio <= <ahora + 2 h>`, `orderBy inicio ASC`, en lotes de 100 con cursor. Usa el índice `reservas: estado ASC, inicio ASC`. Firestore no filtra «campo ausente», así que las ya marcadas dentro de la ventana se leen y se saltan en el código.

La API crea las notificaciones y envía el push correspondiente mediante FCM.

---

## 13. Relaciones

```text
usuarios
   │
   ├── 1:N tokens
   ├── 1:N favoritos (solo clientes; el ID es el negocioId)
   ├── 1:N favoritosServicios (solo clientes; el ID es {negocioId}_{servicioId})
   │
   └── 1:1 con negocio: el ID del negocio es el uid del dueño

categorias
   │
   ├── 1:N negocios
   └── 1:N categoriasServicio

categoriasServicio
   │
   └── 1:N servicios (por `categoriaServicioId`, opcional)

negocios
   │
   ├── 1:N servicios
   ├── 1:1 horario/semana
   └── 1:N bloqueos

usuarios (cliente)
   │
   └── 1:N reservas

negocios
   │
   └── 1:N reservas

reservas
   │
   └── 1:N notificaciones
```

Las relaciones se representan mediante IDs (`uid`, `negocioId`, `clienteUid`, `servicio.id`) y no mediante documentos embebidos completos, salvo el snapshot del servicio dentro de una reserva.

---

## 14. Consultas principales

### 14.1 Disponibilidad de un negocio por fecha

La API debe:

1. Obtener el horario semanal del negocio.
2. Obtener los bloqueos que puedan afectar el período consultado.
3. Obtener las reservas del negocio que puedan traslapar el día solicitado.
4. Considerar `pendiente` y `confirmada` como ocupadas.
5. Generar los espacios disponibles según la duración del servicio.

Consulta base de reservas:

```text
negocioId == <id>
inicio >= <inicioDelDia>
inicio < <inicioDelDiaSiguiente>
```

La API filtra los intervalos que realmente se traslapen y excluye estados que ya no ocupan horario.

### 14.2 Reservas de un cliente

```text
clienteUid == <uid>
orderBy inicio DESC
```

La API devuelve únicamente las reservas del usuario autenticado.

### 14.3 Reservas de un negocio por estado

```text
negocioId == <id>
estado == <estado>
orderBy inicio ASC
```

Ejemplos:

```text
negocioId == "negocio-123"
estado == "pendiente"
```

o:

```text
negocioId == "negocio-123"
estado == "confirmada"
```

### 14.4 Lista y búsqueda de negocios

Lista paginada (MVP-13), opcionalmente filtrada por categoría (MVP-14):

```text
visible == true
[categoriaId == <categoriaId>]
orderBy nombre ASC, __name__ ASC
limit <n>, startAfter <último de la página anterior>
```

Con `orden=recientes` (HU-C21) la misma lista, la búsqueda y el filtro de categoría
se ordenan por `creadoEn DESC, __name__ DESC`. El cursor es el id del último negocio
y solo vale con el mismo `orden`; con `recientes` el negocio del cursor debe tener
`creadoEn`. Firestore deja fuera de un `orderBy` a los documentos sin ese campo.

Búsqueda por palabra, opcionalmente combinada con la categoría (MVP-14):

```text
visible == true
[categoriaId == <categoriaId>]
palabrasClave array-contains <palabraNormalizada>
```

La búsqueda no pretende reemplazar un buscador de texto completo.

### 14.5 Pendientes vencidas (tarea programada)

```text
estado == "pendiente"
venceEn <= <ahora>
```

### 14.5.1 Citas por recordar (tarea programada, BE#112)

```text
estado == "confirmada"
inicio > <ahora>
inicio <= <ahora + 2 horas>
orderBy inicio ASC, límite 100 (startAfter del último)
```

Las que ya tienen `recordatorioEnviadoEn` se descartan en el código. Requiere el índice `estado ASC`, `inicio ASC`.

### 14.6 Avisos de un usuario

```text
uid == <uid>
orderBy creadaEn DESC
```

Los no leídos se cuentan con `uid == <uid>` y `leida == false`.

### 14.7 Favoritos de un cliente

```text
usuarios/{uid}/favoritos
orderBy creadoEn DESC
limit 100        (MAX_FAVORITOS_NEGOCIOS, por confirmar con el PO)
```

Después se leen los negocios con `getAll` y se descartan los no visibles. No requiere índice compuesto.

### 14.8 Servicios favoritos de un cliente

```text
usuarios/{uid}/favoritosServicios
orderBy creadoEn DESC
limit 100        (MAX_FAVORITOS_SERVICIOS, por confirmar con el PO)
```

Después se leen negocios y servicios en un solo `getAll` y se descartan los inactivos o de negocios no visibles. No requiere índice compuesto.

---

## 15. Índices

Los índices compuestos requeridos por estas consultas se mantienen en:

```text
firestore.indexes.json
```

El índice `estado ASC`, `inicio ASC` de `reservas` (recordatorio de la cita, BE#112) también hay que desplegarlo antes de activar la tarea en un proyecto real: sin él, la consulta falla en Firestore (se registra en el log y no se manda ningún recordatorio) aunque en el emulador pase.

El índice `estado ASC`, `completadaEn ASC` de `reservas` (negocios destacados, BE#118) hay que desplegarlo con `firebase deploy --only firestore` antes de usar `GET /negocios/destacados` en un proyecto real: el emulador no valida índices.

Los índices de `creadoEn DESC` (HU-C21) hay que desplegarlos con `firebase deploy --only firestore` antes de usar `orden=recientes` en un proyecto real: el emulador no valida índices y Firestore rechaza la consulta si faltan. El desempate por `__name__` usa el sentido del último campo, así que no se declara.

Las categorías de servicio (BE#120) no agregan ningún índice: `categoriasServicio` se consulta solo por `activo` y se ordena en memoria, y los servicios se leen por su ruta o por `activo`, como antes.

Índices previstos:

| Colección | Campos | Uso |
|---|---|---|
| `reservas` | `negocioId ASC`, `inicio ASC` | Disponibilidad por fecha |
| `reservas` | `clienteUid ASC`, `inicio DESC` | Reservas del cliente |
| `reservas` | `negocioId ASC`, `estado ASC`, `inicio ASC` | Reservas del negocio por estado |
| `reservas` | `estado ASC`, `venceEn ASC` | Pendientes vencidas |
| `reservas` | `negocioId ASC`, `estado ASC`, `venceEn ASC` | Pendientes vigentes del negocio (resumen) |
| `reservas` | `estado ASC`, `inicio ASC` | Citas Confirmadas por recordar (BE#112) |
| `reservas` | `estado ASC`, `completadaEn ASC` | Negocios destacados: Completadas de los últimos 30 días (HU-C26, BE#118) |
| `notificaciones` | `uid ASC`, `creadaEn DESC` | Avisos de un usuario |
| `tokens` (grupo de colecciones) | `token ASC` (`COLLECTION_GROUP`) | Buscar el token en todos los usuarios para que pertenezca a uno solo |
| `negocios` | `visible ASC`, `nombre ASC` | Lista de negocios |
| `negocios` | `visible ASC`, `geohash ASC` | Negocios cercanos por rangos de geohash (HU-C93) |
| `negocios` | `visible ASC`, `categoriaId ASC`, `nombre ASC` | Lista filtrada por categoría |
| `negocios` | `visible ASC`, `palabrasClave CONTAINS`, `nombre ASC` | Búsqueda por palabra |
| `negocios` | `visible ASC`, `categoriaId ASC`, `palabrasClave CONTAINS`, `nombre ASC` | Búsqueda por palabra y categoría |
| `negocios` | `visible ASC`, `creadoEn DESC` | Lista, más recientes primero (HU-C21) |
| `negocios` | `visible ASC`, `categoriaId ASC`, `creadoEn DESC` | Lista filtrada por categoría, más recientes primero |
| `negocios` | `visible ASC`, `palabrasClave CONTAINS`, `creadoEn DESC` | Búsqueda por palabra, más recientes primero |
| `negocios` | `visible ASC`, `categoriaId ASC`, `palabrasClave CONTAINS`, `creadoEn DESC` | Búsqueda por palabra y categoría, más recientes primero |

Para desplegar las reglas y los índices: `firebase deploy --only firestore` desde la raíz del repo (`firebase.json` apunta a los dos archivos).

Los índices simples de campos individuales son administrados automáticamente por Firestore en la configuración estándar, por lo que no se duplican innecesariamente en el archivo de índices.

---

## 16. Seguridad

### Aplicaciones

Las aplicaciones no escriben directamente en Firestore.

```text
Flutter / React
       │
       │ HTTPS + Firebase ID token
       ▼
     NestJS
       │
       │ firebase-admin
       ▼
   Firestore
```

El SDK de servidor utilizado por la API no está sujeto a las reglas de Firestore de los clientes; la autorización del servidor se realiza mediante IAM/credenciales y las reglas de negocio de la API.

### Lecturas directas permitidas

Las lecturas directas desde aplicaciones se limitan a documentos privados del usuario:

- `usuarios/{uid}` propio;
- `usuarios/{uid}/tokens/*` propios, si alguna app necesita leerlos;
- `reservas/*` donde `clienteUid` sea el usuario autenticado;
- `reservas/*` donde `negocioId` sea el `uid` del usuario autenticado (su negocio);
- `notificaciones/*` donde `uid` sea el usuario autenticado;
- datos del propio negocio y sus subcolecciones para el usuario propietario.

Las operaciones de escritura desde clientes permanecen denegadas.

Las reglas de Firestore no funcionan como filtros: una consulta debe estar construida de forma que sus resultados potenciales cumplan la regla de seguridad.

---

## 17. Reglas de negocio representadas en el modelo

El modelo cubre especialmente:

- cuenta con tipo `cliente` o `negocio`;
- negocio propietario mediante `uidDueno`;
- servicios activos/inactivos;
- horario semanal;
- bloqueos;
- reservas con estado;
- aprobación por parte del negocio;
- vencimiento mediante `venceEn`;
- reservas pendientes ocupando horario;
- prevención de traslapes;
- snapshot de precio y duración;
- cancelación;
- notificaciones;
- búsqueda por categoría y palabras clave.

## 18. Supuestos del MVP

Para mantener el modelo simple durante el MVP:

1. Un usuario tiene un solo tipo de cuenta.
2. Un negocio tiene un solo propietario.
3. Un negocio maneja una capacidad de atención a la vez; por ello no se permiten reservas traslapadas.
4. La reserva requiere aprobación del negocio.
5. Una reserva pendiente vence en un máximo de dos horas, o a la hora de la cita si llega antes (D5).
6. En el MVP una reserva no se edita: solo cambia de estado según el ciclo de vida de la sección 11. Fuera del MVP, la decisión T18 (confirmada por el PO el 22/11/2026) permite al cliente reprogramarla (HU-C71 a HU-C74): una Pendiente no vencida antes de la cita o una Confirmada hasta 24 horas antes; vuelve a Pendiente.
7. Los pagos no forman parte de este modelo base mientras no sean incluidos en el alcance del MVP.
8. Firestore no se utiliza como buscador de texto completo.

## 19. Cobertura del MVP

Este modelo permite almacenar y consultar las historias del MVP relacionadas con:

- registro e inicio de sesión;
- perfil de cliente;
- registro y perfil del negocio;
- categorías;
- servicios;
- horario;
- disponibilidad;
- búsqueda de negocios;
- consulta de servicios;
- creación de reservas;
- aprobación o rechazo;
- vencimiento;
- consulta de reservas del cliente;
- consulta y gestión de reservas del negocio;
- cancelación;
- notificaciones;
- reglas de acceso por usuario.

Antes de cerrar el PR, cada historia del Sprint 1 y las historias MVP dependientes deben verificarse contra este modelo para confirmar que todos los datos necesarios pueden persistirse y consultarse.
