#!/usr/bin/env bash
# The Jest scope of a push to develop or staging (.github/workflows/dev.yml and stg.yml, job build). The change of a push
# has passed the light checks on its pull request's head already, with the whole suite where its scope asked for it
# (pr.yml), and the whole suite runs again on every push to main. The push of develop or staging runs the tests related
# to its changed files under src/ and functions/ and every test of scripts/checks/jest-fs-tests.txt (the tests that read
# files through fs). The whole suite runs for a run by hand and whenever the change list cannot be read (fail closed).
#
# Input (environment): EVENT_NAME, BEFORE (github.event.before). Output: `mode=full|changed` and `files=...` in
# $GITHUB_OUTPUT (or stdout), the reason on stdout. The checkout may be shallow: the script fetches the commit before
# the push and diffs the two trees. scripts/checks/push-test-scope.test.mjs runs it on real git histories.
set -euo pipefail

finish() {
  { echo "mode=$1"; echo "files=${2-}"; } >> "${GITHUB_OUTPUT:-/dev/stdout}"
  exit 0
}

[ "${EVENT_NAME:-}" = push ] || { echo "Full run: the event is '${EVENT_NAME:-}', not a push."; finish full; }
if ! [[ "${BEFORE:-}" =~ ^[0-9a-f]{40}$ ]] || ! [[ "$BEFORE" =~ [1-9a-f] ]]; then
  echo 'Full run: the push names no commit before it.'
  finish full
fi
if ! git fetch --quiet --no-tags --depth=1 origin "$BEFORE"; then
  echo "Full run: the commit ${BEFORE} cannot be fetched."
  finish full
fi
if ! changed=$(git diff --no-renames --name-only --diff-filter=d "$BEFORE" HEAD); then
  echo 'Full run: the change list cannot be read.'
  finish full
fi
rc=0
grep -qv '^[A-Za-z0-9._/-]*$' <<< "$changed" || rc=$?
if (( rc >= 2 )); then
  echo '::error::grep failed while validating changed paths.'
  exit 1
fi
if (( rc == 0 )); then
  echo 'Full run: a changed path contains characters outside the safe set A-Za-z0-9._/-.'
  finish full
fi
rc=0
src=$(grep -E '^(src/|functions/)' <<< "$changed") || rc=$?
if (( rc >= 2 )); then
  echo '::error::grep failed while extracting changed source files.'
  exit 1
fi
fs_tests=$({ grep -Ev '^(#|$)' scripts/checks/jest-fs-tests.txt || [ $? -eq 1 ]; } | tr '\n' ' ' | sed 's/ *$//')
if [ -z "$fs_tests" ]; then
  echo '::error::scripts/checks/jest-fs-tests.txt lists no test.'
  exit 1
fi
for fs_test in $fs_tests; do
  if ! [[ "$fs_test" =~ ^src/[A-Za-z0-9._/-]+$ ]]; then
    echo "::error::scripts/checks/jest-fs-tests.txt names '${fs_test}', no safe path under src/."
    exit 1
  fi
done
files=$(tr '\n' ' ' <<< "$src" | sed 's/ *$//')
echo 'Reduced run: tests related to the changed files, and the tests that read files through fs:'
echo "$files $fs_tests" | tr ' ' '\n' | sed '/^$/d'
finish changed "$(echo "$files $fs_tests" | sed 's/^ *//')"
