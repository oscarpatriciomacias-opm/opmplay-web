# OPM Play

Sitio web oficial de OPM Play. Las publicaciones de Instagram `@opm_play` se muestran en la portada, el Calendario Chilote y los archivos de ambas secciones.

## Desarrollo

Requiere Node.js 22.13 o posterior.

```sh
npm ci
npm test
npx wrangler d1 migrations apply DB --local
npm run dev -- --test-scheduled
```

El archivo `noticias.json` del repositorio conserva el archivo histórico inicial. El Worker sirve ese respaldo si D1 todavía no tiene una sincronización completa o si la base no está disponible. Un error de Meta durante la descarga deja disponible la última sincronización completa de D1.

## Activación en Cloudflare

1. Confirma que Wrangler esté autenticado en la cuenta que administra el Worker `opmplay-web`. Revisa las bases existentes con `npx wrangler d1 list`. Si falta la base `opmplay-instagram`, créala con `npx wrangler d1 create opmplay-instagram`. Copia su `database_id` en el bloque `d1_databases` de `wrangler.jsonc`.
2. Aplica la migración con `npx wrangler d1 migrations apply DB --remote` y despliega con `npm run deploy`.
3. Desde la aplicación de Meta con Instagram Login, autoriza la cuenta profesional `@opm_play` con el permiso de lectura `instagram_business_basic` y consigue un token de usuario de larga duración. El Worker verifica el nombre de usuario contra la cuenta autorizada antes de guardar publicaciones.
4. Añade ambos secretos al Worker desde Cloudflare. La clave de cifrado debe ser de 32 bytes en Base64. Se puede generar y cargar sin imprimirla con `openssl rand -base64 32 | npx wrangler secret put INSTAGRAM_TOKEN_ENCRYPTION_KEY`. Carga el token con `npx wrangler secret put INSTAGRAM_ACCESS_TOKEN`. Si conoces la fecha de vencimiento inicial, puedes configurarla en UTC como `INSTAGRAM_TOKEN_EXPIRES_AT`, en formato ISO 8601. Mantén los secretos fuera de Git.
5. Comprueba en Workers Logs el evento `instagram_sync_complete` y verifica que `/noticias.json` muestre una fecha de actualización con hora. En el siguiente ciclo, confirma que una noticia nueva figure una sola vez y que la siguiente agenda aparezca en Calendario Chilote.

El cron corre cada 15 minutos. El Worker recorre las páginas de Instagram y actualiza el archivo por ID. Una publicación confirmada por Meta se retira de la web después de faltar en dos sincronizaciones completas. El historial inicial que Meta nunca entregó se conserva. La renovación se intenta cuando el token está a 30 días o menos de su vencimiento y como máximo una vez al día. Si vence o se revoca, vuelve a autorizar la cuenta y sustituye el secreto del token.

Agrega `#CalendarioChilote` al texto de las nuevas agendas. Las dos agendas históricas mantienen su sección editorial. Las fechas del archivo inicial se interpretan como UTC y en la web se muestran en hora de Chile continental. Si Instagram no proporciona una portada utilizable, la tarjeta conserva el enlace al original.
