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
# frontend and API share one machine, and the frontend bundle calls http://localhost:3000 as well.
# In this multi-container harness that is false, so browser calls to localhost would miss the API.
# This script forwards local port 3000 so those URLs work.
#
# The upstream is front-api (E2E_LOOPBACK_UPSTREAM, compose.tests.yml): it answers its own routes, sends
# /v1/wallet/* to wallet-api and every other path to the API, as in the deployed environments. Without that
# variable the forwarder falls back to E2E_API_URL, the API alone.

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

# The hosted names of the harness (stg-app.dfx.swiss, dev-app.dfx.swiss, stg.api.dfx.swiss, dev.api.dfx.swiss) are
# answered by tls-edge with a certificate of a certificate authority made for this run (compose.yml). Chromium on
# Linux trusts the authorities in the NSS database of the user, so the authority goes there; WebAuthn runs only on
# a page whose certificate the browser trusts. Which names reach tls-edge is decided per spec
# (specs/fixtures/hosted-wallet.ts, --host-resolver-rules); every other name keeps its normal resolution.
TLS_CA="${E2E_TLS_CA:-/tls/ca.pem}"
if [[ -s "${TLS_CA}" ]]; then
  mkdir -p "${HOME}/.pki/nssdb"
  if [[ ! -f "${HOME}/.pki/nssdb/cert9.db" ]]; then
    certutil -d "sql:${HOME}/.pki/nssdb" -N --empty-password
  fi
  certutil -d "sql:${HOME}/.pki/nssdb" -D -n e2e-stack-test-ca >/dev/null 2>&1 || true
  certutil -d "sql:${HOME}/.pki/nssdb" -A -t "C,," -n e2e-stack-test-ca -i "${TLS_CA}"
else
  echo "No certificate authority of tls-edge at ${TLS_CA}: the hosted-name specs cannot open their pages." >&2
fi

# The machine of the run, for a browser crash that depends on it (hide-sme.c). Only an arm64 machine has these features,
# in its line `Features`: the flag `sme` of an AMD x86-64 machine is Secure Memory Encryption.
_cpu_has() {
  [[ "$(uname -m)" == aarch64 ]] && grep -qE "^Features[[:space:]]*:(.*[[:space:]])?$1([[:space:]]|\$)" /proc/cpuinfo
}
_sme=no
_sve=no
if _cpu_has sme; then _sme="yes, hidden from the browser"; fi
if _cpu_has sve; then _sve=yes; fi
echo "Machine of the tests: $(uname -m), $(nproc) cores, SME: ${_sme}, SVE: ${_sve}"

exec npx playwright test "$@"
