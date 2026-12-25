# syntax=docker/dockerfile:1
#
# ── SEC-005 (2026-09-04) — THE RUNTIME IMAGE IS A PRODUCTION CLOSURE ──────
#
# The independent security assessment found the shipped container carrying
# 52 HIGH/CRITICAL advisories behind a `continue-on-error` Trivy step: CI
# was green while the image was red. A real local scan of the pre-fix image
# reproduced the number EXACTLY (52 = HIGH 50 + CRITICAL 2) and, crucially,
# said where they lived:
#
#     48 of 52  /root/.cache/node/corepack/v1/pnpm/9.0.0/**   (pnpm itself:
#               tar, brace-expansion, minimatch, cross-spawn, glob,
#               ip-address, pnpm)
#      2 of 52  /usr/local/lib/node_modules/npm/**            (pacote,
#               sigstore — npm as bundled in node:22-alpine)
#      2 of 52  /app/node_modules/.pnpm/**                    (deepmerge-ts
#               via @wdio/cli, js-yaml via eslintrc — BOTH devDependencies)
#
# So the fix was never "patch 52 packages". It was three structural facts:
#   (1) the runner had a PACKAGE MANAGER in it that nothing at runtime calls;
#   (2) the runner inherited node:22-alpine's bundled npm, also uncalled;
#   (3) the runner copied the BUILDER's node_modules — every devDependency
#       (eslint, jest, typescript, the nest/angular schematics) rode along.
#
# This file fixes all three. The final stage is assembled from a dedicated
# `proddeps` stage that only ever ran `pnpm install --prod`, plus the
# compiled `dist` output — no package manager, no dev toolchain, no source
# trees. See docs/research/2026-09-04-security-remediation/ for the
# before/after scan.
#
# ── WHAT MUST NOT REGRESS (CLAUDE.md "Deploy Reliability") ────────────────
# Every one of these has already broken a Railway deploy at least once:
#   • argon2 + bcrypt compile from C/C++ → the Alpine toolchain
#     (python3 make g++ openssl libc6-compat) must exist in EVERY stage that
#     runs `pnpm install`. That is now TWO stages, not one.
#   • the root `postinstall` runs `prisma generate` → the Prisma schema must
#     be on disk BEFORE `pnpm install`, in every installing stage.
#   • @cms/api-types, @cms/signage-design and @cms/scoreboard-cts resolve
#     via package.json `main` → `dist/index.js`; they must be BUILT before
#     the API, or the API crashes on `Unexpected token 'export'`.
#   • `scripts/railway-start.sh` executes the Prisma CLI on EVERY boot. It
#     used to have a `pnpm --filter @cms/database run db:deploy` last-resort
#     branch; this image no longer ships pnpm, so that branch is gone. The
#     replacement is STRONGER than a runtime fallback: the build now ASSERTS
#     the Prisma CLI, the generated client and the API entrypoint are all
#     present (see "BUILD-TIME BOOT ASSERTIONS" at the bottom). A missing
#     migrator now fails the BUILD instead of the 3am deploy.
#
# ── NODE 22 (2026-09-08) — Node 20 reached END OF LIFE on 2026-04-30 ──────
# Node 20 stopped receiving security patches, so the runtime that owns
# emergency delivery was running an unsupported interpreter. This image is
# now Node 22 LTS (maintenance through 2027-04-30). Node 24 was considered
# and deliberately NOT taken in this step: 22 is the smallest move that
# clears EOL, and it is also the floor every currently-blocked dependency
# asks for (>= 22.12.0), so the whole migration can be proved by BUILDING
# rather than by hoping. Rolling on to 24 later is then a digest swap.
#
# Base image is pinned BY DIGEST (SEC-005 required fix) — without it a scan
# result is not reproducible, because the tag can move between the run that
# was measured and the run that ships. This is the multi-arch INDEX digest
# for node:22-alpine, so it resolves on both the linux/amd64 CI runner and a
# linux/arm64 developer Mac; a single-platform digest would break one of
# them. Node v22.23.2 / Alpine 3.24.1 as of 2026-09-08.
#
# NOTE ON require(esm): SEC-013 moved sanitize-html to 2.17.7, whose
# htmlparser2@12 is ESM-only and loads only through Node's `require(esm)`
# support. That arrived as a backport in Node 20.19 and is UNFLAGGED from
# 22.12 onward, so 22.23.2 clears it with room to spare — but the constraint
# has not gone away, it has only moved: any replacement digest must still be
# Node >= 22.12. The runner's boot assertions below actually LOAD the
# sanitizer, so a violation fails the BUILD, but know it before you pick the
# digest.
#
# NOTE ON THE NATIVE MODULES: argon2 and bcrypt compile from C++ against the
# Node ABI, and a Node MAJOR bump changes that ABI (Node 20 = modules 115,
# Node 22 = modules 127). They are rebuilt from source in both installing
# stages, and the runner asserts `require('argon2')` actually loads — that
# assertion is the thing standing between an ABI mismatch and a 3am Railway
# "Application failed to respond".
#
# To roll it forward:
#   docker buildx imagetools inspect node:22-alpine   # take "Digest:"
# Since 2026-12-15 the tag names its Alpine release too (`-alpine3.24`), so a
# Node security roll changes the Node binary and nothing else: inspect
# node:22.X.Y-alpine3.24, not node:22-alpine, whose tag had moved on to Alpine
# 3.25 by then. Moving Alpine is its own change, built and booted on its own.
# Dependabot also opens a PR for this — see the `docker` block in
# .github/dependabot.yml.
#
# Interaction with ci.yml's "Pre-pull base image with retry" step: that step
# warms `node:22-alpine` by TAG. While the tag still points here, the pinned
# digest is served from that warm cache. Once the tag moves ahead of this
# pin, the pre-pull warms a different digest and this build pulls its own —
# one extra pull, no failure, and it self-heals the next time the pin is
# rolled.
ARG NODE_IMAGE=node:22.24.0-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75

