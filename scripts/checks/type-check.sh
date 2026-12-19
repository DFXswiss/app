#!/usr/bin/env bash
# The type check of the light checks of a pull request (.github/workflows/pr.yml, job build), without a build: tsc
# over tsconfig.json, with the issues the build's type checker reports. The app build (react-scripts) reports no issue
# in test files (`__tests__/`, `*.test.*`, `*.spec.*`, `src/setupTests.*`, `src/setupProxy.*`), so neither does this
# check; every other error fails it, and so does a failure of tsc that names no file (fail closed). The builds
# themselves run on every push of develop and staging before their deploy, and in the full PR CI run the release gate
# requires.
set -uo pipefail

log=$(mktemp)
npx tsc --noEmit -p tsconfig.json > "$log" 2>&1
rc=$?
errors=$(grep -E '^[^ (][^(]*\([0-9]+,[0-9]+\): error TS[0-9]+' "$log" || true)
relevant=$(grep -Ev '^([^(]*/__tests__/|[^(]*\.(test|spec)\.[A-Za-z]+\(|src/setup(Tests|Proxy)\.)' <<< "$errors" | sed '/^$/d' || true)
if [ -n "$relevant" ]; then
  echo '::error::The type check failed:'
  cat "$log"
  exit 1
fi
if (( rc != 0 )) && [ -z "$errors" ]; then
  echo "::error::tsc failed (exit ${rc}) without a type error of a file:"
  cat "$log"
  exit 1
fi
echo "Type check passed ($(grep -c . <<< "$errors") error lines in test files, which the build does not check either)."
