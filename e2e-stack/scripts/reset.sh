#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# Empties the results of an earlier run on a stack that is up (up.sh), before the next run's tests (tests.sh): the
# volumes of the tests container outlive its `--rm` and keep what an earlier run on the same stack wrote, above all
# test-results/visited-routes.log, which the route gate of tests.sh reads. Emptied, the next run's gate judges that run's
# navigations alone, as on a stack of its own, and the report holds that run alone. run.sh calls it between up.sh and
# tests.sh; scripts/test-runs/start.js calls it before each e2e run of a call and counts its time as the setup of the
# stack, not as the run's.
log_info "Emptying the results of an earlier run on this stack (test-results, playwright-report)..."
compose run --rm --no-deps --entrypoint sh tests -c \
  'find /work/test-results /work/playwright-report -mindepth 1 -delete'
