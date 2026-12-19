#!/bin/sh
# Starts the supervisor (station.mjs) with the station's command: with the image's own Node where it has one
# (wallet-api), else with the binary the station image carries.
set -eu
if command -v node > /dev/null 2>&1; then
  exec node /station/station.mjs "$@"
fi
exec /station/node /station/station.mjs "$@"
