#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# One stack per machine: the project name, the image tags, the host ports and .env.generated are shared, and the
# teardown below would remove the stack of a run that is still going. A second start waits here until the first one
# has torn its stack down; the system frees the lock when this script ends, however it ends. A stack started by hand
# with up.sh takes no lock. scripts/test-runs/start.js takes the same lock for the one stack of its e2e runs.
if command -v flock > /dev/null; then
  exec 9> "/tmp/dfx-e2e-stack.lock"
  if ! flock --nonblock 9; then
    log_info "Another run holds the stack on this machine; waiting for it to end..."
    flock 9
  fi
else
  log_warn "No flock on this machine: do not start a second run before this one has ended."
fi

trap 'bash "$STACK_DIR/scripts/down.sh"' EXIT

bash "$STACK_DIR/scripts/up.sh"

# The results of an earlier run on this stack are emptied (reset.sh), then the tests and the route gate run (tests.sh):
# its exit code is the one of this run.
bash "$STACK_DIR/scripts/reset.sh"
bash "$STACK_DIR/scripts/tests.sh" "$@"
