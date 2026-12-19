#!/usr/bin/env bash
# Whether a PR CI run (.github/workflows/pr.yml, job lint) runs the tests of the CI tooling that take a minute or more:
# the release gate tests and the PRD deploy test. They run when the change touches .github/, scripts/, package.json or
# package-lock.json. Fail closed: every case in which the change list cannot be read runs them.
#
# Input (environment): EVENT_NAME (github.event_name), BASE (the dispatch input base), BEFORE (github.event.before of a
# push). Output: `run=true` or `run=false` in $GITHUB_OUTPUT (or stdout when it is unset), and the reason on stdout.
# The checkout may be shallow: the script fetches the one commit it compares with and diffs two trees (two-dot), so a
# change of the base itself since the merge base counts as well, which can only add a run.
# scripts/checks/ci-tooling-scope.test.mjs runs this script on real git histories.
set -euo pipefail

decide() {
  echo "run=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  echo "$2"
  exit 0
}

case "${EVENT_NAME:-}" in
  workflow_dispatch)
    [ -n "${BASE:-}" ] || decide true 'Run: a dispatch without base has no change list.'
    [[ "$BASE" =~ ^[A-Za-z0-9._/-]+$ ]] || decide true "Run: the base '${BASE}' is no plain branch name."
    git fetch --quiet --no-tags --depth=1 origin "+refs/heads/${BASE}:refs/remotes/origin/${BASE}" ||
      decide true "Run: the base ${BASE} cannot be fetched."
    against="refs/remotes/origin/${BASE}"
    ;;
  push)
    [[ "${BEFORE:-}" =~ ^[0-9a-f]{40}$ ]] && [[ "$BEFORE" =~ [1-9a-f] ]] ||
      decide true 'Run: the push names no commit before it (a new branch or a missing value).'
    git fetch --quiet --no-tags --depth=1 origin "$BEFORE" || decide true "Run: the commit ${BEFORE} cannot be fetched."
    against="$BEFORE"
    ;;
  *)
    decide true "Run: the event '${EVENT_NAME:-}' has no change list."
    ;;
esac

changed=$(git diff --no-renames --name-only "$against" HEAD) || decide true 'Run: the change list cannot be read.'
[ -n "$changed" ] || decide true 'Run: the change list is empty.'
rc=0
hits=$(grep -E '^(\.github/|scripts/|package\.json$|package-lock\.json$)' <<< "$changed") || rc=$?
if (( rc >= 2 )); then
  echo '::error::grep failed while matching the CI tooling paths.'
  exit 1
fi
if (( rc == 0 )); then
  decide true "Run: the change touches the CI tooling:
${hits}"
fi
decide false 'Skip: the change touches neither .github/, scripts/, package.json nor package-lock.json.'
