#!/usr/bin/env bash
# Production build + restart that keeps the site up while it builds.
#
# `.next` is a symlink to one of two build folders, `.next-a` and `.next-b`. The build goes into the
# folder that isn't serving, `.next` is switched over to it and the pm2 app restarts, so the site is
# down for the restart (seconds) instead of the whole build (minutes). The previous build stays in the
# other folder:
#
#   bash ./scripts/deploy.sh             build, switch, restart; rolls back by itself if the app doesn't come up
#   bash ./scripts/deploy.sh --rollback  switch back to the previous build and restart (no build)
#
# A rollback only restores the build. When the dependencies changed since then, check out the old commit,
# reinstall and deploy instead. The first run turns a plain `.next` folder into the second slot.
set -euo pipefail

cd "$(dirname "$0")/.."

APP_NAME="${PM2_APP_NAME:-liberstake-market}"
PORT="${PORT:-3001}"
HEALTH_URL="http://127.0.0.1:${PORT}/api/graphql"
HEALTH_TIMEOUT_SECONDS="${DEPLOY_HEALTH_TIMEOUT_SECONDS:-180}"

log() {
  printf '[deploy %s] %s\n' "$(date -Iseconds)" "$*"
}

# Prints the slot `.next` points at, or nothing when `.next` is a plain folder or missing.
active_slot() {
  if [[ -L .next ]]; then
    basename "$(readlink .next)"
  fi
}

other_slot() {
  if [[ "$1" == ".next-a" ]]; then
    printf '.next-b\n'
  else
    printf '.next-a\n'
  fi
}

# Replaces the `.next` symlink in one rename, so the path is never missing.
point_next_at() {
  ln -sfn "$1" .next.tmp
  mv -T .next.tmp .next
}

restart_app() {
  if pm2 describe "${APP_NAME}" >/dev/null 2>&1; then
    pm2 restart "${APP_NAME}"
  else
    pm2 start pnpm --name "${APP_NAME}" -- start
    pm2 save
  fi
}

wait_until_healthy() {
  local deadline=$(( SECONDS + HEALTH_TIMEOUT_SECONDS ))
  local status

  sleep 3

  while (( SECONDS < deadline )); do
    status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST \
      -H 'content-type: application/json' --data '{"query":"{__typename}"}' "${HEALTH_URL}" || true)"

    if [[ "${status}" == "200" ]]; then
      return 0
    fi

    sleep 2
  done

  return 1
}

switch_to() {
  local slot="$1"

  point_next_at "${slot}"
  log "Restarting ${APP_NAME} on ${slot}."
  restart_app
}

if [[ "${1:-}" == "--rollback" ]]; then
  active="$(active_slot)"

  if [[ -z "${active}" ]]; then
    log "No previous build: .next is not a slot symlink yet."
    exit 1
  fi

  previous="$(other_slot "${active}")"

  if [[ ! -s "${previous}/BUILD_ID" ]]; then
    log "No previous build in ${previous}."
    exit 1
  fi

  switch_to "${previous}"

  if wait_until_healthy; then
    log "Rolled back to ${previous}."
    exit 0
  fi

  log "${APP_NAME} did not answer on ${HEALTH_URL} after the rollback."
  exit 1
fi

active="$(active_slot)"
target="$(other_slot "${active}")"
previous="$(other_slot "${target}")"

# `next build` rewrites these for its build folder. Put the tracked versions back afterwards, so the
# checkout stays clean and later pulls don't refuse.
generated_backup="$(mktemp -d)"
cp -p next-env.d.ts tsconfig.json "${generated_backup}/"

restore_generated_files() {
  cp -p "${generated_backup}/next-env.d.ts" "${generated_backup}/tsconfig.json" .
  rm -rf "${generated_backup}"
}

trap restore_generated_files EXIT

if [[ -n "${active}" ]]; then
  serving="${active}"
elif [[ -e .next ]]; then
  serving="a plain .next folder"
else
  serving="no build yet"
fi

log "Serving from ${serving}. Building into ${target}."
NEXT_DIST_DIR="${target}" nice -n 10 pnpm build
test -s "${target}/BUILD_ID"
log "Built ${target} (BUILD_ID $(cat "${target}/BUILD_ID"))."

if [[ -e .next && ! -L .next ]]; then
  # First run: the plain folder that is serving now becomes the previous slot.
  rm -rf "${previous}"
  mv .next "${previous}"
fi

switch_to "${target}"

if wait_until_healthy; then
  log "Live on ${target}. The previous build is in ${previous}."
  exit 0
fi

log "${APP_NAME} did not answer on ${HEALTH_URL} within ${HEALTH_TIMEOUT_SECONDS}s."

if [[ -s "${previous}/BUILD_ID" ]]; then
  log "Rolling back to ${previous}."
  switch_to "${previous}"

  if wait_until_healthy; then
    log "Rolled back to ${previous}. The failed build is in ${target}."
  else
    log "The rollback did not come up either. Check: pm2 logs ${APP_NAME}"
  fi
fi

exit 1
