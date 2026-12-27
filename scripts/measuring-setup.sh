#!/usr/bin/env bash
# Prepares a fresh VM of the nightly measuring run of agent.dfx.swiss, as root in the root of the checkout.
# .agent/measuring.json names this script and the commands that follow it; the run is defined in ADR-2852 of
# DFXswiss/agent. KIND is `test` (heavy test runs), `time` (response times) or `enter` (writes the results into the
# lists). The full stack and the page stack take the DFX API, wallet-api and front-api from the directories `api`,
# `wallet-api` and `front-api` beside this checkout, where the platform puts them.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git iproute2
# The major version the images are built with.
major=$(sed -n 's/^FROM node:\([0-9]*\)-.*/\1/p' Dockerfile.handbook | head -1)
curl -fsSL "https://deb.nodesource.com/setup_$major.x" | bash - >/dev/null
apt-get install -y -qq nodejs
# The VM may bring another version in /usr/local/bin, which comes first on PATH.
ln -sf /usr/bin/node /usr/bin/npm /usr/bin/npx /usr/local/bin/
hash -r
node --version | grep "^v$major\."
npm ci --ignore-scripts --no-audit --no-fund

case $KIND in
  enter)
    # The run takes over the lines that change in the CSV files, so each row an entry alone has gets its line first.
    node scripts/test-runs/list.js --new
    node scripts/response-times/update.js --new
    ;;
  test)
    if ! command -v docker >/dev/null; then apt-get install -y -qq docker.io docker-buildx docker-compose-v2; fi
    ;;
  time)
    apt-get install -y -qq --no-install-recommends postgresql-16
    mkdir /root/page-stack
    bash e2e-stack/scripts/page-stack.sh prepare /root/page-stack
    npx --prefix /root/page-stack/app/e2e-stack playwright install-deps chromium
    ;;
esac
