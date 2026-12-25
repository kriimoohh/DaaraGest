#!/usr/bin/env bash
# Vérification complète en local, sur une base jetable. N'utilise JAMAIS une base existante : DATABASE_URL
# est imposée ici, quelle que soit la valeur de l'environnement ou des fichiers .env.
#   bash .claude/skills/verify/scripts/local.sh [--sans-navigateur | --navigateur-seul] [--garder]
# --garder : laisse tourner l'API, le site et la base (Ctrl+C pour tout arrêter).
set -uo pipefail
RACINE=$(cd "$(dirname "$0")/../../../.." && pwd); ICI="$RACINE/.claude/skills/verify/scripts"
NAVIGATEUR=1; GARDER=0; CONTROLES=1
for a in "$@"; do case $a in --sans-navigateur) NAVIGATEUR=0;; --garder) GARDER=1;; --navigateur-seul) CONTROLES=0;; *) echo "Option inconnue : $a"; exit 2;; esac; done
SORTIE=${VERIFY_SORTIE:-$(mktemp -d /tmp/dg-verify.XXXXXX)}; mkdir -p "$SORTIE"; PGD=; CONTENEUR=; PIDS=()
libre() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PG_PORT=$(libre); API_PORT=$(libre); WEB_PORT=$(libre)

en_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$1"; else bash -c "$1"; fi; }
nettoyer() {
  trap - EXIT INT TERM
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; wait 2>/dev/null
  [ -n "$CONTENEUR" ] && docker rm -f "$CONTENEUR" >/dev/null 2>&1
  if [ -n "$PGD" ]; then en_pg "'$PG_BIN/pg_ctl' -D '$PGD/d' -m immediate stop" >/dev/null 2>&1; rm -rf "$PGD"; fi
}
trap nettoyer EXIT; trap 'exit 130' INT TERM

ECHECS=0
bilan() { # nom, code, début
  if [ "$2" = 0 ]; then printf '  ok     %-34s %3ss\n' "$1" $((SECONDS-$3)); else ECHECS=$((ECHECS+1)); printf '  ÉCHEC  %-34s %3ss  voir %s\n' "$1" $((SECONDS-$3)) "$SORTIE/$1.log"; fi; }
etape() { local n=$1 d=$SECONDS; shift; ( "$@" ) >"$SORTIE/$n.log" 2>&1; local c=$?; bilan "$n" $c $d; [ $c = 0 ] || { tail -15 "$SORTIE/$n.log"; exit 1; }; }

echo "Résultats : $SORTIE"
for d in backend frontend; do [ -d "$RACINE/$d/node_modules" ] || etape "npm-ci-$d" npm --prefix "$RACINE/$d" ci; done

# ── Base jetable : PostgreSQL installé, sinon Docker ──
PG_BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1); [ -n "$PG_BIN" ] || PG_BIN=$(dirname "$(command -v initdb 2>/dev/null)" 2>/dev/null)
if [ -x "$PG_BIN/initdb" ]; then
  PGD=$(mktemp -d /tmp/dg-verify-pg.XXXXXX); [ "$(id -u)" = 0 ] && chown postgres "$PGD"
  etape postgres en_pg "cd / && '$PG_BIN/initdb' -D '$PGD/d' -U test -A trust -E UTF8 --locale=C.UTF-8 && '$PG_BIN/pg_ctl' -D '$PGD/d' -w -l '$PGD/log' -o '-p $PG_PORT -c listen_addresses=127.0.0.1 -k $PGD -c fsync=off' start"
elif docker info >/dev/null 2>&1; then
  CONTENEUR=dg-verify-$$; etape postgres docker run -d --name "$CONTENEUR" -e POSTGRES_USER=test -e POSTGRES_HOST_AUTH_METHOD=trust -p "127.0.0.1:$PG_PORT:5432" postgres:16
