#!/usr/bin/env bash
#
# rehearsal.sh — a private copy of VenueOS on this machine, and a customer's
# first day walked on it by a real browser. Nothing is mocked, nothing leaves
# the machine.
#
#   scripts/rehearsal.sh all      build, start, walk, stop (a few minutes)
#   scripts/rehearsal.sh build    build the API and the web app for the copy
#   scripts/rehearsal.sh up       start it with a fresh, seeded database
#   scripts/rehearsal.sh walk     run apps/web/tests/real against it (repeatable)
#   scripts/rehearsal.sh down     stop it
#
# WHY. Every spec in apps/web/tests/e2e answers the API itself, so a page and a
# server that both pass their own tests can still disagree. Run this before a
# release that touches sign-in, customer set-up, the owner console, pairing or
# publishing.
#
# Needs Node 22, PostgreSQL 16 (initdb, pg_ctl, psql) and redis-server on PATH.
# State: .rehearsal/ (gitignored). Ports: web 3210, API 8110, files 8120,
# PostgreSQL 55440, Redis 6391; REHEARSAL_PORT_SHIFT=1 moves all of them by one,
# for a second copy beside the first (set it for `build` too). Every process gets
# an EMPTY environment plus what is written here, so no mail, storage, payment or
# AI key of the caller can reach it. Uploads go to rehearsal-storage.cjs.

set -euo pipefail
# PostgreSQL on macOS refuses to start without a plain locale.
export LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE="$ROOT/.rehearsal"
SHIFT="${REHEARSAL_PORT_SHIFT:-0}"
WEB_PORT=$((3210 + SHIFT)) API_PORT=$((8110 + SHIFT)) FILES_PORT=$((8120 + SHIFT)) PG_PORT=$((55440 + SHIFT)) REDIS_PORT=$((6391 + SHIFT))
WEB="http://localhost:$WEB_PORT"
API="http://localhost:$API_PORT/api/v1"
FILES="http://localhost:$FILES_PORT"
DB="postgresql://rehearsal@127.0.0.1:$PG_PORT/rehearsal"

