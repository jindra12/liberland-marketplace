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

load_env_file ".env"
load_env_file ".env.local"

if [[ "${NODE_ENV:-}" != "production" ]]; then
  load_env_file ".env.development"
  load_env_file ".env.development.local"
fi

PORT="${PORT:-3001}"
CRON_HOST="${CRON_HOST:-127.0.0.1}"
CRON_INTERVAL_SECONDS="${AI_REPOST_REFRESH_INTERVAL_SECONDS:-86400}"
CRON_LOG_FILE="${AI_REPOST_CRON_LOG_FILE:-/tmp/liberland-ai-repost-cron.log}"
CRON_LOCK_FILE="${AI_REPOST_CRON_LOCK_FILE:-/tmp/liberland-ai-repost-cron.lock}"
RATE_LIMIT_RETRY_SECONDS="${AI_REPOST_RATE_LIMIT_RETRY_SECONDS:-60}"
# One run scans up to 100 companies in batches of 10, each waiting up to 120s for OpenAI with 15s between
# batches, then a fallback pass. The request has to outlive a whole run: a request that gives up early
# looks like a failure while the server keeps running, and its retry would start a second run.
REQUEST_TIMEOUT_SECONDS="${AI_REPOST_REQUEST_TIMEOUT_SECONDS:-3600}"
# A failed run is retried after RETRY_MIN_SECONDS, doubling with each further failure up to RETRY_MAX_SECONDS.
RETRY_MIN_SECONDS="${AI_REPOST_RETRY_MIN_SECONDS:-60}"
RETRY_MAX_SECONDS="${AI_REPOST_RETRY_MAX_SECONDS:-3600}"
# While the Next.js server is still starting it refuses connections; those attempts are retried quickly.
STARTUP_RETRY_SECONDS="${AI_REPOST_STARTUP_RETRY_SECONDS:-5}"

log_cron_message() {
  local message="$1"
  printf '[%s] %s\n' "$(date -Iseconds)" "$message" >> "${CRON_LOG_FILE}"
}

# Set AI_REPOST_CRON_ENABLED=false where reposts are published some other way (for example through the
# publish_ai_reposts MCP tool), so the server doesn't run the OpenAI discovery on its own.
if [[ "${AI_REPOST_CRON_ENABLED:-true}" == "false" ]]; then
  log_cron_message "[ai-repost-cron] AI_REPOST_CRON_ENABLED=false. Not starting the refresh loop."
  exit 0
fi

exec 9>>"${CRON_LOCK_FILE}"
if ! flock -n 9; then
  previous_pid="$(tr -d '[:space:]' < "${CRON_LOCK_FILE}" 2>/dev/null || true)"
  previous_command=""

  if [[ "${previous_pid}" =~ ^[0-9]+$ && -r "/proc/${previous_pid}/cmdline" ]]; then
    previous_command="$(tr '\0' ' ' < "/proc/${previous_pid}/cmdline" 2>/dev/null || true)"
  fi

  if [[ "${previous_command}" == *"scripts/ai-repost-cron.sh"* ]]; then
    log_cron_message "[ai-repost-cron] Terminating previous cron process ${previous_pid}."
    previous_children="$(pgrep -P "${previous_pid}" 2>/dev/null || true)"

    if [[ -n "${previous_children}" ]]; then
      kill ${previous_children} >/dev/null 2>&1 || true
    fi

    kill "${previous_pid}" >/dev/null 2>&1 || true
    sleep 1
  else
    log_cron_message "[ai-repost-cron] Lock is held by an unverified process. Exiting safely."
    exit 0
  fi

  if ! flock -n 9; then
    log_cron_message "[ai-repost-cron] Could not acquire the lock after terminating process ${previous_pid}."
    exit 1
  fi
fi

printf '%s\n' "$$" > "${CRON_LOCK_FILE}"
CRON_ENDPOINT="http://${CRON_HOST}:${PORT}/api/cron/ai-reposts"

