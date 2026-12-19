#!/usr/bin/env bash
# Whether STG CI/CD has already built exactly the tree of a push to main (.github/workflows/pr.yml, job build), so the
# push run of main need not build it again. Yes only when all of this holds:
# - HEAD is a merge whose tree equals the tree of its second parent (the release merge of staging into main);
# - that parent is on staging;
# - that parent carries a check run `Build and test` that completed with success (the build job of stg.yml, which
#   builds build:stg and widget:stg, or of this workflow).
# Every other case, an error included, builds (fail closed).
#
# Input (environment): GH_TOKEN, REPO (owner/name); GH_API overrides the `gh api` command (tests). The checkout must
# hold HEAD with its parents. Output: `built=true` or `built=false` in $GITHUB_OUTPUT (or stdout), the reason on stdout.
# scripts/checks/main-tree-built.test.mjs runs this script on real git histories with a stub of the API.
set -uo pipefail

decide() {
  echo "built=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  echo "$2"
  exit 0
}

second=$(git rev-parse --verify --quiet 'HEAD^2^{commit}') || decide false 'Build: HEAD is no merge commit.'
head_tree=$(git rev-parse 'HEAD^{tree}') || decide false 'Build: the tree of HEAD cannot be read.'
second_tree=$(git rev-parse "${second}^{tree}") || decide false 'Build: the tree of the second parent cannot be read.'
[ "$head_tree" = "$second_tree" ] || decide false "Build: the tree of HEAD differs from its second parent ${second}."
git fetch --quiet --no-tags origin '+refs/heads/staging:refs/remotes/origin/staging' ||
  decide false 'Build: staging cannot be fetched.'
git merge-base --is-ancestor "$second" refs/remotes/origin/staging ||
  decide false "Build: the second parent ${second} is not on staging."
api=${GH_API:-gh api}
runs=$($api "repos/${REPO}/commits/${second}/check-runs?check_name=Build%20and%20test&filter=all&per_page=100" \
  --jq '[.check_runs[] | select(.app.slug == "github-actions" and .status == "completed" and .conclusion == "success")] | length') ||
  decide false "Build: the check runs of ${second} cannot be read."
[[ "$runs" =~ ^[0-9]+$ ]] || decide false "Build: unexpected answer for the check runs of ${second}: ${runs}"
(( runs > 0 )) || decide false "Build: ${second} has no successful check run Build and test."
decide true "Skip the builds: the tree of HEAD is the tree of ${second} on staging, which has a successful Build and test."