else echo "Il faut PostgreSQL (initdb) ou Docker."; exit 2; fi
BASE="postgresql://test:test@127.0.0.1:$PG_PORT"
export JWT_SECRET=verify-jwt-secret-jetable-32-caracteres-mini QR_SECRET=verify-qr-secret-jetable-32-caracteres-mini
export VAPID_PUBLIC_KEY= VAPID_PRIVATE_KEY= SENTRY_DSN= COOKIE_DOMAIN= RLS_ACTIF=true FRONTEND_URL=
export CORS_ORIGIN="http://localhost:$WEB_PORT"
if [ -z "${PUPPETEER_EXECUTABLE_PATH:-}" ] && [ -x /opt/pw-browsers/chromium ]; then export PUPPETEER_EXECUTABLE_PATH=/opt/pw-browsers/chromium; fi
cd "$RACINE/backend"
bases() { local i; for i in $(seq 60); do node -e '
  const {PrismaClient}=require("@prisma/client");const p=new PrismaClient({datasourceUrl:process.argv[1]});
  (async()=>{for(const b of ["vide","app","itest"])await p.$executeRawUnsafe(`CREATE DATABASE dg_verify_${b}`);await p.$disconnect()})().catch(e=>{console.error(e.message);process.exit(1)})' "$BASE/postgres" && return 0; sleep 1; done; return 1; }
etape prisma-generate npx prisma generate
etape bases bases

# ── Migrations depuis zéro, seed de développement et seed de production (deux passages chacun) ──
preparer() { export DATABASE_URL="$BASE/dg_verify_$1"; npx prisma migrate deploy || return 1; shift; for c in "$@"; do $c || return 1; $c || return 1; done; }
export ADMIN_INITIAL_PASSWORD=Verify-2026-x1! ETABLISSEMENT_CODE=VER
etape migrations-seed preparer app "npx tsx prisma/seed.ts"
etape migrations-seed-prod preparer vide "node prisma/seed-prod.cjs"
etape migrations-itest preparer itest

# ── Contrôles indépendants, en parallèle ──
lint_back() { npm run lint --silent; }
types_back() { npx tsc --noEmit; }
build_back() { npx tsc -p tsconfig.json --outDir "$SORTIE/api"; }
unit_back() { NODE_ENV=test npm test; }
itests() { NODE_ENV=test DATABASE_URL="$BASE/dg_verify_itest" npm run test:integration; }
types_front() { cd "$RACINE/frontend" && npx tsc --noEmit; }
unit_front() { cd "$RACINE/frontend" && npm test; }
build_front() { cd "$RACINE/frontend" && VITE_API_URL="http://localhost:$API_PORT" VITE_SENTRY_DSN= npx vite build --outDir "$SORTIE/site" --emptyOutDir; }
NOMS=(); TRAVAUX=()
lancer() { NOMS+=("$1"); ( d=$SECONDS; "$2"; echo "$? $((SECONDS-d))" >"$SORTIE/$1.code" ) >"$SORTIE/$1.log" 2>&1 & TRAVAUX+=($!); }
lancer build-frontend build_front
if [ $CONTROLES = 1 ]; then
  lancer lint lint_back; lancer types-backend types_back; lancer types-frontend types_front
  lancer build-backend build_back; lancer integration itests
  wait "${TRAVAUX[@]:0:5}"
  lancer tests-backend unit_back; lancer tests-frontend unit_front
fi
wait "${TRAVAUX[@]}"
for n in "${NOMS[@]}"; do read -r c t <"$SORTIE/$n.code" 2>/dev/null || { c=1; t=0; }; bilan "$n" "$c" $((SECONDS-t)); grep -hE '^\s+Tests ' "$SORTIE/$n.log" | sed 's/^/         /'; done

# ── Parcours dans le navigateur : API et site compilés, avec les en-têtes de frontend/nginx.conf ──
if [ $NAVIGATEUR = 1 ] && [ -f "$SORTIE/site/index.html" ]; then
  NODE_ENV=development DATABASE_URL="$BASE/dg_verify_app" PORT=$API_PORT node --import tsx src/server.ts >"$SORTIE/api.log" 2>&1 & PIDS+=($!)
  node "$ICI/site.cjs" "$SORTIE/site" "$WEB_PORT" "http://localhost:$API_PORT" "$RACINE/frontend/nginx.conf" >"$SORTIE/site.log" 2>&1 & PIDS+=($!)
  for i in $(seq 60); do curl -fs -o /dev/null "http://localhost:$API_PORT/health" && break; sleep 0.5; done
  d=$SECONDS; node "$ICI/parcours.cjs" "http://localhost:$WEB_PORT" "http://localhost:$API_PORT" "$SORTIE/captures" 2>&1 | tee "$SORTIE/parcours.log"; bilan parcours "${PIPESTATUS[0]}" $d
  if [ $GARDER = 1 ]; then echo "Site : http://localhost:$WEB_PORT   API : http://localhost:$API_PORT   (Ctrl+C pour arrêter)"; wait; fi
fi
[ $ECHECS = 0 ] && echo "TOUT EST BON" || echo "$ECHECS ÉCHEC(S)"; exit $((ECHECS>0))
