#!/usr/bin/env bash
# The mode of a PR CI run (.github/workflows/pr.yml), the same in both jobs. Default CI budget (CONTRIBUTING.md):
# - full=true: only the full run started by hand (a dispatch without base, run name `PR CI full`): the whole Jest
#   suite, both builds and the long CI tooling tests. Nothing starts it automatically.
# - full=false, evidence=false: the light checks the Hub dispatches after Review 1 (a dispatch with base): lint, the
#   type check and Jest in its scope. A push of develop is light as well.
# - a push of main tests and builds nothing again: evidence=true when scripts/checks/release-evidence.sh proves the
#   tree tested (release gate passed, or a successful `PR CI full` run on it); otherwise evidence=missing, and the job
#   Build and test fails with the command of the full run by hand (fail closed, no automatic heavy work).
# Input (environment): EVENT_NAME, BASE (dispatch input), REF (github.ref), SHA (github.sha); for main also what
# release-evidence.sh reads. Output: `full=` and `evidence=` in $GITHUB_OUTPUT (or stdout), the reason on stdout.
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
    decide true false 'Full run: a dispatch without base, started by hand.'
    ;;
  push)
    [ "${REF:-}" = refs/heads/develop ] && decide false false 'Light checks of a push of develop.'
    [ "${REF:-}" = refs/heads/main ] || decide false missing "No evidence: a push of ${REF:-an unknown ref}."
    answer=$(GITHUB_OUTPUT=/dev/stdout bash "$(dirname "$0")/release-evidence.sh")
    echo "$answer"
    grep -qx 'evidence=true' <<< "$answer" &&
      decide false true 'Push of main with release evidence: nothing is tested or built again.'
    echo "::error::No evidence that ${SHA:-HEAD} was tested in full. Start the full run by hand, then re-run the failed job: gh workflow run pr.yml --repo ${REPO:-DFXswiss/app} --ref main -f head=${SHA:-<sha>}"
    decide false missing 'Push of main without release evidence.'
    ;;
  *)
    decide false missing "No evidence: the event '${EVENT_NAME:-}'."
    ;;
esac
