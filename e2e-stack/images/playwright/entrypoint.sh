#!/usr/bin/env bash
set -euo pipefail

# Every canonical tests container gets its own synthetic Swiss IBAN pair. The clearing number
# 00000 cannot identify a bank; the remaining digits are generated independently for each value.
# Keep the values on stdout only long enough for read to capture them, and never log them.
read -r TEST_IBAN TEST_COUNTERPARTY_IBAN < <(
  node <<'NODE'
const { randomInt } = require('node:crypto');

function createTestIban() {
  const body = `00000${Array.from({ length: 12 }, () => randomInt(10)).join('')}`;
  const checksum = 98n - (BigInt(`${body}121700`) % 97n);
  return `CH${checksum.toString().padStart(2, '0')}${body}`;
}

const iban = createTestIban();
let counterpartyIban;
do {
  counterpartyIban = createTestIban();
} while (counterpartyIban === iban);

process.stdout.write(`${iban} ${counterpartyIban}\n`);
NODE
)
export TEST_IBAN TEST_COUNTERPARTY_IBAN

# The API's Config.url() hardcodes http://localhost:<port> for Environment.LOC, assuming
# frontend and API share one machine. In this multi-container harness that is false, so browser
# calls to localhost would miss the API. This script forwards local port 3000 to the real api
# service so those URLs work. Delete once the API base URL is configurable instead.

# The upstream is the gateway (E2E_LOOPBACK_UPSTREAM, compose.tests.yml): it routes /v1/wallet/* to wallet-api
# and every other path to the API, as front-api does in the deployed environments. Without that variable the
# forwarder falls back to E2E_API_URL, the API alone.

LISTEN_PORT="${E2E_LOOPBACK_PORT:-3000}"
API_URL="${E2E_LOOPBACK_UPSTREAM:-${E2E_API_URL:-http://api:3000}}"

# Strip scheme; keep host:port (or host) only — drop any path suffix.
# Defaults: http → port 80, https → port 443 when no :port is present.
_scheme="http"
case "${API_URL}" in
  https://*) _scheme="https" ;;
esac
_rest="${API_URL#http://}"
_rest="${_rest#https://}"
_rest="${_rest%%/*}"
if [[ "${_rest}" == *:* ]]; then
  UPSTREAM_HOST="${_rest%%:*}"
  UPSTREAM_PORT="${_rest##*:}"
else
  UPSTREAM_HOST="${_rest}"
  if [[ "${_scheme}" == "https" ]]; then
    UPSTREAM_PORT="443"
  else
    UPSTREAM_PORT="80"
  fi
fi

# bind=127.0.0.1: the forwarder exists so the app can reach the API under the hardcoded
# localhost URL it uses in this environment. Nothing outside this container needs it.
socat "TCP-LISTEN:${LISTEN_PORT},bind=127.0.0.1,fork,reuseaddr" "TCP:${UPSTREAM_HOST}:${UPSTREAM_PORT}" &

# Wait until the forwarder is actually accepting connections (fail loud if not).
_max_attempts=20
_attempt=0
while (( _attempt < _max_attempts )); do
  if (echo >/dev/tcp/127.0.0.1/"${LISTEN_PORT}") 2>/dev/null; then
    break
  fi
  _attempt=$((_attempt + 1))
  sleep 0.25
done
if (( _attempt >= _max_attempts )); then
  echo "forwarder failed to start listening on 127.0.0.1:${LISTEN_PORT}" >&2
  exit 1
fi

exec npx playwright test "$@"
