#!/usr/bin/env bash
# The mode of a PR CI run (.github/workflows/pr.yml), the same in both jobs. Default CI budget (CONTRIBUTING.md):
# - full=true: the full run, started by hand (a dispatch without base, run name `PR CI full`), and a push of main
#   without release evidence: the whole Jest suite, both builds and the long CI tooling tests;
# - full=false: the light checks the Hub dispatches after Review 1 (a dispatch with base): lint, the type check and Jest
#   in its scope; and a push of main with release evidence (scripts/checks/release-evidence.sh, evidence=true), whose
#   tree the release gate's full run and heavy suites have tested already, so nothing is tested or built again.
# Input (environment): EVENT_NAME, BASE (dispatch input), REF (github.ref); for main also what release-evidence.sh
# reads. Output: `full=` and `evidence=` in $GITHUB_OUTPUT (or stdout), the reason on stdout.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
decide() {
  { echo "full=$1"; echo "evidence=$2"; } >> "$out"
  echo "$3"
  exit 0
}

case "${EVENT_NAME:-}" in
  workflow_dispatch)
    [ -n "${BASE:-}" ] && decide false false 'Light checks of a pull request: the dispatch names its base.'
    decide true false 'Full run: a dispatch without base.'
    ;;
  push)
    [ "${REF:-}" = refs/heads/main ] || decide true false "Full run: a push of ${REF:-an unknown ref}."
    answer=$(GITHUB_OUTPUT=/dev/stdout bash "$(dirname "$0")/release-evidence.sh")
    echo "$answer"
    grep -qx 'evidence=true' <<< "$answer" &&
      decide false true 'Push of main with release evidence: nothing is tested or built again.'
    decide true false 'Full run: a push of main without release evidence.'
    ;;
  *)
    decide true false "Full run: the event '${EVENT_NAME:-}'."
    ;;
esac
