#!/usr/bin/env bash
# Shared helpers for e2e-stack lifecycle scripts.

set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
E2E_PROJECT="${E2E_PROJECT:-dfx-e2e-stack}"

# True for a run with the local Spark network (compose.spark.yml, spark/README.md): E2E_SPARK=1 in the environment of
# the caller, or in the generated environment file of a stack up.sh started that way.
spark_enabled() {
  [[ "${E2E_SPARK:-}" == "1" ]] || grep -qx 'E2E_SPARK=1' "$STACK_DIR/.env.generated" 2>/dev/null
}

compose() {
  local files=(-f "$STACK_DIR/compose.yml")
  if [[ -f "$STACK_DIR/compose.tests.yml" ]]; then
    files+=(-f "$STACK_DIR/compose.tests.yml")
  fi
  # The local Spark network: joined only for a run with E2E_SPARK=1. The default run starts none of its services.
  if spark_enabled; then
    files+=(-f "$STACK_DIR/compose.spark.yml")
  fi
  # up.sh writes STACK_DIR/.env.generated with the values it resolved at build time. Naming it explicitly
  # rather than relying on Compose picking it up keeps every invocation on the same values no
  # matter which directory it runs from — a service whose resolved configuration differs from the
  # running container is recreated, which would restart the API in the middle of a test run.
  local env_file=()
  if [[ -f "$STACK_DIR/.env.generated" ]]; then
    env_file=(--env-file "$STACK_DIR/.env.generated")
  fi
  docker compose -p "$E2E_PROJECT" "${env_file[@]}" "${files[@]}" "$@"
}

# The services whose logs may be published (STACK_DIR/public-log-services.txt, without comments and blank lines): the
# same list the step "Collect the shard results" of .github/workflows/full-stack-e2e.yml reads. Nothing when it is
# missing.
public_log_services() {
  grep -vE '^[[:space:]]*(#|$)' "$STACK_DIR/public-log-services.txt" 2>/dev/null || true
}

# `compose logs` for the failure output of these scripts. With E2E_PUBLIC_LOGS=1 (set by the full-stack-e2e.yml
# workflow, whose job logs are public) only the services of public-log-services.txt are printed; the processes of the
# private API image and its database (`db`) are never listed there, and a service that is not listed stays out. When
# no service is left, nothing is printed. In that mode the arguments are an allowlist: options only in the
# `--name=value` form, and listed service names; anything else (for example the value of `--tail 200`) prints
# nothing, because `logs` without a service name prints every service.
service_logs() {
  if [[ "${E2E_PUBLIC_LOGS:-}" != "1" ]]; then
    compose logs "$@"
    return
  fi
  local args=() names=() arg known services
  known="$(compose config --services 2>/dev/null || true)"
  services="$(grep -Fx -f <(public_log_services) <<< "$known" || true)"
  for arg in "$@"; do
    if [[ "$arg" == --*=* ]]; then
      args+=("$arg")
    elif [[ "$arg" != -* ]] && grep -Fxq -- "$arg" <<< "$services"; then
      names+=("$arg")
    elif [[ "$arg" != -* ]] && grep -Fxq -- "$arg" <<< "$known"; then
      log_warn "The logs of ${arg} are not published (E2E_PUBLIC_LOGS=1; e2e-stack/public-log-services.txt)."
    else
      log_warn "service_logs: '${arg}' is no --name=value option and no public service; no log is printed."
      return 0
    fi
  done
  if (( ${#names[@]} == 0 )); then
    return 0
  fi
  compose logs "${args[@]}" "${names[@]}"
}

# Rebuild the `tests` image so that spec-file edits are actually picked up. The image COPYs
# spec files in at build time (no bind mounts in this environment), so a stale image silently
# runs an old spec — this makes a rebuild happen automatically before every test run instead of
# relying on callers to remember `docker compose ... build tests` by hand.
build_tests_image() {
  log_info "Building tests image (picks up spec-file changes)..."
  compose build tests
}

# ANSI colors (disabled when stdout is not a TTY)
if [[ -t 1 ]]; then
  _C_INFO=$'\033[0;32m'
  _C_WARN=$'\033[0;33m'
  _C_ERR=$'\033[0;31m'
  _C_RST=$'\033[0m'
else
  _C_INFO=
  _C_WARN=
  _C_ERR=
  _C_RST=
fi

log_info() {
  echo "${_C_INFO}[e2e-stack]${_C_RST} $*"
}

log_warn() {
  echo "${_C_WARN}[e2e-stack] WARN:${_C_RST} $*" >&2
}

log_error() {
  echo "${_C_ERR}[e2e-stack] ERROR:${_C_RST} $*" >&2
}

# Poll until the named compose service reports Health.Status == healthy.
# Returns 0 on success, 1 on timeout (does not exit the shell).
wait_for_healthy() {
  local service="$1"
  local timeout_seconds="${2:-60}"
  local elapsed=0
  local status=""
  local cid=""

  log_info "Waiting for service '${service}' to become healthy (timeout ${timeout_seconds}s)..."

  while (( elapsed <= timeout_seconds )); do
    # -a: a container that stopped is listed too, so the checks below can end the wait for it.
    cid="$(compose ps -aq "$service" 2>/dev/null || true)"
    if [[ -n "$cid" ]]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
      if [[ "$status" == "healthy" ]]; then
        log_info "Service '${service}' is healthy."
        return 0
      fi
      if [[ "$status" == "unhealthy" ]]; then
        log_error "Service '${service}' reported unhealthy after ${elapsed}s; not waiting out the full timeout. Recent logs:"
        service_logs --tail=50 "$service" || true
        return 1
      fi
      # A container without a healthcheck, or one that stopped before Docker marked it unhealthy, is caught
      # here; wallet-api, for one, exits when its migrations fail and is never restarted.
      case "$(docker inspect --format '{{.State.Status}}' "$cid" 2>/dev/null || true)" in
        exited|dead)
          log_error "Service '${service}' stopped after ${elapsed}s; not waiting out the full timeout. Recent logs:"
          service_logs --tail=50 "$service" || true
          return 1
          ;;
      esac
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done

  log_error "Timed out after ${timeout_seconds}s waiting for '${service}' (last status: ${status:-unknown})."
  return 1
}