# ═══════════════════════════════════════════════════════════════════════
# Stage 1 — builder. Full dev toolchain; compiles TypeScript to dist/.
#           Nothing from this stage's node_modules reaches the runner.
# ═══════════════════════════════════════════════════════════════════════
FROM ${NODE_IMAGE} AS builder

WORKDIR /app

# Native build toolchain — argon2 + bcrypt compile from C/C++ on install.
# Without these, `pnpm install` aborts inside Alpine with cryptic
# `node-gyp` failures and Railway shows "Application failed to respond".
RUN apk add --no-cache python3 make g++ openssl libc6-compat

# Enable corepack for pnpm support
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

# Copy configuration and package manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
# pnpm.patchedDependencies: the install fails without these files.
COPY patches/ ./patches/
COPY apps/api/package.json ./apps/api/package.json
COPY apps/api/tsconfig.json ./apps/api/tsconfig.json
COPY apps/api/tsconfig.build.json ./apps/api/tsconfig.build.json
COPY apps/api/nest-cli.json ./apps/api/nest-cli.json
COPY packages/database/package.json ./packages/database/package.json
COPY packages/api-types/package.json ./packages/api-types/package.json
COPY packages/signage-design/package.json ./packages/signage-design/package.json
COPY packages/scoreboard-cts/package.json ./packages/scoreboard-cts/package.json

# Prisma schema must exist before `pnpm install` because the root
# postinstall hook runs `prisma generate`. Without these files the
# whole install bails with "Could not find Prisma Schema".
COPY packages/database/prisma ./packages/database/prisma

# Install dependencies (frozen lockfile to ensure deterministic builds)
RUN pnpm install --frozen-lockfile

# Copy shared packages source
COPY packages/ ./packages/

# Re-generate Prisma Client now that the full packages tree is present
RUN cd packages/database && npx prisma generate

# Build the three workspace packages BEFORE the API. The API's compiled
# JS does `require("@cms/api-types")` which resolves via package.json
# `main` to `dist/index.js`. Without this, Node tries to parse the raw
# `src/index.ts` at runtime and crashes with `Unexpected token 'export'`.
RUN cd packages/api-types && pnpm run build
# @cms/signage-design — the AI-template art-director engine the API imports
# (ai.service.ts / art-director.ts). Must be built BEFORE the API or tsc
# fails with TS2307 "Cannot find module '@cms/signage-design'".
RUN cd packages/signage-design && pnpm run build
# @cms/scoreboard-cts — CTS timing/serial parser the API imports (sports
# swim-timing-feed.ts / sports.service.ts). Must be built BEFORE the API or
# tsc fails with TS2305 "no exported member 'SwimTimingSnapshot'" (the exact
# red-Docker-build that shipped 2026-07-01 when this line was missing).
RUN cd packages/scoreboard-cts && pnpm run build

