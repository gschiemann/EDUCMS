# syntax=docker/dockerfile:1
#
# VenueOS web app (dashboard + web player) for a host that is not Vercel.
# Vercel does not use this file. Full notes: docs/WEB-CONTAINER.md.
#
# BUILD CONTEXT IS THE REPO ROOT, like the other two images:
#     docker build -f apps/web/Dockerfile \
#       --build-arg NEXT_PUBLIC_API_URL=https://api.example.org/api/v1 .
# The files left out of the context are listed in apps/web/Dockerfile.dockerignore.
#
# NEXT_PUBLIC_* values are compiled into the bundle, so one image serves ONE
# environment. No secret is a build argument: secrets are read from the
# container's environment at run time.
#
# Same pinned base image as ./Dockerfile and apps/renderer/Dockerfile.
ARG NODE_IMAGE=node:22.24.0-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75

# ═══════════════════════════════════════════════════════════════════════
# Stage 1 — builder: install what web needs, then run web's own build.
# ═══════════════════════════════════════════════════════════════════════
FROM ${NODE_IMAGE} AS builder
WORKDIR /repo
RUN apk add --no-cache libc6-compat
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm.patchedDependencies: the install fails without these files.
COPY patches/ ./patches/
COPY apps/web/package.json ./apps/web/package.json
COPY packages/api-types/package.json ./packages/api-types/package.json
COPY packages/scoreboard-cts/package.json ./packages/scoreboard-cts/package.json

# --ignore-scripts: the root postinstall runs `prisma generate` for a package
# the web app does not use, and no web dependency needs an install script
# (sharp, esbuild, lightningcss and tailwind ship prebuilt binaries).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "web..."

# api-types and scoreboard-cts are web dependencies. The `src` of the other two
# packages is not compiled, but scripts/build-info.cjs hashes every
# packages/*/src into the bundle id: copying them gives the same id Vercel
# computes for the same commit, so screens are not told to reload for nothing.
COPY packages/api-types/ ./packages/api-types/
COPY packages/scoreboard-cts/ ./packages/scoreboard-cts/
COPY packages/database/src/ ./packages/database/src/
COPY packages/signage-design/src/ ./packages/signage-design/src/
RUN cd packages/api-types && pnpm run build
RUN cd packages/scoreboard-cts && pnpm run build

COPY apps/web/ ./apps/web/

# Build arguments. An argument that is not passed stays unset, which the code
# reads exactly as it does on Vercel. Secrets never belong here.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_API_ROOT_ALLOWLIST
ARG NEXT_PUBLIC_ASSET_CDN
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SIGNUP_OPEN
ARG NEXT_PUBLIC_CMS_BRAND
ARG NEXT_PUBLIC_FF_AUTO_BRANDING
ARG NEXT_PUBLIC_FF_SPORTS_PLAYER_STATS
ARG NEXT_PUBLIC_GROWTHBOOK_API_HOST
ARG NEXT_PUBLIC_GROWTHBOOK_CLIENT_KEY
ARG NEXT_PUBLIC_DEV_WS_ALLOW
ARG CSP_REPORTING_DISABLED
# The commit being built (there is no .git in the context).
ARG GIT_SHA

RUN case "${NEXT_PUBLIC_API_URL:-}" in \
      http://*/api/v1|https://*/api/v1) ;; \
      *) echo "FATAL: pass --build-arg NEXT_PUBLIC_API_URL=https://<api host>/api/v1 (got '${NEXT_PUBLIC_API_URL:-}')"; exit 1 ;; \
    esac

# The heap is the one CI builds web with.
RUN cd apps/web && \
    NEXT_PUBLIC_BUILD_SHA="${GIT_SHA:-}" NEXT_PUBLIC_GIT_COMMIT="${GIT_SHA:-}" \
    WEB_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=4096 \
    pnpm run build

# ═══════════════════════════════════════════════════════════════════════
# Stage 2 — runner: the traced server, the static files and public/.
# ═══════════════════════════════════════════════════════════════════════
FROM ${NODE_IMAGE} AS runner

# The same refresh line as the other two images; move all three together.
ARG OS_PACKAGES_REFRESHED=2026-12-02
RUN echo "os packages refreshed on ${OS_PACKAGES_REFRESHED}" && apk upgrade --no-cache

# No package manager in a production container (the API's SEC-005).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/lib/node_modules/corepack /usr/local/bin/corepack \
           /opt/yarn-v* /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    WEB_SELF_FETCH=loopback

WORKDIR /app
# .next/standalone keeps the repository's shape: node_modules/ and apps/web/.
# Next leaves .next/static and public/ out of it on purpose; both are needed.
COPY --from=builder /repo/apps/web/.next/standalone ./
COPY --from=builder /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /repo/apps/web/public ./apps/web/public

# The one directory the server writes to (resized images).
RUN mkdir -p apps/web/.next/cache && chown -R node:node apps/web/.next/cache

ARG GIT_SHA
# Release name for server-side Sentry.
ENV GIT_COMMIT_SHA=${GIT_SHA:-dev}

# ── Build-time assertions: fail the BUILD, not the deploy ──────────────────
RUN set -eu; \
    test -f apps/web/server.js || { echo "FATAL: standalone server.js missing"; exit 1; }; \
    test -f apps/web/public/sw-player.js || { echo "FATAL: public/ missing"; exit 1; }; \
    test -d apps/web/.next/static/chunks || { echo "FATAL: .next/static missing"; exit 1; }; \
    node -e "const {createRequire}=require('module'); \
      const next=createRequire('/app/apps/web/server.js').resolve('next/package.json'); \
      createRequire(next)('sharp')({create:{width:1,height:1,channels:3,background:'#000'}}).webp().toBuffer() \
        .catch((e)=>{console.error(e);process.exit(1)})" \
      || { echo "FATAL: sharp does not load from the traced tree"; exit 1; }; \
    if find /app -name '.env*' | grep -q .; then \
      find /app -name '.env*'; echo "FATAL: env files in the image"; exit 1; \
    fi; \
    for pm in pnpm npm npx yarn yarnpkg corepack; do \
      if command -v "$pm" >/dev/null 2>&1; then echo "FATAL: '$pm' is in the runtime image"; exit 1; fi; \
    done

USER node
EXPOSE 3000

# /api/build-info is public, answered by this server alone (no call to the API),
# and never cached: it proves the Node server is routing, not just listening.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/build-info',{signal:AbortSignal.timeout(4000)}).then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "apps/web/server.js"]
