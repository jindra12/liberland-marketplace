#!/usr/bin/env bash

set -euo pipefail

MODE="${1:-run}"
CRON_PID=""

load_env_file() {
  local env_file="$1"

  if [[ ! -f "$env_file" ]]; then
    return
  fi

  set -a
  # shellcheck disable=SC1090
  source "$env_file"
  set +a
}

# Development files must not leak into production: a PORT in .env.development.local once pointed the
# production loop at a port nothing listens on, so the rates were never refreshed.
load_env_file ".env"
if [[ "${NODE_ENV:-}" != "production" ]]; then
  load_env_file ".env.development"
fi
load_env_file ".env.local"
if [[ "${NODE_ENV:-}" != "production" ]]; then
  load_env_file ".env.development.local"
fi

PORT="${PORT:-3001}"
CRON_HOST="${CRON_HOST:-127.0.0.1}"
CRON_INTERVAL_SECONDS="${CRYPTO_RATE_REFRESH_INTERVAL_SECONDS:-300}"
CRON_LOG_FILE="${CRYPTO_RATE_CRON_LOG_FILE:-/tmp/liberland-crypto-rate-cron.log}"

CRON_ENDPOINT="http://${CRON_HOST}:${PORT}/api/cron/crypto-rates"

log_cron_message() {
  local message="$1"
  printf '[%s] %s\n' "$(date -Iseconds)" "$message" >> "${CRON_LOG_FILE}"
}

cleanup() {
  if [[ -n "${CRON_PID}" ]]; then
    kill "${CRON_PID}" >/dev/null 2>&1 || true
  fi
}

start_crypto_rate_cron_loop() {
  if [[ -z "${CRON_SECRET:-}" ]]; then
    log_cron_message "[crypto-rate-cron] CRON_SECRET is not set. Skipping managed refresh loop."
    return
  fi

  (
    printf '[%s] [crypto-rate-cron] Starting managed refresh loop for %s.\n' "$(date -Iseconds)" "${CRON_ENDPOINT}"

    while true; do
      if curl -sS --fail --max-time 30 \
        -H @- \
        "${CRON_ENDPOINT}" <<< "Authorization: Bearer ${CRON_SECRET}" >/dev/null; then
        printf '[%s] [crypto-rate-cron] Initial refresh completed.\n' "$(date -Iseconds)"
        break
      fi

      sleep 2
    done

    while true; do
      sleep "${CRON_INTERVAL_SECONDS}"

      if curl -sS --fail --max-time 30 \
        -H @- \
        "${CRON_ENDPOINT}" <<< "Authorization: Bearer ${CRON_SECRET}" >/dev/null; then
        printf '[%s] [crypto-rate-cron] Scheduled refresh completed.\n' "$(date -Iseconds)"
      else
        printf '[%s] [crypto-rate-cron] Scheduled refresh failed.\n' "$(date -Iseconds)"
      fi
    done
  ) >> "${CRON_LOG_FILE}" 2>&1 &

  CRON_PID="$!"
}

trap cleanup EXIT INT TERM

start_crypto_rate_cron_loop

if [[ -n "${CRON_PID}" ]]; then
  wait "${CRON_PID}"
fi
