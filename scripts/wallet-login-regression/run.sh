#!/usr/bin/env bash
# agent-resources: cpus=8 memory=16GiB
# (the app's dev server alone peaks above 5 GiB of resident memory, next to Chromium: more than 8 GiB hold; see
# docs/wallet-login-regression.md)
#
# The wallet login regression suite of #2225 (docs/wallet-login-regression.md).
#
#   scripts/wallet-login-regression/run.sh [suite|controls|strict|extensions|check]
#
#   suite       (default) controls and strict in one run of the app
#   controls    behaviour that holds today; must pass
#   strict      the expectations of an open finding; fail on develop until the product is fixed (none at the moment:
#               the findings of #2225 are fixed and their cases are controls, so this mode finds no case and exits 1)
#   extensions  the real Rabby and MetaMask extensions (opt-in; see fetch-extensions.sh)
#   check       only checks the prerequisites
#
# Exit codes (summary.mjs decides 0, 1 and 2):
#   0   every selected case passed and the run had no error
#   1   anything unexpected: a control or an extension fact failed, a case was skipped, timed out or interrupted, a
#       strict case failed without its own #2225-F… diagnostic, the app's server failed, the report is missing or empty
#   2   only @strict cases failed, each with the #2225-F… diagnostic its title names (the known findings of #2225)
#   3   a prerequisite is missing
#   64  wrong usage
#
# Environment (all optional):
#   WALLET_LOGIN_CHROMIUM            Chromium or Chrome for Testing executable; else Playwright's own, else the newest
#                                    Chromium in $PLAYWRIGHT_BROWSERS_PATH or ~/.cache/ms-playwright, else one on PATH
#   WALLET_LOGIN_PORT                port of the app's dev server (default 3101)
#   WALLET_LOGIN_RESULTS             directory of the report and the failure artefacts
#                                    (default e2e/wallet-login/test-results)
#   WALLET_LOGIN_HEADED=1            headed browser; without a display it runs under xvfb-run
#   WALLET_LOGIN_RABBY_EXTENSION     unpacked Rabby extension (extensions only)
#   WALLET_LOGIN_METAMASK_EXTENSION  unpacked MetaMask extension (extensions only)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
MODE="${1:-suite}"

missing() {
  echo "wallet-login-regression: missing prerequisite: $*" >&2
  exit 3
}

case "$MODE" in
  suite) PROJECTS=(--project=controls --project=strict) ;;
  controls | strict | extensions) PROJECTS=("--project=$MODE") ;;
  check) PROJECTS=() ;;
  *)
    echo "usage: $0 [suite|controls|strict|extensions|check]" >&2
    exit 64
    ;;
esac

command -v node > /dev/null || missing "node (Node.js 20 or later) is not on PATH"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' ||
  missing "Node.js $(node -v) is too old; this repository builds with Node.js 20 or later"
[ -f node_modules/@playwright/test/package.json ] && [ -f node_modules/react-scripts/package.json ] ||
  missing "the dependencies are not installed; run: npm ci"

# The browser. Playwright's own download is never started here: on a machine without it the run names what to do
# instead of hanging on a download.
resolve_chromium() {
  if [ -n "${WALLET_LOGIN_CHROMIUM:-}" ]; then
    [ -x "$WALLET_LOGIN_CHROMIUM" ] || missing "WALLET_LOGIN_CHROMIUM=$WALLET_LOGIN_CHROMIUM is no executable file"
    echo "$WALLET_LOGIN_CHROMIUM"
    return
  fi
  local own
  own="$(node -e 'try { const p = require("playwright-core").chromium.executablePath(); if (require("fs").existsSync(p)) process.stdout.write(p); } catch {}')"
  if [ -n "$own" ]; then
    echo "$own"
    return
  fi
  local dir found
  for dir in "${PLAYWRIGHT_BROWSERS_PATH:-}" "$HOME/.cache/ms-playwright"; do
    [ -n "$dir" ] && [ -d "$dir" ] || continue
    found="$(ls -d "$dir"/chromium-*/chrome-linux*/chrome 2> /dev/null | sort -V | tail -n 1 || true)"
    if [ -n "$found" ]; then
      echo "$found"
      return
    fi
  done
  for found in chromium chromium-browser google-chrome; do
    if command -v "$found" > /dev/null; then
      command -v "$found"
      return
    fi
  done
  missing "no Chromium found; set WALLET_LOGIN_CHROMIUM to a Chromium or Chrome for Testing executable, or install Playwright's own once with: npx playwright install chromium"
}
WALLET_LOGIN_CHROMIUM="$(resolve_chromium)"
export WALLET_LOGIN_CHROMIUM
echo "wallet-login-regression: browser $("$WALLET_LOGIN_CHROMIUM" --version 2> /dev/null || echo "$WALLET_LOGIN_CHROMIUM")"

if [ "$MODE" = extensions ]; then
  for variable in WALLET_LOGIN_RABBY_EXTENSION WALLET_LOGIN_METAMASK_EXTENSION; do
    dir="${!variable:-}"
    [ -n "$dir" ] || missing "$variable is not set; run scripts/wallet-login-regression/fetch-extensions.sh and export what it prints"
    [ -f "$dir/manifest.json" ] || missing "$variable=$dir holds no unpacked extension (manifest.json)"
  done
fi

PORT="${WALLET_LOGIN_PORT:-3101}"
if (exec 3<> "/dev/tcp/127.0.0.1/$PORT") 2> /dev/null; then
  missing "port $PORT is in use; stop what listens there or set WALLET_LOGIN_PORT"
fi

RUNNER=()
if [ "${WALLET_LOGIN_HEADED:-}" = 1 ] && [ -z "${DISPLAY:-}" ]; then
  command -v xvfb-run > /dev/null || missing "WALLET_LOGIN_HEADED=1 without a display needs xvfb-run (apt-get install xvfb)"
  RUNNER=(xvfb-run --auto-servernum)
fi

if [ "$MODE" = check ]; then
  echo "wallet-login-regression: prerequisites present"
  exit 0
fi

RESULTS="${WALLET_LOGIN_RESULTS:-e2e/wallet-login/test-results}"
export WALLET_LOGIN_RESULTS="$RESULTS"
rm -f "$RESULTS/report.json"

set +e
"${RUNNER[@]}" npx playwright test -c playwright.wallet-login.config.ts "${PROJECTS[@]}"
playwright=$?
node scripts/wallet-login-regression/summary.mjs "$RESULTS/report.json"
verdict=$?
set -e

# The summary alone decides 0 and 2, and only when Playwright's own exit agrees: 0 with 0, 2 with Playwright's 1 (its
# code for failed cases). Any other combination - a crash, a signal, a missing report - is 1, never a known finding.
if [ "$verdict" = 0 ] && [ "$playwright" = 0 ]; then exit 0; fi
if [ "$verdict" = 2 ] && [ "$playwright" = 1 ]; then exit 2; fi
if [ "$verdict" != 1 ]; then
  echo "wallet-login-regression: Playwright ended with exit $playwright, the report says $verdict: counted as unexpected" >&2
fi
exit 1
