#!/usr/bin/env bash
# agent-resources: cpus=1
# Prints the FEATURE_ENV the harness starts front-api with, for the front-api image named as the only argument.
#
# front-api selects its feature switches once at boot from FEATURE_ENV and refuses a value it does not know
# (DFXswiss/front-api CONTRIBUTING.md, "Feature configuration"); this script never weakens that check, it only names a
# value the image knows. Its files `config/features/<env>.json` are the environments it knows:
# - `test`, front-api's switch set of test harnesses (every feature on, never deployed), whenever the image ships it.
#   This is the set the harness wants: every switched path of front-api runs.
# - `loc`, front-api's set of local runs, for an image without `test.json`. Those are the revisions from before the
#   set `test` existed (front-api `staging` and `main` until its release carries it); there no feature exists yet and
#   every file is `{}`, so `loc` selects exactly what `test` would.
# Any other content (no `config/features`, neither file, or a Docker error) stops the stack: there is no silent
# fallback to an environment of a deployment (dev, stg, prd) and none to an unset FEATURE_ENV.
set -euo pipefail

image="${1:-}"
if [[ -z "$image" ]]; then
  echo "usage: front-api-feature-env.sh <front-api image>" >&2
  exit 2
fi

# The image's working directory is front-api's /app (its Dockerfile); `ls` answers one file name per line. A
# Docker-level failure is told apart from an image without the directory by the exact marker of the last line.
if ! listing=$(docker run --rm --entrypoint sh "$image" -c 'ls -1 config/features 2>/dev/null; echo E2E_FEATURES_LISTED' 2>&1); then
  echo "front-api image '${image}' could not be probed for config/features. Output:" >&2
  printf '%s\n' "$listing" >&2
  exit 1
fi
if [[ "$(printf '%s\n' "$listing" | tail -n 1)" != 'E2E_FEATURES_LISTED' ]]; then
  echo "front-api image '${image}' answered the probe of config/features unexpectedly. Output:" >&2
  printf '%s\n' "$listing" >&2
  exit 1
fi

if printf '%s\n' "$listing" | grep -qx 'test.json'; then
  echo test
elif printf '%s\n' "$listing" | grep -qx 'loc.json'; then
  echo loc
else
  echo "front-api image '${image}' ships neither config/features/test.json nor config/features/loc.json;" \
    "the harness has no switch set to start it with." >&2
  exit 1
fi