# Copy API source
COPY apps/api/ ./apps/api/

# Build API
RUN cd apps/api && pnpm run build

# ═══════════════════════════════════════════════════════════════════════
# Stage 2 — proddeps. The PRODUCTION dependency closure, and nothing else.
#
# A separate stage rather than `pnpm prune --prod` inside the builder, for
# two reasons. First, it is provably clean: this tree was never populated
# with devDependencies, so no prune bug, stale symlink or leftover
# .tsbuildinfo can survive into the runner. Second, BuildKit runs it
# CONCURRENTLY with the builder, so the second argon2 compile is close to
# free in wall-clock terms.
#
# The manifest set copied here is deliberately IDENTICAL to the builder's.
# `apps/web/package.json` is absent from both, which is what keeps the web
# app's dependency graph (next, react, playwright) out of this image
# entirely — do not "helpfully" add it.
# ═══════════════════════════════════════════════════════════════════════
FROM ${NODE_IMAGE} AS proddeps

WORKDIR /app

# Same native toolchain rule as the builder — argon2 is a PRODUCTION
# dependency, so it compiles here too. Removing this line reproduces the
# original Railway "Application failed to respond" failure exactly.
RUN apk add --no-cache python3 make g++ openssl libc6-compat

RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
# pnpm.patchedDependencies: the install fails without these files.
COPY patches/ ./patches/
COPY apps/api/package.json ./apps/api/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY packages/api-types/package.json ./packages/api-types/package.json
COPY packages/signage-design/package.json ./packages/signage-design/package.json
COPY packages/scoreboard-cts/package.json ./packages/scoreboard-cts/package.json

# Prisma schema before install — same reason as the builder (root
# postinstall → `prisma generate`). Also the schema + migrations the
# runner needs for `prisma migrate deploy`, so it is copied once here and
# carried into the final stage with the rest of packages/.
COPY packages/database/prisma ./packages/database/prisma

# `@cms/database` is entered through `main: index.js` (a CJS re-export of
# @prisma/client plus the AppRole constants). It is source, not build
# output, so it comes from the repo rather than from the builder's dist.
COPY packages/database/index.js ./packages/database/index.js

# THE production install. `--prod` drops every devDependency; the lockfile
# stays frozen so this resolves to the same versions CI verified.
#
# `prisma` (the CLI) survives this on purpose: it was moved from
# devDependencies to dependencies of @cms/database precisely because
# scripts/railway-start.sh runs `prisma migrate deploy` on every boot.
# If a future edit moves it back, the BUILD-TIME BOOT ASSERTIONS in the
# runner stage fail the build rather than letting production find out.
RUN pnpm install --frozen-lockfile --prod

