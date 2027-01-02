#!/usr/bin/env bash
# The commit a push of develop compares itself with for its Jest scope (.github/workflows/pr.yml, jobs tests-*): the newest
# earlier commit of develop whose check `Build and test` GitHub Actions ended with success. Not simply the commit before
# the push: a newer push cancels the run of the older one, and the changes of a cancelled or red run stay in the scope
# until a run passed on them.
# No such commit among the last 20, or an API that cannot be read, gives none: the whole suite runs (fail closed).
#
# Input (environment): GH_TOKEN, REPO (owner/name); GH_API overrides the `gh api` command (tests). The checkout must hold
# the history. Output: `since=<commit or empty>` in $GITHUB_OUTPUT (or stdout), the reason on stdout.
# scripts/checks/ci-scopes.test.mjs runs this script on a real git history with a stub of the API.
set -uo pipefail

decide() {
  echo "since=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  echo "$2"
  exit 0
}

[[ "${REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || decide '' 'Whole suite: REPO is no owner/name.'
api=${GH_API:-gh api}

commits=$(git rev-list --first-parent --skip=1 --max-count=20 HEAD) || decide '' 'Whole suite: the history cannot be read.'
for sha in $commits; do
  n=$($api "repos/${REPO}/commits/${sha}/check-runs?check_name=Build%20and%20test&per_page=100" \
    --jq '[.check_runs[] | select(.app.slug == "github-actions" and .conclusion == "success")] | length') ||
    decide '' "Whole suite: the checks of ${sha} cannot be read."
  [[ "$n" =~ ^[0-9]+$ ]] || decide '' "Whole suite: the checks of ${sha} cannot be read."
  (( n == 0 )) || decide "$sha" "Compared with ${sha}, the newest earlier commit whose Build and test passed."
done
decide '' 'Whole suite: none of the last 20 commits has a passed Build and test.'
