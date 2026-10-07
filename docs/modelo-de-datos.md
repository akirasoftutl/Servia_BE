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
7. **Las reservas `pendiente` y `confirmada` ocupan el horario.**
8. **No se permiten traslapes** entre reservas activas del mismo negocio.
9. Una reserva pendiente tiene `venceEn` y expira como máximo dos horas después de su creación, o antes si la cita comienza antes.
10. La duración de una reserva se obtiene del servicio al crearla y se congela en la reserva.

## 3. Estructura de colecciones

```text
usuarios/{uid}
    └── tokens/{token}

categorias/{id}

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
| `nombre` | string | Sí | Nombre del usuario o responsable de la cuenta. |
| `correo` | string | Sí | Correo de la cuenta. La unicidad la administra Firebase Authentication. |
| `telefono` | string | No | Teléfono de contacto. |
| `activo` | boolean | Sí | Indica si la cuenta puede utilizar el sistema. |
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
- La API valida el custom claim `tipo` para proteger endpoints específicos de cliente o negocio.
- Un usuario no puede modificar directamente su documento desde las aplicaciones.

---

## 5. `usuarios/{uid}/tokens/{token}`

Subcolección para almacenar tokens de Firebase Cloud Messaging asociados con un usuario.

El ID del documento puede ser un identificador seguro derivado del token; el token real se guarda como campo.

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
  "nombre": "Belleza",
  "orden": 1,
  "activo": true,
  "creadoEn": "Timestamp"
}
```

La categoría se referencia desde `negocios.categoriaId`.

---

## 7. `negocios/{id}`

Representa el perfil público y operativo de un negocio.

El ID del documento es un identificador de negocio independiente del `uid` del propietario.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `uidDueno` | string | Sí | UID del usuario de Firebase propietario del negocio. |
| `nombre` | string | Sí | Nombre comercial. |
| `descripcion` | string | No | Descripción del negocio. |
| `categoriaId` | string | Sí | ID de `categorias/{id}`. |
| `telefono` | string | Sí | Teléfono de contacto. |
| `correoContacto` | string | No | Correo público del negocio. |
| `direccion` | string | No | Dirección visible. |
| `zonaHoraria` | string | Sí | Zona horaria IANA utilizada para interpretar horarios locales. |
| `activo` | boolean | Sí | Indica si el negocio está activo. |
| `perfilCompleto` | boolean | Sí | Indica si cumple los datos mínimos para publicarse. |
| `aceptaReservas` | boolean | Sí | Indica si recibe nuevas solicitudes de reserva. |
| `tieneHorario` | boolean | Sí | Indica si tiene horario configurado. |
| `serviciosActivos` | number | Sí | Cantidad de servicios activos. |
| `palabrasClave` | array<string> | Sí | Palabras normalizadas para búsqueda. |
| `creadoEn` | timestamp | Sí | Fecha de creación. |
| `actualizadoEn` | timestamp | Sí | Última actualización. |

### Ejemplo

```json
{
  "uidDueno": "firebase-user-uid",
  "nombre": "Salón XYZ",
  "descripcion": "Salón de belleza",
  "categoriaId": "belleza",
  "telefono": "4771234567",
  "correoContacto": "contacto@example.com",
  "direccion": "Dirección del negocio",
  "zonaHoraria": "America/Mexico_City",
  "activo": true,
  "perfilCompleto": true,
  "aceptaReservas": true,
  "tieneHorario": true,
  "serviciosActivos": 2,
  "palabrasClave": [
    "salon",
    "belleza",
    "corte",
    "cabello"
  ],
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp"
}
```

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

---

## 8. `negocios/{negocioId}/servicios/{servicioId}`

Representa los servicios ofrecidos por un negocio.

### Campos