# pnpm's content-addressable store and metadata caches are build-time
# artifacts. Nothing at runtime reads them, and they are pure attack
# surface + image weight in a production container.
RUN rm -rf /root/.cache /root/.local/share/pnpm /root/.npm /tmp/* \
    && find /app/node_modules -name "*.md" -delete 2>/dev/null || true

# ═══════════════════════════════════════════════════════════════════════
# Stage 3 — runner. Compiled output + production dependencies. No package
#           manager, no compiler, no source trees.
# ═══════════════════════════════════════════════════════════════════════
FROM ${NODE_IMAGE} AS runner

WORKDIR /app

# Install OpenSSL for Prisma engine compatibility AND Chromium for the
# server-side URL renderer (proxy/renderer.service.ts). Puppeteer-core
# uses the system Chromium binary (no bundled browser download —
# that would add ~280MB; alpine's chromium-browser package is
# security-patched by the alpine maintainers).
#
# CHROMIUM AND FFMPEG STAY. They are not "extra weight to trim": the
# renderer and the poster/PDF paths run in THIS image, and
# MediaOptimizationService shells out to `ffmpeg` to re-encode signage
# video. A slim image that silently loses them would break the renderer
# and every uploaded video — the SEC-005 remediation is about removing
# what nothing calls, not about removing what the product needs. (Neither
# contributed a single finding to the 52; the whole backlog was
# JavaScript tooling.)
#
# Font packages: Chromium needs at least one usable font family or
# rendered pages display tofu/empty boxes. ttf-freefont covers basic
# Latin; nss/freetype/harfbuzz are runtime requirements documented
# by the Puppeteer Alpine setup guide.
#
# `freetype-dev` was in this list and is now gone: it is the HEADERS +
# static-library package for building against freetype. Nothing in a
# runtime image compiles against it; `freetype` itself (kept) is the
# shared library Chromium actually loads.
#
# THESE PACKAGES ARE ONLY AS FRESH AS THE LAST TIME THIS LAYER WAS BUILT
# (2026-11-21). They are not pinned - Alpine serves one version per branch -
# so each is whatever the mirror had when this layer was built. A builder
# that keeps layers between builds reuses this one for as long as the
# instruction and the base image are unchanged, so a Chromium or OpenSSL
# security update reaches production only when something here changes. CI
# ran this layer fresh on 2026-11-16 (its log shows the packages installing),
# so CI can be testing a newer Chromium than production runs, and nothing
# says so.
#
# Moving the date below changes the instruction, so the packages are fetched
# again. Move it when Alpine ships a security update this image needs; the
# build log prints "Installing chromium (<version>)". It is a refresh, not a
# pin. apps/renderer/Dockerfile carries the same line; move both together.
#
# 2026-11-21: moved for Chromium. Alpine 3.24 went from 156.0.8078.79-r0 to
# 158.0.8127.36-r0 between 2026-11-20T01:33Z and 2026-11-21T01:31Z, which
# closes CVE-2026-125350 (exploited in the wild; fixed in 157.0.8103.50). It is
# a two-major jump, not a patch, and the 158 package pulls 52 packages the 156
# one did not (gtk4.0, gstreamer and its plugins, mesa-gl, libcurl, tiff,
# openexr among them). The same refresh takes openssl, libssl3 and libcrypto3
# from 3.5.9-r0 to 3.5.9-r1. The full list is in
# docs/handoffs/2026-11-21-chromium-158.md.
#
# 2026-12-02: moved for busybox. CVE-2026-140044 (HIGH) is in busybox,
# busybox-binsh and ssl_client 1.37.0-r31, which come with the BASE image, not
# from the list below, and `apk add` never upgrades a package that is already
# installed - so moving the date alone could not fix it. `apk upgrade` now runs
# first, so every move refreshes the base image's own packages as well. Alpine
# 3.24 serves 1.37.0-r32 (the fixed version). The same move takes openssl,
# libssl3 and libcrypto3 from 3.5.9-r1 to 3.5.10-r0; Chromium is unchanged at
# 158.0.8127.36-r0. The CVE is in busybox's HTTP daemon, which this image
# never runs.
ARG OS_PACKAGES_REFRESHED=2026-12-02
RUN echo "os packages refreshed on ${OS_PACKAGES_REFRESHED}" && apk upgrade --no-cache && apk add --no-cache \
    openssl \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont \
    font-noto \
    ffmpeg \
    libheif-tools
# ffmpeg: server-side video transcode in MediaOptimizationService. Signage
# video uploaded at phone bitrate (40MB+) is re-encoded to ~1080p H.264 so a
# screen isn't re-streaming tens of MB per loop. ~30MB added to the image.
# The same package ships `ffprobe` (checked against the Alpine package index:
# /usr/bin/ffprobe is owned by community/ffmpeg on v3.22), which
# VideoPosterService uses to read every uploaded video's dimensions and
# duration into Asset.processingMeta (2026-09-24). Do not swap ffmpeg for a
# slimmer split package without checking ffprobe survives — the boot check
# further down hard-fails the build without it.
#
# libheif-tools (2026-10-05): `heif-dec`, which turns an uploaded iPhone photo
# (HEIC) into a JPEG before the asset exists (apps/api/src/assets/heif-convert.ts).
# Chosen over ffmpeg by MEASURING on this base image with HEICs from Apple's own
# encoder: both stitch the 512×512 tile grid and apply the `irot` rotation, but
# ffmpeg 8.1.2 drops the Display-P3 colour profile (the photo comes out washed
# out) and heif-dec keeps it. sharp's prebuilt libvips cannot decode HEVC at
# all. The package pulls libheif with its libde265 (HEVC) and dav1d (AV1)
# decoder plugins — ~3 MB; Alpine's install_if adds the encoder plugins for
# libraries ffmpeg already brought (x265, aom, …), which the build check below
# borrows to make its own test HEIC. Nothing at runtime encodes.

# Drop the package managers node:22-alpine bundles. Nothing in this image
# invokes npm, npx or yarn at runtime (verified: the only child processes the
# API spawns are `ffmpeg`/`ffprobe`, `heif-dec` and `gh`), npm's vendored pacote/sigstore accounted
# for 2 of the original 52 findings, and a package manager sitting in a
# production container is a live "fetch and execute arbitrary code" primitive
# for anyone who reaches RCE in the app. Node itself needs neither to run.
#
# NOT removed, and deliberately so: /usr/bin/python3. It arrives as a
# TRANSITIVE dependency of Chromium (chromium -> at-spi2-core -> python3,
# confirmed with `apk info --rdepends python3` in the built image), so
# deleting it would break the renderer's accessibility bus for ~25 MiB. It
# contributed zero findings to the scan.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /opt/yarn-v* /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Tell Puppeteer where Chromium lives (it won't try to download its
# own bundled binary). Used by RendererService.launchBrowser.
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

ENV NODE_ENV=production

# ── The production dependency closure (from proddeps, never the builder) ──
# Copied as whole trees so pnpm's relative symlinks (node_modules/.pnpm/…
# ← packages/*/node_modules/*) resolve exactly as they did at install time.
# `packages/` arrives from proddeps rather than the builder because that
# copy contains ONLY manifests, the Prisma schema/migrations, index.js and
# node_modules — no `src/`.
COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=proddeps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=proddeps /app/packages ./packages

# ── Manifests the Node resolver reads at require() time ──
COPY --from=proddeps /app/package.json ./package.json
COPY --from=proddeps /app/apps/api/package.json ./apps/api/package.json

# ── Compiled output ONLY. No apps/api/src, no packages/*/src. ──
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/api-types/dist ./packages/api-types/dist
COPY --from=builder /app/packages/signage-design/dist ./packages/signage-design/dist
COPY --from=builder /app/packages/scoreboard-cts/dist ./packages/scoreboard-cts/dist

