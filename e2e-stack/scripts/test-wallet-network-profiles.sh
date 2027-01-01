#!/usr/bin/env bash
# Run in a disposable full-stack checkout with the same prerequisites as scripts/run.sh plus a
# wallet-api checkout at the revision under review. Only wallet-api-dev-waystone changes image.
# Profiles: none, waystone, lightning, spark (each case of passkey-wallet-networks.spec.ts).
# Example: E2E_WALLET_API_REPO=../wallet-api bash e2e-stack/scripts/test-wallet-network-profiles.sh
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

repo=${E2E_WALLET_API_REPO:-../wallet-api}
[[ "$repo" = /* ]] || repo="$STACK_DIR/../$repo"
revision=$(git -C "$repo" rev-parse --verify 'HEAD^{commit}')
work=$(mktemp -d)
export E2E_PROJECT="dfx-wallet-profiles-$(basename "$work" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]')"
cleanup() {
  local result=$?
  bash "$STACK_DIR/scripts/down.sh" || result=1
  for profile in none waystone lightning spark; do
    docker image rm "dfx-wallet-api:$E2E_PROJECT-$profile" >/dev/null 2>&1 || true
  done
  rm -rf -- "$work"
  exit "$result"
}
trap cleanup EXIT
log_info "Starting isolated wallet profiles for wallet-api $revision"
bash "$STACK_DIR/scripts/up.sh"

# none: no network; waystone: Waystone alone; lightning and spark: Bitcoin with exactly one of Lightning and Spark,
# whose one Spark session runs on the Spark simulator of wallet-sync-dev (no real provider, nothing leaves the sandbox).
for profile in none waystone lightning spark; do
  # Only the checked-in configuration of the disposable backend source is changed. A renamed or
  # added network must fail the setup, never silently change which networks a case exercises.
  mkdir "$work/$profile"
  git -C "$repo" archive "$revision" | tar -x -C "$work/$profile"
  node - "$work/$profile/src/config/environments/loc.ts" "$profile" <<'NODE'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const [, , path, profile] = process.argv;
const source = fs.readFileSync(path, 'utf8');
const blocks = [...source.matchAll(/^  walletNetworks: \{\r?\n([\s\S]*?)^  \},/gm)];
assert.equal(blocks.length, 1, 'expected one loc walletNetworks block');
const offered = { none: [], waystone: ['Waystone'], lightning: ['Bitcoin', 'Lightning'], spark: ['Bitcoin', 'Spark'] };
assert.ok(Object.hasOwn(offered, profile), `unknown profile ${profile}`);
const ids = [];
const block = blocks[0][0].replace(/^(    (\w+): )(true|false),/gm, (_, prefix, id) => {
  ids.push(id);
  return prefix + offered[profile].includes(id) + ',';
});
assert.deepEqual(ids.sort(), [
  'Arbitrum', 'Base', 'BinanceSmartChain', 'Bitcoin', 'BitcoinMutinynet', 'BitcoinRegtest', 'BitcoinTestnet4',
  'Ethereum', 'Lightning', 'Optimism', 'Polygon', 'Spark', 'Waystone',
]);
fs.writeFileSync(path, source.replace(blocks[0][0], () => block));
NODE
  image="dfx-wallet-api:$E2E_PROJECT-$profile"
  docker build --target e2e -t "$image" "$work/$profile"
  printf 'services:\n  wallet-api-dev-waystone:\n    image: %s\n' "$image" > "$work/profile.yml"
  compose -f "$work/profile.yml" up -d --no-deps --wait --wait-timeout 300 wallet-api-dev-waystone
  E2E_FULL_RUN= compose -f "$work/profile.yml" run --rm --no-deps -e "E2E_WALLET_NETWORK_PROFILE=$profile" tests \
    --project chromium passkey-wallet-networks.spec.ts --grep 'Isolated wallet-api network profile'
done
