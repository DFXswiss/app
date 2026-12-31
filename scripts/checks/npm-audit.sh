#!/usr/bin/env bash
# The heavy test run `security/npm audit` (scripts/test-runs/runs.json): the high and critical findings of `npm audit`
# for the lock file, minus the accepted exceptions (CONTRIBUTING.md, "npm audit findings"). Findings are printed and
# never fail the run; a run without a usable report of npm is red, because it analysed no dependency.
set -euo pipefail
cd "$(dirname "$0")/../.."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# A cache of its own, so no advisory of an earlier run is read as the answer of the registry.
export npm_config_cache="$work/cache"

# npm exits non-zero whenever it finds something, so its report decides and not its exit code.
audit() {
  npm audit --json "$@" 2>> "$work/stderr.txt" || true
}
is_usable() {
  node -e 'process.exit(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).metadata.vulnerabilities ? 0 : 1)' "$1" 2> /dev/null
}

audit > "$work/audit.json"
is_usable "$work/audit.json" || audit > "$work/audit.json"
# Only marks which findings are also in the `dependencies` tree; the report works without it.
audit --omit=dev > "$work/runtime.json"

if ! node scripts/checks/npm-audit-report.mjs --audit "$work/audit.json" --runtime "$work/runtime.json" \
  --exceptions .github/npm-audit-exceptions.json --markdown "$work/report.md"; then
  echo "npm audit gave no usable report, so this run analysed no dependency." >&2
  head -c 300 "$work/stderr.txt" "$work/audit.json" >&2
  exit 1
fi
if [ -s "$work/report.md" ]; then
  cat "$work/report.md"
else
  echo "npm audit: no high or critical finding beyond the accepted exceptions."
fi
