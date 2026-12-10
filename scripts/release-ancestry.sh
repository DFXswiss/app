#!/usr/bin/env bash
# Release ancestry check of the release path develop -> staging -> main.
#
# Usage: release-ancestry.sh <base-branch> <base-rev> <head-rev>
#   base-branch  main (the head is staging) or staging (the head is develop)
#   base-rev     the commit of the base branch, for example origin/main
#   head-rev     the commit of the head, for example the head SHA of the pull request
# Both commits and their full history must be in the local repository (checkout with fetch-depth 0).
# Exit 0: the rules hold. Exit 1: a rule fails; the offending commits and the repair are printed. Exit 2: usage.
#
# GitHub judges a pull request (mergeable, conflicting, the diff) against one merge base. When base and head have
# more than one merge base (a criss-cross), it may pick an old one and report a conflict for content that merges
# cleanly: DFXswiss/app#1854 (staging -> main) showed 1442 files instead of 300 and "dirty", because staging was
# recreated from main while two releases still went develop -> main directly.
#
# Rule 1 (into main and into staging): base and head have exactly one merge base.
# Rule 2 (into main only): every commit of main that the staging head does not contain is a merge commit on main's
#   first-parent chain whose second parent is an ancestor of the staging head, that is a release merge of staging.
# Neither rule is enough alone. Rule 2 lets the criss-cross of app#1854 pass: the develop -> main release merges
# #1661 and #1813 have second parents that staging received later through develop -> staging releases. Rule 1 lets a
# commit made directly on main pass, which staging never receives.
#
# Repair of a criss-cross: GitHub computes the mergeability of a repair pull request with one merge base as well, so
# a pull request opened from the other branch on GitHub shows the same false conflict. Git merges with all merge
# bases: build the merge commit locally, push it on a branch and merge that branch with a pull request.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: release-ancestry.sh <main|staging> <base-rev> <head-rev>" >&2
  exit 2
fi
base_branch=$1
case "$base_branch" in
  main) head_branch=staging ;;
  staging) head_branch=develop ;;
  *)
    echo "release-ancestry: base branch '${base_branch}' is not main or staging" >&2
    exit 2
    ;;
esac
if ! base=$(git rev-parse --verify --quiet "$2^{commit}") || ! head=$(git rev-parse --verify --quiet "$3^{commit}"); then
  echo "release-ancestry: '$2' or '$3' is not a commit of this repository" >&2
  exit 2
fi

failed=0
limit=50

# Rule 1: exactly one merge base. `git merge-base --all` exits 1 when there is none.
bases=$(git merge-base --all "$base" "$head" || true)
count=$(printf '%s' "$bases" | grep -c . || true)
if [ "$count" -ne 1 ]; then
  failed=1
  echo "::error::${head_branch} ${head:0:12} and ${base_branch} ${base:0:12} have ${count} merge bases instead of one. GitHub compares a pull request with one of them and can report a conflict for content that merges cleanly."
  echo "Merge bases:"
  for c in $bases; do
    git log -1 --format='  %H %s' "$c"
  done
  echo "Commits of ${base_branch} that ${head_branch} does not contain (first parent, at most ${limit}):"
  git log --first-parent --format='  %H %s' -n "$limit" "$base" "^$head"
fi

# Rule 2: into main, nothing but the release merges of staging is on main without being on the staging head.
# Written for bash 3.2 as well (a self-hosted macOS runner): no associative arrays, no empty arrays under set -u.
# $offending is a word list of commit hashes on purpose.
# shellcheck disable=SC2086
if [ "$base_branch" = main ]; then
  first_parent=$(git rev-list --first-parent "$base" "^$head")
  offending=""
  for c in $(git rev-list "$base" "^$head"); do
    parents=$(git rev-list --parents -n 1 "$c" | awk '{ print NF }')
    if [ "$parents" -eq 3 ] && grep -qxF "$c" <<<"$first_parent" && git merge-base --is-ancestor "$c^2" "$head"; then
      continue
    fi
    offending="$offending $c"
  done
  n=$(printf '%s\n' $offending | grep -c . || true)
  if [ "$n" -gt 0 ]; then
    failed=1
    echo "::error::main ${base:0:12} has ${n} commit(s) that the staging head ${head:0:12} does not contain and that are no release merge of staging (a merge commit on main's first-parent chain whose second parent is on staging)."
    echo "Offending commits (at most ${limit}):"
    for c in $(printf '%s\n' $offending | head -n "$limit"); do
      git log -1 --format='  %H %s' "$c"
    done
  fi
fi

if [ "$failed" -ne 0 ]; then
  if [ "$base_branch" = main ]; then
    cat <<'EOF'
Repair: merge main into staging with a content-neutral merge commit built locally. Do not open a pull request from
main into staging on GitHub: GitHub computes its mergeability with one merge base and shows the same false conflict.
  git fetch origin
  git switch -c repair-staging-ancestry origin/staging
  git merge --no-ff origin/main -m "Merge main into staging"
  git diff --stat origin/staging HEAD   # must be empty: the merge is content-neutral
  git push origin repair-staging-ancestry
Then merge the branch repair-staging-ancestry into staging with a pull request and a merge commit. Its head is not
develop, so the check "Release source branch" fails it by design; a person with admin rights merges it.
If the diff is not empty, main carries a change that staging lacks: bring that change through develop first.
EOF
  else
    cat <<'EOF'
Repair: merge staging into develop with a merge commit built locally. Do not open a pull request from staging into
develop on GitHub: GitHub computes its mergeability with one merge base and shows the same false conflict.
  git fetch origin
  git switch -c repair-develop-ancestry origin/develop
  git merge --no-ff origin/staging -m "Merge staging into develop"
  git diff --stat origin/develop HEAD   # shows what staging carries that develop lacks; review it
  git push origin repair-develop-ancestry
Then merge the branch repair-develop-ancestry into develop with a pull request and a merge commit.
EOF
  fi
  exit 1
fi

echo "${head_branch} ${head:0:12} and ${base_branch} ${base:0:12} have one merge base ($(printf '%s' "$bases" | cut -c1-12))."
if [ "$base_branch" = main ]; then
  echo "Every commit of main outside the staging head is a release merge of staging."
fi
