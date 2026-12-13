# Bot de Bluesky para Hilo a Página

Este bot responde a las menciones de `@hiloapagina.social` con un enlace de este formato:

```text
https://alejandroid80.github.io/hiloapagina/thread2page/?url=https%3A%2F%2Fbsky.app%2Fprofile%2F...%2Fpost%2F...
```

La respuesta se publica como reply al post que contiene la mención. El estado de notificaciones procesadas se guarda en `data/state.json` para no responder dos veces si el proceso se reinicia.

## Preparar la cuenta

1. La cuenta de Bluesky es [`hiloapagina.bsky.social`](https://bsky.app/profile/hiloapagina.bsky.social).
2. En **Settings → Advanced → App passwords**, crea un App Password. No uses la contraseña principal.
3. Copia `.env.example` como `.env` y rellena `BLUESKY_APP_PASSWORD`.

## Ejecutar localmente

Requiere Node.js 22 o superior.

```bash
npm install
cp .env.example .env
npm run dev
```

Para una ejecución compilada:

```bash
npm run build
npm start
```

## Ejecutar con Docker

```bash
docker build -t hiloapagina-bot .
docker run -d \
  --name hiloapagina-bot \
  --restart unless-stopped \
  --env-file .env \
  -v hiloapagina-state:/app/data \
  hiloapagina-bot
```

El volumen es importante: conserva la deduplicación entre reinicios. No publiques `.env` ni el App Password en el repositorio.
