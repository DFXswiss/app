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
# An error that names no file (a missing type definition, a broken tsconfig) is never a test file's: it fails.
other=$(grep -E 'error TS[0-9]+' "$log" | grep -Ev '^[^ (][^(]*\([0-9]+,[0-9]+\): error TS[0-9]+' || true)
if [ -n "$other" ]; then
  echo '::error::tsc reported an error that names no file:'
  cat "$log"
  exit 1
fi
relevant=$(grep -Ev '^([^(]*/__tests__/|[^(]*\.(test|spec)\.[A-Za-z]+\(|src/setup(Tests|Proxy)\.)' <<< "$errors" | sed '/^$/d' || true)
if [ -n "$relevant" ]; then
  echo '::error::The type check failed:'
  cat "$log"
  exit 1
fi
# tsc finished only with its exit statuses 0, 1 or 2; a signal, a heap abort (134) or an uncaught exception (exit 1 with
# node's stack trace) means it did not, whatever errors it printed before.
crash=$(grep -E '^(FATAL ERROR: |Node\.js v[0-9]|    at .*:[0-9]+:[0-9]+\)?$)' "$log" || true)
if (( rc > 2 )) || [ -n "$crash" ]; then
  echo "::error::tsc did not finish (exit ${rc}):"
  cat "$log"
  exit 1
fi
if (( rc != 0 )) && [ -z "$errors" ]; then
  echo "::error::tsc failed (exit ${rc}) without a type error of a file:"
  cat "$log"
  exit 1
fi
echo "Type check passed ($(grep -c . <<< "$errors") error lines in test files, which the build does not check either)."
