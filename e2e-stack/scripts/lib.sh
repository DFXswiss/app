#!/usr/bin/env bash
# Shared helpers for e2e-stack lifecycle scripts.

set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
E2E_PROJECT="${E2E_PROJECT:-dfx-e2e-stack}"

compose() {
  local files=(-f "$STACK_DIR/compose.yml")
  if [[ -f "$STACK_DIR/compose.tests.yml" ]]; then
    files+=(-f "$STACK_DIR/compose.tests.yml")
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

# The app builds of the hosted relying parties and the isolated loc profiles (compose.yml; images/frontend/Dockerfile).
# Each runs a whole `react-app-rewired build`, and one `compose build` call builds all the services it names at once. The
# memory of a build grows with the cores, because its minifier works on as many files at once, so as many builds run at
# once as fit into the memory of the Docker host, never more than two: four at once ran the CI runner out of memory (run
# 50645985752 of full-stack-e2e.yml, step "Bring the stack up", exit 137 and 143). Each call is the same `compose build`
# as for a single image (same Dockerfile, build args, layer cache and dependency layer shared with `frontend`), always
# from this checkout. No two of them can share an image: each bakes its own API and public URL into the bundle.
APP_BUILD_SERVICES=(frontend-stg frontend-dev frontend-locdev frontend-locstg)
APP_BUILDS_AT_ONCE_MAX=2
# What to count for one build, in MiB. Measured as the peak of one build (test run tr-ec9a92533b5d, a VM of 4 cores and
# 8 GiB with swap, where Node.js was only told the number of cores): 8978 for 4 cores, 11744 for 8, 12781 for 16, so from
# 9 cores on it is counted as constant. For 4 cores the count is lower than the measured peak, because the CI runner
# (4 cores, 16 GB) already built two at once before this count existed: a machine of that size builds two from 14600 MiB
# on.
APP_BUILD_MEMORY_BASE=2900
APP_BUILD_MEMORY_PER_CORE=1100
APP_BUILD_CORES_MAX=9

# Prints how many app builds run at once: one where two do not fit, or where Docker does not name its cores and memory.
# On GitHub Actions (GITHUB_ACTIONS is always true there) Docker is not asked: that two fit on the runner of
# full-stack-e2e.yml is known from its runs, and what its Docker reports is not.
app_builds_at_once() {
  local cores bytes needed count
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    echo "$APP_BUILDS_AT_ONCE_MAX"
    return
  fi
  read -r cores bytes <<< "$(docker info --format '{{.NCPU}} {{.MemTotal}}' 2>/dev/null || true)"
  if ! [[ "$cores" =~ ^[1-9][0-9]*$ && "$bytes" =~ ^[1-9][0-9]*$ ]]; then
    echo 1
    return
  fi
  cores=$((cores > APP_BUILD_CORES_MAX ? APP_BUILD_CORES_MAX : cores))
  needed=$((APP_BUILD_MEMORY_BASE + cores * APP_BUILD_MEMORY_PER_CORE))
  count=$((bytes / 1048576 / needed))
  echo $((count < 1 ? 1 : count > APP_BUILDS_AT_ONCE_MAX ? APP_BUILDS_AT_ONCE_MAX : count))
}

# Builds APP_BUILD_SERVICES in order, as many at once as fit; the first call that fails ends it with status 1, and no
# later image is built.
build_app_images() {
  local at_once first services
  at_once="$(app_builds_at_once)"
  for ((first = 0; first < ${#APP_BUILD_SERVICES[@]}; first += at_once)); do
    services=("${APP_BUILD_SERVICES[@]:first:at_once}")
    log_info "Building the app images ${services[*]} (${at_once} at once)..."
    if ! compose build "${services[@]}"; then
      log_error "Building the app images ${services[*]} failed."
      return 1
    fi
  done
}

# The BitBox02 simulators are linux/amd64 programs (compose.yml). A machine of another architecture runs them under
# emulation: Docker Desktop brings it, a Linux host such as the arm64 runner of full-stack-e2e.yml needs QEMU registered
# in its kernel, which the pinned image below does until the next boot. It is registered only where the kernel has no
# interpreter for the program (`exec format error`); every other failure of the probe ends here with what Docker said.
AMD64_PROBE_IMAGE=ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
BINFMT_IMAGE=tonistiigi/binfmt@sha256:400a4873b838d1b89194d982c45e5fb3cda4593fbfd7e08a02e76b03b21166f0
ensure_amd64_containers() {
  local refusal
  if refusal="$(docker run --rm --platform linux/amd64 "$AMD64_PROBE_IMAGE" true 2>&1 > /dev/null)"; then
    return 0
  fi
  if [[ "$refusal" != *"exec format error"* ]]; then
    log_error "The probe for linux/amd64 containers (for the BitBox02 simulators) failed: ${refusal}"
    return 1
  fi
  log_info "Registering the emulation of linux/amd64 (for the BitBox02 simulators)..."
  docker run --rm --privileged "$BINFMT_IMAGE" --install amd64 > /dev/null || true
  if ! docker run --rm --platform linux/amd64 "$AMD64_PROBE_IMAGE" true; then
    log_error "This Docker host runs no linux/amd64 container, which the BitBox02 simulators need."
    return 1
  fi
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