# Boot wrapper that runs `prisma migrate deploy` before booting the
# API. Kept in scripts/ so Railway's startCommand stays a one-liner
# and so the boot logic is easy to test locally with
# `docker run educms-api scripts/railway-start.sh`.
COPY --chmod=0755 scripts/railway-start.sh ./scripts/railway-start.sh

# ── Database TLS trust anchor (2026-09-08) ────────────────────────────────
# Supabase's PUBLIC root CA, so the API can VERIFY the database server's
# identity instead of merely encrypting to it.
#
# Production runs `sslmode=require`: encrypted, but the server is never
# authenticated, so anything that can get in the path can present its own
# certificate and read every query. The obvious fix — `sslmode=verify-full`
# with `sslrootcert=` — DOES NOT WORK, and worse, does not fail either:
# measured on this exact base image with Prisma 5.22.0, a connection string
# carrying `sslmode=verify-full` and a deliberately WRONG root CA connected
# happily, as did `verify-ca`, as did `verify-full` with no CA at all. Prisma's
# Rust engine parses its OWN parameter vocabulary and silently drops libpq
# spellings it does not recognise. Shipping that would have bought a
# security-review checkbox and zero security.
#
# What actually verifies is `sslaccept=strict` + `sslcert=<CA path>`, and it is
# verify-FULL: with the wrong CA it fails `certificate verify failed`, and with
# the right CA but a hostname outside the certificate's SAN it fails
# `(hostname mismatch)`. Confirmed against the real production endpoint too.
# Full evidence table: packages/database/certs/README.md.
#
# The CA is COPIED here rather than downloaded at build time on purpose: it is
# a public trust anchor, not a secret, and a production image must not depend
# on a third-party S3 URL still being up.
#
# The directory is created EXPLICITLY, and that is not busywork. `COPY --chmod`
# applies its mode to directories it has to create as well as to the file, so
# `COPY --chmod=0644` alone produced `drw-r--r-- /etc/ssl/venueos` — a
# directory with no execute bit, which cannot be traversed. The file was 0644
# and still unreadable: as `USER node` the engine failed with
# `cert file not found (Permission denied)`, which would have surfaced as a
# failed BOOT the first time someone actually enabled `sslaccept=strict`.
# 0755 on the directory, 0644 on a public certificate.
RUN mkdir -p /etc/ssl/venueos && chmod 0755 /etc/ssl/venueos
COPY --chmod=0644 packages/database/certs/supabase-prod-ca-2021.crt \
     /etc/ssl/venueos/supabase-prod-ca-2021.crt

