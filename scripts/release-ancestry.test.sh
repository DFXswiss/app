#!/usr/bin/env bash
# Behaviour test of scripts/release-ancestry.sh on synthetic histories of the release path develop -> staging -> main.
# Each case builds a fresh repository in a temporary directory; nothing leaves the machine.
#
# Cases:
#   normal release history, both pairs                          pass
#   staging recreated from main, then develop -> main releases  rule 1 fails (two merge bases), rule 2 passes alone
#   the same history after the local repair merge               pass
#   a commit made directly on main                              rule 2 fails, rule 1 passes
#   a squash release into main                                  rule 2 fails
#   a develop -> main release that staging lacks                rule 2 fails (merge and its develop commit)
#   an octopus merge on main                                    rule 2 fails
#   develop -> staging criss-cross (main in staging and in develop) rule 1 fails, develop repair text
#   unrelated histories                                         rule 1 fails (no merge base)
#   wrong arguments                                             exit 2
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
script="$repo_root/scripts/release-ancestry.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

failures=0
fail() {
  echo "FAIL: $*" >&2
  failures=$((failures + 1))
}

# run <expected exit> <name> <args...>: runs the script, keeps its output in $out
run() {
  local want=$1 name=$2 got=0
  shift 2
  out=$(bash "$script" "$@" 2>&1) || got=$?
  if [ "$got" -ne "$want" ]; then
    fail "$name: exit $got, expected $want"
    printf '%s\n' "$out" >&2
  else
    echo "ok: $name (exit $got)"
  fi
}
has() { grep -Fq -- "$2" <<<"$out" || fail "$1: output lacks '$2'"; }
lacks() { ! grep -Fq -- "$2" <<<"$out" || fail "$1: output has '$2'"; }

new_repo() {
  rm -rf "$work/r"
  git init -q -b main "$work/r"
  cd "$work/r"
  git commit -q --allow-empty -m root
  git branch develop
  git branch staging
}
c() { git switch -q "$1" && git commit -q --allow-empty -m "$2"; }
# m <into> <from> [<from>...]: a merge commit as a pull request with "Create a merge commit" makes it
m() {
  local into=$1
  shift
  git switch -q "$into" && git merge -q --no-ff -m "merge $* into $into" "$@" >/dev/null
}
release() { c develop "$1" && m staging develop && m main staging; }

# Normal release history: develop -> staging -> main with merge commits.
new_repo
release d1
release d2
c develop d3
m staging develop
c develop d4
run 0 "normal main" main main staging
has "normal main" "have one merge base"
has "normal main" "Every commit of main outside the staging head is a release merge of staging."
run 0 "normal staging" staging staging develop
lacks "normal staging" "release merge of staging"

# DFXswiss/app#1854: staging recreated from main, then two releases develop -> main directly, then develop -> staging.
new_repo
release d1
git branch -f staging main
c develop d2
m main develop
c develop d3
m main develop
c develop d4
m staging develop
run 1 "criss-cross" main main staging
has "criss-cross" "have 2 merge bases instead of one"
has "criss-cross" "Merge bases:"
has "criss-cross" "merge develop into main"
has "criss-cross" "git merge --no-ff origin/main"
has "criss-cross" "a person with admin rights merges it"
# Rule 2 alone does not see it: every main commit outside staging is a first-parent merge with its second parent on staging.
lacks "criss-cross" "that are no release merge of staging"

# The repair: main merged into staging locally.
m staging main
run 0 "repaired" main main staging
c develop d5
m staging develop
m main staging
run 0 "released after repair" main main staging
run 0 "develop after repair" staging staging develop

# A commit made directly on main.
new_repo
release d1
c main hotfix
run 1 "hotfix on main" main main staging
has "hotfix on main" "1 commit(s) that the staging head"
has "hotfix on main" " hotfix"
lacks "hotfix on main" "merge bases instead of one"

# A squash release into main: a single-parent commit with the content of staging.
new_repo
release d1
c develop d2
m staging develop
c main "squash of staging"
run 1 "squash release" main main staging
has "squash release" " squash of staging"

# A release develop -> main that staging does not have yet: the merge and its develop commit.
new_repo
release d1
c develop d2
m main develop
run 1 "develop to main" main main staging
has "develop to main" "2 commit(s) that the staging head"
has "develop to main" " d2"
has "develop to main" " merge develop into main"

# An octopus merge on main.
new_repo
release d1
git switch -q -c side main
git commit -q --allow-empty -m side
c develop d2
m staging develop
m main staging side
run 1 "octopus" main main staging
has "octopus" " merge staging side into main"

# develop -> staging criss-cross: main merged into staging (the repair) and into develop, with a release pending.
new_repo
release d1
c develop d2
m staging develop
m staging main
git switch -q develop
git merge -q --no-ff -m "merge main into develop" main
c develop d3
run 1 "staging criss-cross" staging staging develop
has "staging criss-cross" "have 2 merge bases instead of one"
has "staging criss-cross" "git merge --no-ff origin/staging"
lacks "staging criss-cross" "release merge of staging"

# Unrelated histories.
new_repo
git switch -q --orphan other
git commit -q --allow-empty -m other
run 1 "unrelated" main main other
has "unrelated" "have 0 merge bases instead of one"
has "unrelated" " root"

# Wrong arguments.
run 2 "no arguments"
run 2 "unknown base" develop main staging
has "unknown base" "is not main or staging"
run 2 "unknown commit" main main does-not-exist
has "unknown commit" "is not a commit of this repository"

if [ "$failures" -ne 0 ]; then
  echo "$failures failure(s)" >&2
  exit 1
fi
echo "release-ancestry: all cases passed"
