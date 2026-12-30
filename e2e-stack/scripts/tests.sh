#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# The tests of one run against a stack that is up (up.sh) and reset (reset.sh), with the route gate after whole spec
# files. run.sh calls it after up.sh and reset.sh; scripts/test-runs/start.js calls it once for each e2e run of a call,
# one after the other on one stack, while it holds run.sh's lock. It neither starts nor tears down the stack.

# No optional branch here. This script is the gate: if the tests service cannot be resolved, the
# run must fail rather than report success for having started a stack and executed nothing.
# `compose config` keeps its stderr for the same reason — a broken compose file has to be readable.
# The list is read in full before it is searched: piped into `grep -q`, which stops at the first match, Compose could
# still be writing the services after `tests`, end on the closed pipe (exit 255), and pipefail turned a configuration
# that defines `tests` into this error (4 of 10 calls with the 45 services of compose.yml and compose.tests.yml).
if ! services="$(compose config --services)" || ! grep -qx tests <<< "$services"; then
  log_error "No 'tests' service in the compose configuration — nothing would be executed."
  log_error "Check that ${STACK_DIR}/compose.tests.yml exists and defines it."
  exit 1
fi

# The results of an earlier run on the same stack are emptied before this script (reset.sh), so the route gate below
# judges this run's navigations alone.
log_info "Running e2e tests..."
# Declares that every spec is in scope, which is what lets the coverage gate check that each route
# was actually opened rather than merely claimed. A filtered run gets that check for the routes of its
# own spec files when it runs whole files, and none otherwise (below).
#
# The check below is an allowlist on purpose. Listing filters and treating everything else as
# complete was tried twice here and was wrong twice: --project, --shard, --last-failed and
# --only-changed were all missed in turn, and each omission let a partial run declare itself
# complete. An allowlist fails the other way - an unrecognised flag costs the strict navigation
# check on a local run, which is the harmless direction.
is_filtered_run() {
  local skip_value=0
  for arg in "$@"; do
    if [[ $skip_value -eq 1 ]]; then
      skip_value=0
      continue
    fi
    case "$arg" in
      # The ONLY flags that leave the run complete. Everything else counts as a filter, including
      # flags Playwright may add after this was written: guessing wrong in that direction merely
      # drops the strict navigation check, while guessing wrong the other way lets a partial run
      # claim full coverage - which is the whole failure this gate exists to prevent. --project is
      # deliberately not on this list even for `--project coverage-gate`, which does pull the entire
      # dependency chain: encoding one project name as "complete" would be a rule invisible from the
      # call site, and the documented way to run only the gate is `--grep @coverage-gate`. `--config`
      # and `-c` are off the list for the same reason: another config can set its own testDir,
      # testMatch or project list and drop the coverage-gate project entirely, so a flag that can
      # replace the whole selection cannot be one that promises the selection is complete.
      --workers=*|--reporter=*|--timeout=*|--global-timeout=*|--repeat-each=*|--retries=*) ;;
      --output=*|--max-failures=*|--trace=*|--tsconfig=*|--quiet|--pass-with-no-tests|--headed) ;;
      # Same flags in their separate-value form: skip the value too, or a bare `1` from
      # `--workers 1` would be read below as a positional spec pattern.
      --workers|--reporter|--timeout|--global-timeout|--repeat-each|--retries) skip_value=1 ;;
      --output|--max-failures|--trace|--tsconfig|-j) skip_value=1 ;;
      *) return 0 ;;
    esac
  done
  return 1
}

if [[ $# -eq 0 ]] || ! is_filtered_run "$@"; then
  E2E_FULL_RUN=1 compose run --rm tests "$@"
else
  # A real filter is present — this run legitimately covers only part of the suite. The variable is
  # passed empty rather than merely left unset: compose.tests.yml forwards ${E2E_FULL_RUN:-}, so a
  # value exported by the calling shell would otherwise survive into the container and let a
  # filtered run declare itself complete. CI does not go through run.sh or this script at all — the workflow sets
  # its shards and checks the route gate once over all of them (see .github/workflows/full-stack-e2e.yml) — so
  # this is a local/dev safety net,
  # not part of the merge gate.
  log_info "Filter argument given: running a subset of the suite."
  E2E_FULL_RUN= E2E_ROUTES_OF= compose run --rm tests "$@"

  # Whole spec files and nothing else (a run of docs/test-results.csv): these files must have opened every route they
  # claim, so all runs of that list together check what a full run checks. Any other argument may leave out cases, and
  # the route gate then stays with ownership. The output directory of its own keeps the recorded navigations.
  routes_of=''
  for arg in "$@"; do
    if [[ "$arg" != specs/*.spec.ts || ! -f "$STACK_DIR/$arg" ]]; then
      log_info "Not only whole spec files: the opened routes are not checked."
      exit 0
    fi
    routes_of+="${routes_of:+ }${arg#specs/}"
  done
  log_info "Checking that these spec files opened every route they claim..."
  E2E_FULL_RUN= E2E_ROUTES_OF="$routes_of" compose run --rm tests \
    --project=coverage-gate --no-deps --grep=@coverage-gate --reporter=list --output=/tmp/route-gate
fi