| Campo | Tipo | Requerido | Descripción |
|---|---|---:|---|
| `nombre` | string | Sí | Nombre del servicio. |
| `descripcion` | string | No | Descripción del servicio. |
| `precio` | number | Sí | Precio actual. Debe ser mayor o igual a 0. |
| `duracionMin` | number | Sí | Duración en minutos. Debe ser mayor que 0. |
| `activo` | boolean | Sí | Indica si puede reservarse. |
| `tuvoReservas` | boolean | Sí | Indica si el servicio tiene historial de reservas. |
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
  "creadoEn": "Timestamp",
  "actualizadoEn": "Timestamp"
}
```

### Reglas

- Un servicio pertenece a exactamente un negocio por su ruta.
- Un servicio inactivo no puede utilizarse para crear nuevas reservas.
- Si un servicio ya tiene reservas, se recomienda desactivarlo en lugar de eliminarlo para conservar el historial.
- `precio` y `duracionMin` se copian a la reserva al momento de crearla.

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
| `folio` | string | Sí | Identificador visible para el usuario. |
| `clienteUid` | string | Sí | UID del cliente que solicita la reserva. |
| `negocioId` | string | Sí | ID del negocio. |
| `servicio` | map | Sí | Snapshot del servicio reservado. |
| `inicio` | timestamp | Sí | Inicio de la cita en UTC. |
| `fin` | timestamp | Sí | Fin de la cita en UTC. |
| `estado` | string | Sí | `pendiente`, `confirmada`, `rechazada`, `cancelada` o `completada`. |
| `observaciones` | string | No | Observaciones del cliente. |
| `motivo` | string | No | Motivo asociado a rechazo o cancelación. |
| `venceEn` | timestamp | Sí | Momento máximo en que una reserva pendiente puede ser aceptada. |
| `creadaEn` | timestamp | Sí | Fecha de creación. |
| `actualizadaEn` | timestamp | Sí | Última actualización. |
| `canceladaPor` | string | No | `cliente` o `negocio`, cuando aplique. |
| `canceladaEn` | timestamp | No | Fecha de cancelación. |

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
    ├── confirmada
    ├── rechazada
    └── cancelada

confirmada
    ├── completada
    └── cancelada
```

Una reserva `rechazada`, `cancelada` o `completada` no vuelve a `pendiente` ni a `confirmada`.

### Vencimiento

Para una nueva reserva:

```text
venceEn = min(creadaEn + 2 horas, inicio)
```

Por lo tanto, una solicitud que se crea para una cita muy cercana puede vencer antes de las dos horas.

Cuando `venceEn` pasa:

```json
{
  "estado": "rechazada",
  "motivo": "VENCIMIENTO"
}
```

La API programada revisa las pendientes vencidas y la API también debe comprobar `venceEn` al consultar o intentar confirmar una reserva, para evitar depender únicamente de la tarea programada.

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

```text
NUEVA_RESERVA
RESERVA_CONFIRMADA
RESERVA_RECHAZADA
RESERVA_CANCELADA
RESERVA_VENCIDA
```

La API crea las notificaciones y envía el push correspondiente mediante FCM.

---

## 13. Relaciones

```text
usuarios
   │
   ├── 1:N tokens
   │
   └── 1:1 lógica con negocio mediante negocios.uidDueno

categorias
   │
   └── 1:N negocios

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

### 14.4 Búsqueda de negocios

Para una búsqueda por palabra y categoría:

```text
activo == true
categoriaId == <categoriaId>
palabrasClave array-contains <palabraNormalizada>
```

La búsqueda no pretende reemplazar un buscador de texto completo.

---

## 15. Índices

Los índices compuestos requeridos por estas consultas se mantienen en:

```text
firestore.indexes.json
```

Índices previstos:

| Colección | Campos | Uso |
|---|---|---|
| `reservas` | `negocioId ASC`, `inicio ASC` | Disponibilidad por fecha |
| `reservas` | `clienteUid ASC`, `inicio DESC` | Reservas del cliente |
| `reservas` | `negocioId ASC`, `estado ASC`, `inicio ASC` | Reservas del negocio por estado |
| `negocios` | `activo ASC`, `categoriaId ASC`, `palabrasClave CONTAINS` | Búsqueda por categoría y palabra |

Los índices simples de campos individuales son administrados automáticamente por Firestore en la configuración estándar, por lo que no se duplican innecesariamente en el archivo de índices. citeturn0search3turn0search5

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

El SDK de servidor utilizado por la API no está sujeto a las reglas de Firestore de los clientes; la autorización del servidor se realiza mediante IAM/credenciales y las reglas de negocio de la API. citeturn0search0

### Lecturas directas permitidas

Las lecturas directas desde aplicaciones se limitan a documentos privados del usuario:

- `usuarios/{uid}` propio;
- `usuarios/{uid}/tokens/*` propios, si alguna app necesita leerlos;
- `reservas/*` donde `clienteUid` sea el usuario autenticado;
- `reservas/*` donde `negocioId` corresponda a un negocio cuyo `uidDueno` sea el usuario autenticado;
- `notificaciones/*` donde `uid` sea el usuario autenticado;
- datos del propio negocio y sus subcolecciones para el usuario propietario.

Las operaciones de escritura desde clientes permanecen denegadas.

Las reglas de Firestore no funcionan como filtros: una consulta debe estar construida de forma que sus resultados potenciales cumplan la regla de seguridad. citeturn0search1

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
5. Una reserva pendiente vence en un máximo de dos horas.
6. La modificación de reservas queda sujeta a las reglas de negocio que se implementen posteriormente.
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
