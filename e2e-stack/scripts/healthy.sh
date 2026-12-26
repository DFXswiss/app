#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# Whether the stack up.sh brought up can take the next test run: scripts/test-runs/start.js asks before each e2e run of
# a call, since all of them run on one stack. It looks at every container of the Compose project (`compose ps -a`), so
# also at the services up.sh starts that no service depends on (the wallet-api, front-api and app processes of the
# isolated loc and hosted profiles, for example), but not at those of the tests service: that is the runner, not the
# stack, and its one-off containers of `compose run` come and go with each run (one a stopped run left behind as well).
#
# Broken is a container that is not running - it stopped, crashed, restarts, is dead or was created and never started -
# or one Docker marks unhealthy. A container still starting or without a healthcheck is not broken. A container that
# exited with code 0 is a one-shot job that did its work (Compose's service_completed_successfully), not a broken
# service, so it is not broken either; the stack has no such job today. A project without any container of the stack
# is broken: the stack is gone. Exit 0 when nothing is broken; else each broken container is named and the exit code is
# 1. It changes nothing.

if ! listing="$(compose ps -a --format '{{.Service}}|{{.State}}|{{.Health}}|{{.ExitCode}}')"; then
  log_warn "The containers of the stack cannot be listed."
  exit 1
fi

broken=0
count=0
while IFS='|' read -r service state health code; do
  [[ -z "$service" || "$service" == tests ]] && continue
  count=$((count + 1))
  [[ "$state" == exited && "$code" == 0 ]] && continue
  if [[ "$state" != running || "$health" == unhealthy ]]; then
    log_warn "Service '${service}' is broken (${state} ${health:-none}, exit code ${code})."
    broken=1
  fi
done <<< "$listing"
if (( count == 0 )); then
  log_warn "The stack has no container."
  exit 1
fi
if (( broken )); then
  exit 1
fi
log_info "Every container of the stack is running and not unhealthy (${count} containers)."
