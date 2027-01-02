#!/usr/bin/env bash
# Whether the jobs behind Build and test of PR CI (.github/workflows/pr.yml) have something to test. CONTRIBUTING.md,
# "Default CI budget":
# - evidence=false: the light checks the Hub dispatches after Review 1 (a dispatch with base), and a push of develop: the
#   type check and Jest in its scope;
# - a push of main tests nothing again: evidence=true when scripts/checks/release-evidence.sh proves that the release gate
#   judged its tree;
# - evidence=missing for everything else: that push without evidence, a dispatch without base (there is no full run in the
#   CI) or another event. The job then fails (fail closed, no heavy work).
# Input (environment): EVENT_NAME, BASE (dispatch input), REF (github.ref), SHA (github.sha); for main also what
# release-evidence.sh reads. Output: `evidence=` in $GITHUB_OUTPUT (or stdout), the reason on stdout.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
decide() {
  echo "evidence=$1" >> "$out"
  echo "$2"
  exit 0
}

case "${EVENT_NAME:-}" in
  workflow_dispatch)
    [ -n "${BASE:-}" ] && decide false 'Light checks of a pull request: the dispatch names its base.'
    decide missing 'No evidence: a dispatch without base. The CI has no full run.'
    ;;
  push)
    [ "${REF:-}" = refs/heads/develop ] && decide false 'Light checks of a push of develop.'
    [ "${REF:-}" = refs/heads/main ] || decide missing "No evidence: a push of ${REF:-an unknown ref}."
    answer=$(GITHUB_OUTPUT=/dev/stdout bash "$(dirname "$0")/release-evidence.sh")
    echo "$answer"
    grep -qx 'evidence=true' <<< "$answer" &&
      decide true 'Push of main with release evidence: nothing is tested again.'
    echo "::error::No evidence that ${SHA:-HEAD} was tested. No run in the CI can make up for it, and the release gate judges no merged pull request: merge the next release pull request into main with a green release gate, whose push carries the evidence."
    decide missing 'Push of main without release evidence.'
    ;;
  *)
    decide missing "No evidence: the event '${EVENT_NAME:-}'."
    ;;
esac