die() { echo "rehearsal: $*" >&2; exit 1; }
say() { echo "rehearsal: $*"; }
clean() { env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 LC_ALL=C "$@"; }
listener() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true; }
answers() { [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$1" || true)" = 200 ]; }
sql() { psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PG_PORT" -U rehearsal -d "$1" -c "$2" > /dev/null; }

# The API and the tools read settings files by themselves, and on the lead's
# machine those point at production. A copy that finds one does not start.
no_settings_files() {
  local f
  for f in .env .env.local apps/api/.env apps/api/.env.local apps/web/.env apps/web/.env.local packages/database/.env; do
    if [ -e "$ROOT/$f" ]; then die "$f exists, and this copy must not read real settings. Run it in a worktree without one."; fi
  done
}

build() {
  no_settings_files
  cd "$ROOT"
  say "building (packages, then API and web side by side)"
  clean DATABASE_URL="$DB" DIRECT_URL="$DB" pnpm run db:generate > /dev/null
  clean pnpm --filter "./packages/*" --if-present run build > /dev/null
  mkdir -p -m 700 "$STATE"
  (cd apps/api && clean pnpm run build) > "$STATE/build-api.log" 2>&1 & local api=$!
  (cd apps/web && rm -rf .next && clean node scripts/emit-locale-catalogs.cjs && clean NEXT_PUBLIC_API_URL="$API" NEXT_PUBLIC_SUPABASE_URL="$FILES" pnpm exec next build) > "$STATE/build-web.log" 2>&1 & local web=$!
  wait "$api" || { tail -20 "$STATE/build-api.log"; die "the API did not build"; }
  wait "$web" || { tail -20 "$STATE/build-web.log"; die "the web app did not build"; }
}

up() {
  local t p i
  no_settings_files
  for t in node pnpm initdb pg_ctl psql redis-server curl lsof; do command -v "$t" > /dev/null || die "$t is not on PATH"; done
  for p in $WEB_PORT $API_PORT $FILES_PORT $PG_PORT $REDIS_PORT; do
    if [ -n "$(listener "$p")" ]; then die "port $p is in use: 'scripts/rehearsal.sh down', or stop what runs there"; fi
  done
  [ -f "$ROOT/apps/api/dist/main.js" ] && grep -rqF "$API" "$ROOT/apps/web/.next/static" 2>/dev/null || die "nothing built for this copy: run 'scripts/rehearsal.sh build'"

  rm -rf "$STATE"
  mkdir -p -m 700 "$STATE"
  (umask 077; echo "Rh!$(node -p 'crypto.randomBytes(12).toString("hex")')7a" > "$STATE/owner-password")

  say "starting PostgreSQL and Redis"
  initdb -D "$STATE/pg" -U rehearsal -A trust > "$STATE/pg.log" 2>&1 || die "initdb failed, see $STATE/pg.log"
  pg_ctl -D "$STATE/pg" -w -l "$STATE/pg-server.log" \
    -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c max_connections=120" start > /dev/null || die "PostgreSQL did not start, see $STATE/pg-server.log"
  redis-server --port $REDIS_PORT --bind 127.0.0.1 --save "" --appendonly no --daemonize yes \
    --dir "$STATE" --pidfile "$STATE/redis.pid" --logfile "$STATE/redis.log" > /dev/null

  say "migrations and seed"
  sql postgres 'create database rehearsal'
  # Supabase's roles: the row-level-security migrations name them.
  for t in anon authenticated service_role; do sql rehearsal "create role $t"; done
  (cd "$ROOT/packages/database" && clean DATABASE_URL="$DB" DIRECT_URL="$DB" npx prisma migrate deploy) > "$STATE/migrate.log" 2>&1 || { tail -20 "$STATE/migrate.log"; die "a migration failed"; }
  (cd "$ROOT" && clean DATABASE_URL="$DB" DIRECT_URL="$DB" NODE_ENV=development SEED_PASSWORD="$(cat "$STATE/owner-password")" pnpm db:seed) > "$STATE/seed.log" 2>&1 || { tail -20 "$STATE/seed.log"; die "the seed failed"; }

  say "starting the file storage, the API and the web app"
  (cd "$ROOT/apps/api" && exec nohup env -i PATH="$PATH" node "$ROOT/scripts/rehearsal-storage.cjs" "$FILES_PORT" "$STATE/files") > "$STATE/files.log" 2>&1 < /dev/null &
  (cd "$ROOT/apps/api" && exec nohup env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" NODE_ENV=development PORT=$API_PORT \
    DATABASE_URL="$DB?connection_limit=10" DIRECT_URL="$DB" REDIS_URL="redis://127.0.0.1:$REDIS_PORT" \
    ALLOWED_ORIGINS="$WEB" PUBLIC_WEB_URL="$WEB" SUPABASE_URL="$FILES" SUPABASE_SERVICE_ROLE_KEY=rehearsal \
    AI_MODEL_SYNC_DISABLED=1 node dist/main.js) > "$STATE/api.log" 2>&1 < /dev/null &
  (cd "$ROOT/apps/web" && exec nohup env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" NODE_ENV=production \
    NEXT_PUBLIC_API_URL="$API" node node_modules/next/dist/bin/next start -p $WEB_PORT) > "$STATE/web.log" 2>&1 < /dev/null &
  for i in $(seq 1 90); do
    if answers "$API/health" && answers "$WEB/login"; then say "ready: $WEB (sign in as admin@springfield.edu, password in .rehearsal/owner-password)"; return 0; fi
    sleep 2
  done
  tail -20 "$STATE/api.log" "$STATE/web.log"
  die "the servers did not answer"
}

walk() {
  [ -f "$STATE/owner-password" ] && answers "$API/health" && answers "$WEB/login" || die "the copy is not running: 'scripts/rehearsal.sh up'"
  cd "$ROOT/apps/web"
  REHEARSAL_WEB="$WEB" REHEARSAL_STATE="$STATE" npx playwright test --config playwright.real.config.ts "$@"
}

down() {
  local p pid
  [ -d "$STATE" ] || return 0
  # Only what listens on this copy's own ports AND was started from this checkout.
  for p in $WEB_PORT $API_PORT $FILES_PORT; do
    pid="$(listener "$p")"
    if [ -n "$pid" ] && lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep -qF "n$ROOT/apps/"; then kill "$pid"; fi
  done
  if [ -f "$STATE/pg/postmaster.pid" ]; then pg_ctl -D "$STATE/pg" -m fast -w stop > /dev/null || true; fi
  pid="$(cat "$STATE/redis.pid" 2>/dev/null || true)"
  if [ -n "$pid" ] && [ "$pid" = "$(listener $REDIS_PORT)" ]; then kill "$pid"; fi
  say "stopped"
}

case "${1:-}" in
  all) build; trap down EXIT; up; walk;;
  build) build;;
  up) up;;
  walk) shift; walk "$@";;
  down) down;;
  *) sed -n '3,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2;;
esac
