# Supabase Storage en Servia

Las fotos de los negocios y la foto de perfil de los clientes se guardan en un bucket de **Supabase Storage**. Firebase se sigue usando para Authentication, Firestore y Cloud Messaging; solo cambió el almacenamiento de archivos.

## Crear el bucket

1. Entra a https://supabase.com/dashboard y abre el proyecto.
2. Ve a **Storage → New bucket**.
3. Nombre: `fotos-negocios` (o el que prefieras; debe coincidir con `SUPABASE_STORAGE_BUCKET`).
4. Activa **Public bucket**. Así las URLs públicas de las fotos funcionan sin caducar y sin firmar cada descarga.
5. No crees políticas de escritura para las apps: la API usa la **service role key**, que no pasa por RLS.

## Variables de entorno

En `Servia_BE/.env`:

```bash
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SUPABASE_STORAGE_BUCKET=fotos-negocios
```

- `SUPABASE_URL` y las llaves están en **Project Settings → API**.
- La **service role key** es secreta: solo va en el backend, nunca en `Servia_UI` ni en `Servia_Movil`.
- Si falta alguna variable, la API arranca igual y solo las rutas de fotos responden **503**.

## Cómo se guardan los archivos

- Ruta de las fotos del negocio: `negocios/{uid}/{fotoId}.{ext}` (`jpg`, `png` o `webp`).
- Ruta de la foto de perfil del cliente (HU-C11): `clientes/{uid}/{fotoId}.{ext}`, en el mismo bucket y sin variables nuevas. Una por cliente: `POST /usuarios/yo/foto` reemplaza y borra la anterior, `DELETE /usuarios/yo/foto` la quita (204, idempotente).
- URL pública: `https://<project-ref>.supabase.co/storage/v1/object/public/{bucket}/negocios/{uid}/{fotoId}.{ext}` (o `clientes/...`).
- En Firestore solo se guarda `{ id, url }` (`negocios/{id}.fotos` y `usuarios/{uid}.foto`); la ruta interna no se expone.
- Al reemplazar la portada o borrar una foto, la API elimina el archivo con la service role key.

## Probar

```bash
# 1. Subir una portada
curl -X POST http://localhost:3000/negocios/mio/fotos \
  -H "Authorization: Bearer <ID token de Firebase>" \
  -F "archivo=@foto.jpg" -F "tipo=portada"

# 2. Abrir la url devuelta en el navegador: debe mostrar la imagen.

# 3. Borrarla
curl -X DELETE http://localhost:3000/negocios/mio/fotos/<fotoId> \
  -H "Authorization: Bearer <ID token de Firebase>"
```

Foto de perfil de un cliente:

```bash
curl -X POST http://localhost:3000/usuarios/yo/foto \
  -H "Authorization: Bearer <ID token de un cliente>" \
  -F "archivo=@foto.jpg"
curl -X DELETE http://localhost:3000/usuarios/yo/foto \
  -H "Authorization: Bearer <ID token de un cliente>"
```

Si la imagen devuelve 400/403 al abrirla, revisa que el bucket esté marcado como **Public**.
