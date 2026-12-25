# Running the web app in a container

`apps/web/Dockerfile` builds the dashboard and web player for a host that is not Vercel.
Vercel does not use it, and building it changes nothing on Vercel.

## Build

From the repository root (BuildKit, which reads `apps/web/Dockerfile.dockerignore`):

```bash
docker build -f apps/web/Dockerfile -t venueos-web \
  --build-arg NEXT_PUBLIC_API_URL=https://api.example.org/api/v1 \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
  --build-arg GIT_SHA="$(git rev-parse HEAD)" \
  .
```

The builder stage needs about 5 GB of free memory (the Next build runs with a 4 GB heap).

`NEXT_PUBLIC_*` values are compiled into the bundle. **One image serves one environment**;
changing a variable on a running container does nothing to the browser code.

## Run

```bash
docker run -d --restart=unless-stopped -p 3000:3000 --env-file web.env venueos-web
```

The server listens on `0.0.0.0:$PORT` (default 3000) as the non-root `node` user.
It keeps no data; the only thing it writes is the resized-image cache.

The image health check calls `GET /api/build-info`, which this server answers on its own.
It says the web server is up, not that the API is reachable.

## Variables

### Build arguments (compiled in)

| Variable | Needed | If unset |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | **required** | the build stops. Full API base ending in `/api/v1`. |
| `NEXT_PUBLIC_SUPABASE_URL` | set it | `/cdn/assets/*` reads from the storage project written into `apps/web/src/app/cdn/assets/assetProxy.ts`. |
| `GIT_SHA` | recommended | no commit in `/api/build-info`, the account page or server error reports. |
| `NEXT_PUBLIC_API_ROOT_ALLOWLIST` | optional | the player accepts only the built-in API hosts and the build's own. |
| `NEXT_PUBLIC_ASSET_CDN` | optional | media is loaded from the storage addresses as they are. |
| `NEXT_PUBLIC_SENTRY_DSN` | optional | no browser error reporting. |
| `NEXT_PUBLIC_SIGNUP_OPEN` | optional | the public sign-up page stays closed (`1` opens it; the API has its own switch, `SIGNUP_OPEN`). |
| `NEXT_PUBLIC_CMS_BRAND` | optional | the built-in brand rules decide. |
| `NEXT_PUBLIC_FF_AUTO_BRANDING` | optional | on (`false` turns it off). |
| `NEXT_PUBLIC_FF_SPORTS_PLAYER_STATS` | optional | off (`true` turns it on). |
| `NEXT_PUBLIC_GROWTHBOOK_API_HOST`, `NEXT_PUBLIC_GROWTHBOOK_CLIENT_KEY` | optional | no remote feature flags. |
| `NEXT_PUBLIC_DEV_WS_ALLOW` | never in production | off. |
| `CSP_REPORTING_DISABLED` | optional | policy reports are sent to `/api/csp-report`. `1` removes them; set it at build **and** run time. |

### Run time (read from the container's environment)

| Variable | Needed | If unset |
|---|---|---|
| `SESSION_BFF_SECRET` | same value as the API, 16+ characters | "Keep me logged in" still works with the last hardening step off; panic phones are unavailable. |
| `GATEWAY_SHARED_SECRET` | same value as the API, 16+ characters | the API does not trust the client address forwarded by the player gateway, so those screens share one rate-limit key. |
| `API_URL` | optional | the server-side sign-in routes use the build's `NEXT_PUBLIC_API_URL`. |
| `INTERNAL_API_URL` | optional | the alert relay (`/api/emergency/send`) uses the build's `NEXT_PUBLIC_API_URL`. |
| `SENTRY_DSN` | optional | no server error reporting. |
| `CSP_SCRIPT_SRC_ENFORCE` | leave unset | the dashboard's script policy is enforced; `off` removes it. |
| `CRON_SECRET` | optional | `/api/cron/keepwarm` answers 503. Nothing schedules it today. |
| `PORT`, `HOSTNAME` | optional | 3000 on 0.0.0.0. Keep the server reachable on 127.0.0.1. |
| `WEB_SELF_FETCH` | set by the image (`loopback`) | leave it. Without it, behind a TLS proxy, old Android WebViews get the player without the polyfills they need to run. |

Nothing secret is a build argument, and no env file enters the build context.

The API must list the web origin in `ALLOWED_ORIGINS`.

## What the proxy in front must do

The container speaks plain HTTP. Put a TLS proxy or load balancer in front of it.

1. **Terminate TLS** and redirect HTTP to HTTPS. The app sends HSTS itself.
2. **Keep the `Host` header** as the public host name. The sign-in and alert routes compare
   it with the browser's `Origin` and answer 403 when they differ.
3. **Send `X-Forwarded-Proto: https`.** The session cookies are marked `Secure` from it.
4. **Overwrite `X-Real-IP`** with the address of the connecting client, **overwrite**
   `X-Forwarded-For` the same way, and **remove `X-Vercel-Forwarded-For`**. The app passes
   this address to the API (with the shared secret) for rate limits and audit rows. A proxy
   that passes a client's own headers through lets that client choose its address.
5. **Do not rewrite or add security headers or CSP.** The app sends them.
6. **Do not cache** `/player`, `/sw.js`, `/sw-player.js` or `/api/*`; honour the
   `Cache-Control` the app sends. Do not strip `Service-Worker-Allowed`.
7. **Put a cache or CDN in front** (recommended). Vercel served these from its edge; here
   every request reaches Node:
   - `/_next/static/*`: content-hashed, sent as immutable.
   - `/cdn/assets/*`: media from storage, sent as immutable for a year. Without a cache,
     every screen's load is fetched from storage again, and storage bills the transfer.
   - `public/` files (templates, posters, icons): sent with `max-age=0` and an ETag.
8. **Compression:** the app gzips. Add Brotli at the proxy if you want it.
9. **Redirects** between host names (for example `www`) and any firewall or DDoS rules were
   settings on the hosting account, not in this repository. Set them on the proxy.

`/api/v1/*` needs no proxy rule: the app's own gateway (`apps/web/src/proxy.ts`) forwards
the short list of player paths to the API. The WebSocket goes to the API directly.

nginx example for rules 2 to 4:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Vercel-Forwarded-For "";
}
```

## What differs from Vercel

- `vercel.json` holds only the "should this push build?" rule. There are no headers,
  rewrites, redirects or cron jobs in it; all headers come from `next.config.ts` and
  `proxy.ts`, which the container runs.
- No edge network: caching, Brotli, TLS, firewall and client-address headers are the
  proxy's job (above).
- The `runtime = 'edge'` media route runs inside the Node server.
- Image resizing (`/_next/image`) uses `sharp` in the container. It accepts only images
  from `*.supabase.co` (`images.remotePatterns` in `next.config.ts`).
- There is no Git history in the build, so the Screens page does not flag a screen that
  missed a web update; updates show as pending until applied.
- During a rolling replacement, a tab opened on the old build can ask for a file only the
  old build had. A cache over `/_next/static/*` covers this.

## Check it

1. `docker inspect --format '{{.State.Health.Status}}' <container>` says `healthy`.
2. Through the proxy, with the handover kit (`tools/handover-kit/`):

   ```bash
   venueos-handover verify --api https://api.example.org --web https://app.example.org
   ```

   The web checks need: `/` below 500, `/player` 200 with a report-only policy that names
   this API, `/sw-player.js` served as JavaScript, and `/api/v1/health` on the web address
   reaching the same API.
3. Sign in, reload, and confirm you are still signed in.
4. Load `/player` on a bench screen and watch content play. Test in WebKit too.
