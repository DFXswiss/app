#!/usr/bin/env bash
# Whether a push to main carries the evidence that its tree was tested in full (.github/workflows/pr.yml), so its run
# tests and builds nothing again. Yes only when one of these holds:
# 1. HEAD is a merge whose tree equals the tree of its second parent, that parent is on staging, and either the newest
#    commit status `release gate` of that parent is `success` set by GitHub Actions (the release gate passed, which
#    requires `PR CI full` and every heavy suite on exactly that commit), or that parent has a successful `PR CI full`
#    run;
# 2. HEAD itself has a successful `PR CI full` run (a run by hand on main, for example for the first release after
#    this rule or a push that is no release merge).
# A `PR CI full` run counts when it is a run of pr.yml started by hand (workflow_dispatch) in this repository on exactly
# that commit, with the run name `PR CI full` (no base: the full run) and the conclusion success. Every other case, an
# error included, answers no (fail closed).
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

# Whether a commit has a successful PR CI full run of this repository.
full_run() {
  local n
  n=$($api "repos/${REPO}/actions/workflows/pr.yml/runs?head_sha=$1&event=workflow_dispatch&per_page=100" \
    --jq "[.workflow_runs[] | select(.head_sha == \"$1\" and .display_title == \"PR CI full\" and .conclusion == \"success\" and .head_repository.full_name == \"${REPO}\")] | length") ||
    return 1
  [[ "$n" =~ ^[0-9]+$ ]] && (( n > 0 ))
}

head=$(git rev-parse --verify --quiet 'HEAD^{commit}') || decide false 'No evidence: HEAD cannot be read.'
full_run "$head" && decide true "Evidence: ${head} has a successful PR CI full run."

second=$(git rev-parse --verify --quiet 'HEAD^2^{commit}') ||
  decide false 'No evidence: HEAD is no merge commit and has no successful PR CI full run.'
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
full_run "$second" &&
  decide true "Evidence: the tree of HEAD is the tree of ${second} on staging, which has a successful PR CI full run."
decide false "No evidence: the release gate of ${second} is ${state}, and neither it nor HEAD has a successful PR CI full run."
