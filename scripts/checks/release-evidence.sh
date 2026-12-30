#!/usr/bin/env bash
# Whether a push to main carries the evidence that its tree was tested (.github/workflows/pr.yml), so its run tests
# nothing again. Yes only when HEAD is a merge whose tree equals the tree of its second parent, that parent is on
# staging, and the newest commit status `release gate` of that parent is `success` set by GitHub Actions (the release gate
# judged the result rows of every heavy test run). Every other case, an error included, answers no (fail closed): no run
# in the CI makes up for it.
#
# Input (environment): GH_TOKEN, REPO (owner/name); GH_API overrides the `gh api` command (tests). The checkout must
# hold HEAD with its parents. Output: `evidence=true` or `evidence=false` in $GITHUB_OUTPUT (or stdout), the reason on
# stdout. scripts/checks/ci-scopes.test.mjs runs this script on real git histories with a stub of the API.
set -uo pipefail

decide() {
  echo "evidence=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  echo "$2"
  exit 0
}

[[ "${REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || decide false 'No evidence: REPO is no owner/name.'
api=${GH_API:-gh api}

head=$(git rev-parse --verify --quiet 'HEAD^{commit}') || decide false 'No evidence: HEAD cannot be read.'

second=$(git rev-parse --verify --quiet 'HEAD^2^{commit}') ||
  decide false 'No evidence: HEAD is no merge commit.'
head_tree=$(git rev-parse 'HEAD^{tree}') || decide false 'No evidence: the tree of HEAD cannot be read.'
second_tree=$(git rev-parse "${second}^{tree}") || decide false 'No evidence: the tree of the second parent cannot be read.'
[ "$head_tree" = "$second_tree" ] || decide false "No evidence: the tree of HEAD differs from its second parent ${second}."
git fetch --quiet --no-tags origin '+refs/heads/staging:refs/remotes/origin/staging' ||
  decide false 'No evidence: staging cannot be fetched.'
git merge-base --is-ancestor "$second" refs/remotes/origin/staging ||
  decide false "No evidence: the second parent ${second} is not on staging."
# The statuses of a commit, newest first; the first one of the context decides.
state=$($api "repos/${REPO}/commits/${second}/statuses?per_page=100" \
  --jq '[.[] | select(.context == "release gate")][0] | if . == null then "none" elif .creator.login == "github-actions[bot]" then .state else "foreign" end') ||
  state=unreadable
[ "$state" = success ] &&
  decide true "Evidence: the tree of HEAD is the tree of ${second} on staging, whose release gate passed."
decide false "No evidence: the release gate of ${second} is ${state}."
