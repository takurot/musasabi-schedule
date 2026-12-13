#!/bin/sh
set -eu

mkdir -p .wrangler
case "${MUSASABI_E2E_STATE:-}" in
  e2e-????????-????-????-????-????????????) ;;
  *) exit 2 ;;
esac
case "$MUSASABI_E2E_STATE" in
  *[!0-9a-f-]*) exit 2 ;;
esac
state="$PWD/.wrangler/$MUSASABI_E2E_STATE"
mkdir "$state"
trap 'rm -rf "$state"' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

npm run db:migrate:local -- --persist-to "$state"
npm run db:seed:local -- --persist-to "$state"
printf '%s\n' 'synthetic e2e password' | node scripts/create-team-login.mjs --local "$state" team-musasabi-demo admin e2e-admin
printf '%s\n' 'synthetic general password' | node scripts/create-team-login.mjs --local "$state" team-musasabi-demo general e2e-general
npx --no-install wrangler d1 execute DB --local --persist-to "$state" --file tests/e2e/session-team.sql
printf '%s\n' 'synthetic second team password' | node scripts/create-team-login.mjs --local "$state" team-e2e-other general e2e-other
npx --no-install wrangler dev --config tests/e2e/wrangler.jsonc --local --persist-to "$state" --ip 127.0.0.1 --port 4173