# Returns 0 on success, 1 on failure, 2 when rate limited and 3 while the server does not accept connections yet.
run_ai_repost_request() {
  local response_file
  local response_body
  local response_code
  local curl_status=0

  response_file="$(mktemp)"
  response_code="$(curl -sS --max-time "${REQUEST_TIMEOUT_SECONDS}" \
    -o "${response_file}" \
    -w '%{http_code}' \
    -H @- \
    "${CRON_ENDPOINT}" <<< "Authorization: Bearer ${CRON_SECRET}")" || curl_status="$?"
  response_body="$(tr '\n' ' ' < "${response_file}" | cut -c 1-2000)"
  rm -f "${response_file}"

  if [[ "${response_code}" =~ ^2 ]]; then
    log_cron_message "[ai-repost-cron] Request completed (HTTP ${response_code}): ${response_body}"
    return 0
  fi

  # curl exit code 7: the connection was refused, so the server is not listening yet.
  if [[ "${curl_status}" -eq 7 ]]; then
    log_cron_message "[ai-repost-cron] Server is not accepting connections yet."
    return 3
  fi

  log_cron_message "[ai-repost-cron] Request failed (HTTP ${response_code}, curl exit ${curl_status}): ${response_body}"

  if [[ "${response_body}" == *"429 Rate limit"* || "${response_body}" == *"tokens per min"* ]]; then
    return 2
  fi

  return 1
}

get_retry_delay_seconds() {
  local failures="$1"
  local delay="${RETRY_MIN_SECONDS}"

  while (( failures > 1 && delay < RETRY_MAX_SECONDS )); do
    delay=$(( delay * 2 ))
    failures=$(( failures - 1 ))
  done

  if (( delay > RETRY_MAX_SECONDS )); then
    delay="${RETRY_MAX_SECONDS}"
  fi

  printf '%s\n' "${delay}"
}

cleanup() {
  if [[ -n "${CRON_PID}" ]]; then
    kill "${CRON_PID}" >/dev/null 2>&1 || true
    wait "${CRON_PID}" >/dev/null 2>&1 || true
  fi

  if [[ -f "${CRON_LOCK_FILE}" ]] && [[ "$(tr -d '[:space:]' < "${CRON_LOCK_FILE}" 2>/dev/null || true)" == "$$" ]]; then
    rm -f "${CRON_LOCK_FILE}"
  fi
}

start_ai_repost_cron_loop() {
  if [[ -z "${CRON_SECRET:-}" ]]; then
    log_cron_message "[ai-repost-cron] CRON_SECRET is not set. Skipping managed refresh loop."
    return
  fi

  (
    # Only the main process holds the single-instance lock on fd 9. Otherwise every child of this loop (a
    # day-long sleep, a curl) inherits it, can outlive a killed main process and blocks every later start.
    exec 9>&-

    printf '[%s] [ai-repost-cron] Starting managed refresh loop for %s.\n' "$(date -Iseconds)" "${CRON_ENDPOINT}"

    completed_runs=0
    consecutive_failures=0

    while true; do
      # A main process killed without its cleanup has released the lock, so another instance may run now.
      if ! kill -0 "$$" 2>/dev/null; then
        log_cron_message "[ai-repost-cron] Main process $$ is gone. Stopping the refresh loop."
        exit 0
      fi

      if run_ai_repost_request; then
        request_status=0
      else
        request_status="$?"
      fi

      if [[ "${request_status}" -eq 0 ]]; then
        if [[ "${completed_runs}" -eq 0 ]]; then
          printf '[%s] [ai-repost-cron] Initial refresh completed.\n' "$(date -Iseconds)"
        else
          printf '[%s] [ai-repost-cron] Scheduled refresh completed.\n' "$(date -Iseconds)"
        fi

        completed_runs=$(( completed_runs + 1 ))
        consecutive_failures=0
        sleep "${CRON_INTERVAL_SECONDS}"
        continue
      fi

      if [[ "${request_status}" -eq 3 ]]; then
        sleep "${STARTUP_RETRY_SECONDS}"
        continue
      fi

      consecutive_failures=$(( consecutive_failures + 1 ))
      retry_seconds="$(get_retry_delay_seconds "${consecutive_failures}")"

      if [[ "${request_status}" -eq 2 ]] && (( retry_seconds < RATE_LIMIT_RETRY_SECONDS )); then
        retry_seconds="${RATE_LIMIT_RETRY_SECONDS}"
      fi

      log_cron_message "[ai-repost-cron] Refresh failed (${consecutive_failures} in a row). Retrying in ${retry_seconds}s."
      sleep "${retry_seconds}"
    done
  ) >> "${CRON_LOG_FILE}" 2>&1 &

  CRON_PID="$!"
}

trap cleanup EXIT INT TERM

start_ai_repost_cron_loop

if [[ -n "${CRON_PID}" ]]; then
  wait "${CRON_PID}"
fi