# ── BUILD-TIME BOOT ASSERTIONS ────────────────────────────────────────────
# Everything a boot cannot survive without, checked while it is still cheap
# to fail. Most of these were, at some point, the cause of a real failed
# deploy, and every one of them was previously only discoverable AT BOOT —
# CLAUDE.md's Deploy Reliability section is explicit that the docker-build
# smoke ran with SKIP_MIGRATE=true, so the migrate path was the one path CI
# never exercised. Asserting here turns each into a failed BUILD instead.
#
# These are cheap (sub-second) and they are the thing that makes the
# aggressive pruning above safe: if a future edit drops something the
# runtime needs, the build says so by name.
RUN set -eu; \
    test -x ./packages/database/node_modules/.bin/prisma \
      || { echo "FATAL: Prisma CLI missing from the production closure — scripts/railway-start.sh cannot run 'migrate deploy'. Is 'prisma' still in packages/database dependencies (not devDependencies)?"; exit 1; }; \
    test -f ./packages/database/prisma/schema.prisma \
      || { echo "FATAL: Prisma schema not present at packages/database/prisma/schema.prisma"; exit 1; }; \
    test -d ./packages/database/prisma/migrations \
      || { echo "FATAL: Prisma migrations directory missing — 'migrate deploy' would silently apply nothing"; exit 1; }; \
    test -f ./apps/api/dist/main.js \
      || { echo "FATAL: API entrypoint apps/api/dist/main.js missing"; exit 1; }; \
    test -f ./apps/api/dist/proxy/render-worker.js \
      || { echo "FATAL: the SEC-006 render worker is missing from the build. RendererService forks apps/api/dist/proxy/render-worker.js per render; without it every /api/v1/proxy/web request silently serves the safeFetch fallback and SSR is dead in production."; exit 1; }; \
    ( cd /app/apps/api && VENUEOS_RENDER_WORKER= node -e "require('./dist/proxy/render-worker.js')" ) \
      || { echo "FATAL: the render worker module failed to load (or tried to start a browser on import). It must be inert unless VENUEOS_RENDER_WORKER=1 AND it was forked with an IPC channel."; exit 1; }; \
    ( cd /app/apps/api && node -e "require.resolve('puppeteer-core')" ) \
      || { echo "FATAL: puppeteer-core is not in the production closure — the render worker cannot launch Chromium."; exit 1; }; \
    test -f ./packages/database/index.js \
      || { echo "FATAL: @cms/database entrypoint index.js missing"; exit 1; }; \
    echo "[dockerfile] loading every workspace package from the production closure"; \
    node -e "require('/app/packages/database')" \
      || { echo "FATAL: @cms/database (and through it @prisma/client) failed to load"; exit 1; }; \
    node -e "require('/app/packages/api-types')" \
      || { echo "FATAL: @cms/api-types failed to load — is packages/api-types/dist in the image?"; exit 1; }; \
    node -e "require('/app/packages/scoreboard-cts')" \
      || { echo "FATAL: @cms/scoreboard-cts failed to load"; exit 1; }; \
    node -e "require('/app/packages/signage-design')" \
      || { echo "FATAL: @cms/signage-design failed to load"; exit 1; }; \
    echo "[dockerfile] loading the API's own native + ESM-interop dependencies"; \
    ( cd /app/apps/api && node -e "require('argon2')" ) \
      || { echo "FATAL: argon2 failed to load. It compiles from C/C++ during install — check the Alpine toolchain (python3 make g++ openssl libc6-compat) in the proddeps stage."; exit 1; }; \
    ( cd /app/apps/api && node -e "const p=require('./dist/security/sanitization.pipe.js'); if(!p.SanitizationPipe) throw new Error('SanitizationPipe export missing');" ) \
      || { echo "FATAL: the HTML sanitizer failed to load. SEC-013 moved sanitize-html to 2.17.7, whose htmlparser2@12 is ESM-only — it loads only through Node's require(esm) backport, i.e. Node >= 20.19. If the base image was rolled back below that, this is why."; exit 1; }; \
    for pm in pnpm npm npx yarn yarnpkg; do \
      if command -v "$pm" >/dev/null 2>&1; then \
        echo "FATAL: '$pm' is back in the runtime image. SEC-005: 48 of the original 52 findings came from the bundled pnpm and 2 more from npm, and a package manager in a production container is a ready-made fetch-and-execute primitive."; \
        exit 1; \
      fi; \
    done; \
    test -x /usr/bin/chromium-browser \
      || { echo "FATAL: Chromium missing — the /proxy/web renderer and poster/PDF paths need it"; exit 1; }; \
    command -v ffmpeg >/dev/null 2>&1 \
      || { echo "FATAL: ffmpeg missing — MediaOptimizationService shells out to it"; exit 1; }; \
    command -v ffprobe >/dev/null 2>&1 \
      || { echo "FATAL: ffprobe missing — VideoPosterService reads every uploaded video's dimensions/duration with it and VideoTranscodeWorker probes every transcode input/output (Alpine's ffmpeg package ships it; a slimmer split package would drop it)"; exit 1; }; \
    ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx264 \
      || { echo "FATAL: this ffmpeg has no libx264 encoder — the signage video profile is H.264 High (storage/video-transcode)"; exit 1; }; \
    ffmpeg -hide_banner -h filter=scale 2>/dev/null | grep -q out_transfer \
      || { echo "FATAL: this ffmpeg's scale filter has no out_transfer option (ffmpeg < 8) — the signage transcode converts HDR10 / HLG / BT.2020 / BT.601 / full-range sources to BT.709 with scale=out_transfer=…:out_primaries=… (storage/video-transcode/transcode-profile.ts buildTranscodeArgs); without it EVERY conversion fails and non-screen-safe uploads are served as uploaded"; exit 1; }; \
    ffmpeg -hide_banner -filters 2>/dev/null | grep -q bwdif \
      || { echo "FATAL: this ffmpeg has no bwdif filter — an interlaced upload is deinterlaced with it before it is scaled (storage/video-transcode/transcode-profile.ts buildTranscodeArgs); without it every interlaced source fails to convert"; exit 1; }; \
    command -v heif-dec >/dev/null 2>&1 \
      || { echo "FATAL: heif-dec missing — every uploaded iPhone photo (HEIC) is converted to JPEG with it before the asset exists (apps/api/src/assets/heif-convert.ts); without it every HEIC upload is refused. Alpine package: libheif-tools"; exit 1; }; \
    heif-dec --list-decoders 2>/dev/null | grep -q libde265 \
      || { echo "FATAL: heif-dec has no HEVC decoder plugin (libheif-libde265) — it would refuse every iPhone photo with 'No decoding plugin installed for this compression format: HEVC'"; exit 1; }; \
    echo "[dockerfile] heif-dec $(heif-dec --version 2>/dev/null | head -1): decoding a HEIC made right here"; \
    if heif-enc --list-encoders 2>/dev/null | grep -q x265; then \
      ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=1280x960 -frames:v 1 -update 1 /tmp/heic-selftest.png \
        && heif-enc -q 50 -o /tmp/heic-selftest.heic /tmp/heic-selftest.png \
        && heif-dec --quiet --tile-threads 2 --codec-threads 1 --png-compression-level 1 /tmp/heic-selftest.heic /tmp/heic-selftest-out.png \
        && [ "$(ffprobe -v error -show_entries stream=width,height -of csv=p=0 /tmp/heic-selftest-out.png)" = "1280,960" ] \
        || { echo "FATAL: heif-dec could not decode a HEIC this image encoded itself (1280x960 round trip) — HEIC uploads would all be refused"; exit 1; }; \
      rm -f /tmp/heic-selftest.png /tmp/heic-selftest.heic /tmp/heic-selftest-out.png; \
    else \
      echo "[dockerfile] no HEVC encoder plugin to make a test HEIC with — the decoder plugin check above stands alone"; \
    fi; \
    echo "[dockerfile] verifying the pinned Supabase root CA"; \
    test -r /etc/ssl/venueos/supabase-prod-ca-2021.crt \
      || { echo "FATAL: the database TLS trust anchor is missing from the image. Any DATABASE_URL carrying sslaccept=strict&sslcert=/etc/ssl/venueos/supabase-prod-ca-2021.crt would fail to connect AT BOOT."; exit 1; }; \
    ca_sha="$(openssl x509 -in /etc/ssl/venueos/supabase-prod-ca-2021.crt -outform DER | sha256sum | cut -d' ' -f1)"; \
    [ "$ca_sha" = "807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa" ] \
      || { echo "FATAL: the pinned Supabase root CA is NOT the certificate this image expects."; \
           echo "  expected sha256(DER) 807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa"; \
           echo "  got                  ${ca_sha}"; \
           echo "  This is the trust anchor the API uses to authenticate the database server."; \
           echo "  Do NOT 'fix' this by updating the digest to match the file. Establish out-of-band"; \
           echo "  what the file is first — see packages/database/certs/README.md."; exit 1; }; \
    if ! openssl x509 -in /etc/ssl/venueos/supabase-prod-ca-2021.crt -checkend 15552000 -noout >/dev/null 2>&1; then \
      echo "[dockerfile] WARNING: the pinned Supabase root CA expires within 180 days."; \
      echo "  Once it lapses, every connection using sslaccept=strict fails at once."; \
      echo "  Add the replacement root to packages/database/certs/ BEFORE that date."; \
    fi; \
    echo "[dockerfile] production closure assertions passed"

