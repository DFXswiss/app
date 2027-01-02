#!/usr/bin/env bash
# The Jest scope of PR CI (.github/workflows/pr.yml, the step "Determine test scope" of each part of the unit tests):
# the whole suite, or only the tests related to the changed files. Never a `paths:` filter: a skipped required check
# counts as passing.
# Input (environment): EVENT_NAME, BASE (the base branch), SINCE (last-tested.sh). Output: `mode=` and `files=` in
# $GITHUB_OUTPUT. scripts/checks/jest-scope.test.mjs runs this script on real git histories.
set -euo pipefail

# Writes both outputs and ends the step - keeps every terminal case below a
# one-liner guard clause. Omitting the second argument keeps `files` empty,
# which matters for full/none: a leftover file list must not switch Jest into
# changed-files mode.
finish_scope() {
  local mode=$1 files=${2-}
  { echo "mode=$mode"; echo "files=$files"; } >> "$GITHUB_OUTPUT"
  exit 0
}

# workflow_dispatch with a non-empty base (the gate passes the pull
# request's base) maps to pull-request scope.
if [ "$EVENT_NAME" = 'workflow_dispatch' ] && [ -n "${BASE:-}" ]; then
  EVENT_NAME=pull_request
fi

# What the change is compared with: the base branch, or for a push of develop the last tested commit, which
# maps to pull-request scope as well.
from="origin/${BASE:-}"
if [[ "$EVENT_NAME" == 'push' && -n "${SINCE:-}" ]]; then
  EVENT_NAME=pull_request
  from=$SINCE
fi

if [[ "$EVENT_NAME" != 'pull_request' ]]; then
  echo "Full run: event is '$EVENT_NAME', not a pull request."
  finish_scope full
fi

if [[ "$BASE" == 'main' ]]; then
  echo 'Full run: pull request targets main (release PR - the backstop for indirect regressions).'
  finish_scope full
fi

# Safety net: guarantee the base ref exists locally even if the checkout behavior changes.
if [[ "$from" == "origin/${BASE:-}" ]]; then
  git fetch --quiet origin "$BASE"
fi

# Two diffs on purpose. The infra and deleted-source checks must also see
# DELETED files; filtering deletions out first would let such a PR dodge the
# full run.
#
# --no-renames on both: git's rename detection reports only the NEW path of a
# renamed file, so infrastructure or source renamed away would dodge the checks.
# With --no-renames the old path shows up as a deletion in diff_all.
diff_all=$(git diff --no-renames --name-only "$from...HEAD")

# The files list keeps --diff-filter=d: it feeds --findRelatedTests, and deleted
# files no longer exist, so handing them to Jest would only error.
diff=$(git diff --no-renames --name-only --diff-filter=d "$from...HEAD")

# This guard must run on the RAW diff, before any filtering: git quotes exotic
# path names (core.quotePath), which would distort classification below. Herestring
# instead of a pipe: with pipefail, grep -q quitting early could turn a hit into a
# SIGPIPE failure and silently defuse the guard. grep exit codes 1 (no match) and
# >=2 (failure) must not be conflated.
rc=0
grep -qv '^[A-Za-z0-9._/-]*$' <<< "$diff_all" || rc=$?
if (( rc >= 2 )); then
  echo "::error::grep failed while validating changed paths (exit $rc)."
  exit 1
fi
if (( rc == 0 )); then
  echo 'Full run: a changed path contains characters outside the safe set A-Za-z0-9._/-.'
  finish_scope full
fi

# Fail closed (A38 test and review protocol, stage 1): a change list that is empty
# cannot be told apart from one that could not be read, so it runs the whole suite.
if [[ -z "$diff_all" ]]; then
  echo 'Full run: the change list against the base is empty.'
  finish_scope full
fi

