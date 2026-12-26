#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# Whether the stack up.sh brought up can take the next test run: scripts/test-runs/start.js asks before each e2e run of
# a call, since all of them run on one stack. It looks at every service the tests service depends on (compose.tests.yml)
# and every service those depend on in turn. A container that is not running (it stopped, crashed or restarts) or that
# Docker marks unhealthy is broken; a service without a container is not, because `compose run tests` starts it and
# waits for it (frontend-widget, for one, is started only that way). Exit 0 when nothing is broken; else each broken
# service is named and the exit code is 1. It changes nothing.

services="$(compose config --format json | node -e '
let text = "";
process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => {
  const { services } = JSON.parse(text);
  const found = new Set();
  const visit = (name) => {
    for (const next of Object.keys(services[name]?.depends_on ?? {})) {
      if (found.has(next)) continue;
      found.add(next);
      visit(next);
    }
  };
  visit("tests");
  process.stdout.write([...found].sort().join("\n"));
});
')"

broken=0
for service in $services; do
  cid="$(compose ps -aq "$service" 2>/dev/null || true)"
  [[ -z "$cid" ]] && continue
  state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null || echo 'gone none')"
  if [[ "$state" != running\ * || "$state" == *\ unhealthy ]]; then
    log_warn "Service '${service}' is broken (${state})."
    broken=1
  fi
done
if (( broken )); then
  exit 1
fi
log_info "Every service the tests depend on is running and not unhealthy."