# Execute as unprivileged node user
USER node

# ── Assertions that must run AS THE RUNTIME USER ──────────────────────────
# Everything asserted above ran as root, which is exactly why the database TLS
# trust anchor needs a second check down here. Root could read it; `node` could
# not, because the directory COPY created had no traverse bit. A root-only
# `test -r` reported success on an image where the API would have failed to
# boot. Anything whose correctness depends on WHO is reading it belongs in this
# block, not that one.
RUN set -eu; \
    test -r /etc/ssl/venueos/supabase-prod-ca-2021.crt \
      || { echo "FATAL: the database TLS trust anchor is not readable by USER node."; \
           echo "  /etc/ssl/venueos/supabase-prod-ca-2021.crt exists but this user cannot open it."; \
           echo "  Check the DIRECTORY mode as well as the file's — COPY --chmod applies its mode"; \
           echo "  to directories it creates too, and a directory without +x cannot be traversed."; \
           echo "  A DATABASE_URL carrying sslaccept=strict would fail at BOOT with"; \
           echo "  'cert file not found (Permission denied)'."; exit 1; }; \
    openssl x509 -in /etc/ssl/venueos/supabase-prod-ca-2021.crt -noout -subject >/dev/null \
      || { echo "FATAL: the pinned CA is present and readable but is not a parseable certificate."; exit 1; }; \
    heif-dec --list-decoders 2>/dev/null | grep -q libde265 \
      || { echo "FATAL: USER node cannot load heif-dec's HEVC decoder plugin — the API runs it as this user to convert HEIC uploads"; exit 1; }; \
    t="$(mktemp -d)" && test -w "$t" && rmdir "$t" \
      || { echo "FATAL: USER node cannot create a temp directory — the HEIC converter and the video transcode work in one"; exit 1; }; \
    echo "[dockerfile] runtime-user assertions passed"

EXPOSE 8080

# Default CMD — Railway overrides this via railway.json's startCommand
# (which calls scripts/railway-start.sh). Kept here as the safe
# fallback for `docker run` without an override.
CMD ["./scripts/railway-start.sh"]