# Any hit on test/build infrastructure forces the full run. Root-level / these
# paths only: package manifests, craco configs, CRA overrides, this workflow, the
# build scripts, the Jest test helper src/setupTests.ts and the shared Jest mocks
# under src/__mocks__/.
rc=0
infra=$(grep -E '^(package\.json|package-lock\.json|craco[^/]*|config-overrides\.js|\.github/workflows/pr\.yml|scripts/build\.sh|scripts/build-widget\.sh|src/setupTests\.ts|src/__mocks__/.*)$' <<< "$diff_all") || rc=$?
if (( rc >= 2 )); then
  echo "::error::grep failed while matching test infrastructure paths (exit $rc)."
  exit 1
fi
if (( rc == 0 )); then
  echo 'Full run: the PR touches test infrastructure:'
  echo "$infra"
  finish_scope full
fi

# The files list below drops deletions so they cannot be handed to Jest. A PR
# that only deletes under src/ or functions/ would then become mode=none and skip
# tests. Renames are delete+add under --no-renames, so they hit this too.
rc=0
deleted_src=$(git diff --no-renames --name-only --diff-filter=D "$from...HEAD")
deleted_source=$(grep -E '^(src/|functions/)' <<< "$deleted_src") || rc=$?
if (( rc >= 2 )); then
  echo "::error::grep failed while matching deleted source files (exit $rc)."
  exit 1
fi
if (( rc == 0 )); then
  echo 'Full run: the PR deletes source files under src/ or functions/ (renames included):'
  echo "$deleted_source"
  finish_scope full
fi

# Fail closed: every changed path (deleted ones included) must be mapped by a rule.
# Two rules map a path: a file under src/ or functions/ (its related tests, below),
# and the paths no Jest test reads (Markdown files at the root, docs/, the
# Playwright suites under e2e/ and e2e-stack/; scripts/checks/jest-scope.test.mjs
# checks that no file under src/ or functions/ reads them). Any other path - for
# example tsconfig.json, public/, scripts/ or a workflow - runs the whole suite. The
# empty line of an empty list is no path (that case ended above).
rc=0
unmapped=$(grep -Ev '^$|^(src/|functions/|docs/|e2e/|e2e-stack/|[^/]+\.md$)' <<< "$diff_all") || rc=$?
if (( rc >= 2 )); then
  echo "::error::grep failed while matching unmapped paths (exit $rc)."
  exit 1
fi
if (( rc == 0 )); then
  echo 'Full run: the PR changes paths that no rule of the test scope maps:'
  echo "$unmapped"
  finish_scope full
fi

rc=0
files_lines=$(grep -E '^(src/|functions/)' <<< "$diff") || rc=$?
if (( rc >= 2 )); then
  echo "::error::grep failed while extracting changed source files (exit $rc)."
  exit 1
fi
files=$(tr '\n' ' ' <<< "$files_lines" | sed 's/ *$//')

if [[ -z "$files" ]]; then
  echo 'No run: the PR changes only paths that no Jest test reads.'
  finish_scope none
fi

# Tests that read files through fs (for example source files below src/) are not in Jest's module
# graph, so --findRelatedTests cannot find them: they run with every reduced run, from the list
# scripts/checks/jest-fs-tests.txt, which scripts/checks/jest-scope.test.mjs keeps complete. A list
# that cannot be read, is empty or names an unsafe path fails the step (fail closed).
fs_tests=$({ grep -Ev '^(#|$)' scripts/checks/jest-fs-tests.txt || [ $? -eq 1 ]; } | tr '\n' ' ' | sed 's/ *$//')
if [[ -z "$fs_tests" ]]; then
  echo '::error::scripts/checks/jest-fs-tests.txt lists no test.'
  exit 1
fi
for fs_test in $fs_tests; do
  if ! [[ "$fs_test" =~ ^src/[A-Za-z0-9._/-]+$ ]]; then
    echo "::error::scripts/checks/jest-fs-tests.txt names '${fs_test}', no safe path under src/."
    exit 1
  fi
done

echo 'Reduced run: tests related to the changed files, and the tests that read files through fs:'
echo "$files $fs_tests" | tr ' ' '\n'
finish_scope changed "$files $fs_tests"
