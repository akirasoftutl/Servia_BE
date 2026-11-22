# Google Maps Static API en Servia

El mapa del negocio (HU-N103, HU-C92; Servia_BE#119, decisión T18) es una **imagen estática** que la API pide a Google con la ubicación guardada del negocio (`negocios/{id}.ubicacion`, Servia_BE#109). El panel y la app solo muestran el PNG: no llevan SDK de mapas ni llave.

## Configurar Google Cloud (lo hace quien administra el proyecto)

1. En Google Cloud Console abre el proyecto `servia-akirasoft` (el mismo con facturación de Places).
2. **APIs y servicios → Biblioteca**: activa **Maps Static API**.
3. **APIs y servicios → Credenciales**: crea una llave nueva (o ajusta una) y en **Restricciones de API** deja solo **Maps Static API**. La llave de Places (T13) está restringida a Places API y no sirve para el mapa.
4. Comparte la llave por un canal privado. Nunca en el repo, en issues, en PRs ni en las apps.

## Variable de entorno

En `Servia_BE/.env` y en el hosting de la API:

```bash
GOOGLE_MAPS_STATIC_API_KEY=<llave restringida a Maps Static API>
```

- Si falta, la API arranca igual y solo las rutas del mapa responden **503** «No se pudo cargar el mapa.».
- La llave nunca sale de la API: no va en respuestas ni en mensajes de error, y la URL de Google (que la lleva) no se registra en los logs.

## Rutas

| Ruta | Acceso | Notas |
|---|---|---|
| `GET /negocios/{id}/mapa` | Pública | Solo negocios visibles y activos (RN-08). `Cache-Control: public, max-age=86400`. |
| `GET /negocios/mio/mapa` | Solo negocio (RN-06, RN-07) | El negocio del token, aunque todavía no sea visible. `Cache-Control: private, no-store`, para ver enseguida la ubicación recién guardada. |

Parámetros opcionales: `ancho` y `alto` (100 a 640 px, por omisión 600 y 300) y `zoom` (10 a 19, por omisión 16). Fuera de rango, 400 en español sin llamar a Google. No se aceptan coordenadas del cliente: solo se usa la ubicación guardada.

Respuestas de error:

- 404 «Negocio no encontrado o no está disponible.»: no existe, está desactivado o no es visible (solo la ruta pública).
- 404 «Este negocio no tiene ubicación en el mapa.»: sin `ubicacion`. Las apps no pintan el mapa.
- 503 «No se pudo cargar el mapa.»: sin llave, Google falla, responde algo que no es PNG o tarda más de 5 segundos.

La petición a Google lleva `center` y `markers` con la ubicación, `zoom`, `size`, `scale=2`, `language=es` y `format=png`. El botón «Cómo llegar» se resuelve en la app con las coordenadas del perfil (HU-C94), sin API nueva.

## Costo

Cada imagen puede cobrarse en Google Cloud. Las defensas son los tamaños acotados, la caché de 24 horas de la ruta pública y no aceptar coordenadas del cliente. No hay límite de peticiones por IP (queda abierto, T18).

## Probar

```bash
# Mapa público de un negocio visible con ubicación
curl -o mapa.png "http://localhost:3000/negocios/<id>/mapa?ancho=300&alto=200&zoom=14"

# Mapa del negocio propio
curl -o mio.png http://localhost:3000/negocios/mio/mapa \
  -H "Authorization: Bearer <ID token de Firebase>"
```

Las pruebas (`src/negocios/mapa-estatico.service.spec.ts` y `test/mapa-negocio.e2e-spec.ts`) usan un cliente HTTP falso (`CLIENTE_HTTP_MAPA`) y nunca llaman a Google.
