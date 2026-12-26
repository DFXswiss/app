#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# The switch set of the run (CONTRIBUTING.md, "Full-stack E2E tests"): `test` (the default) builds every app image with
# the tests' own set src/config/features/test.json and runs wallet-api of the loc app in its `loc` environment, as
# before; `prd` builds them with the file of Production src/config/features/prd.json of this checkout and runs that
# wallet-api in its `loc` environment with STG's test profile (WALLET_LOC_PROFILE=stg, DFXswiss/wallet-api#232): STG's
# switches, which equal Production's, and loc's chain list with BitcoinRegtest (a hosted environment never answers
# regtest). The relying party of the loc app's page http://localhost:3001 is then wallet-api's second relying party
# `localhost` (PASSKEY_LOCAL_ORIGIN), which only the `stg` and `dev` profiles accept. Any other value stops here. The
# values go to .env.generated below, so every later compose call (the tests, the builds) resolves the same ones.
E2E_SWITCH_SET="${E2E_SWITCH_SET:-test}"
case "$E2E_SWITCH_SET" in
  test)
    E2E_WALLET_API_LOC_PROFILE=
    E2E_WALLET_API_RP_ID=localhost
    E2E_WALLET_API_ORIGIN=http://localhost:3001
    E2E_WALLET_API_LOCAL_ORIGIN=
    ;;
  prd)
    E2E_WALLET_API_LOC_PROFILE=stg
    E2E_WALLET_API_RP_ID=stg-app.dfx.swiss
    E2E_WALLET_API_ORIGIN=https://stg-app.dfx.swiss
    E2E_WALLET_API_LOCAL_ORIGIN=http://localhost:3001
    ;;
  *)
    log_error "E2E_SWITCH_SET must be test or prd (got '${E2E_SWITCH_SET}')."
    exit 1
    ;;
esac
export E2E_SWITCH_SET E2E_WALLET_API_LOC_PROFILE E2E_WALLET_API_RP_ID E2E_WALLET_API_ORIGIN E2E_WALLET_API_LOCAL_ORIGIN
log_info "Switch set: ${E2E_SWITCH_SET} (app src/config/features/${E2E_SWITCH_SET}.json, wallet-api of the loc app: loc, profile ${E2E_WALLET_API_LOC_PROFILE:-none})."

# The three backends of the stack: the DFX API, wallet-api (the passkey wallet's backend, with electrs, the chain
# index of its sync service) and front-api (the public entry in front of both). For each, a prebuilt image wins
# (E2E_API_IMAGE, E2E_WALLET_API_IMAGE and E2E_ELECTRS_IMAGE, E2E_FRONT_API_IMAGE); otherwise it is built from a
# checkout: E2E_API_REPO, E2E_WALLET_API_REPO and E2E_FRONT_API_REPO, by default the sibling directories `api`,
# `wallet-api` and `front-api` next to this repository. There is no pinned revision: the caller decides which
# commit each checkout holds (CI builds the images of the resolved commits and passes them as E2E_*_IMAGE). A
# pre-built E2E_WALLET_API_IMAGE must be wallet-api's test-only build target `e2e` (wallet-sync-dev runs its
# `sync-hermetic`, README "Which wallet-api"); a released image does not start wallet-sync-dev.
resolve_repo() {
  local raw=$1 marker=$2 what=$3 variable=$4 dir
  if [[ "$raw" = /* ]]; then
    dir="$raw"
  else
    dir="$(cd "$STACK_DIR/.." && pwd)/${raw}"
  fi
  if [[ ! -f "$dir/$marker" ]]; then
    log_error "${what}: neither an image nor a checkout was given."
    log_error "Set ${variable} to a checkout of ${what}, or the matching E2E_*_IMAGE to a prebuilt image."
    log_error "Looked for: ${dir}/${marker}"
    exit 1
  fi
  (cd "$dir" && pwd)
}

# The tags carry the Compose project, so two stacks on one Docker host (parallel shards or runs with their own
# E2E_PROJECT) never retag each other's images.
if [[ -z "${E2E_API_IMAGE:-}" ]]; then
  api_repo="$(resolve_repo "${E2E_API_REPO:-../api}" Dockerfile 'the DFX API' E2E_API_REPO)"
  log_info "Building API image dfx-api:${E2E_PROJECT} from ${api_repo} ..."
  docker build -t "dfx-api:${E2E_PROJECT}" --build-arg GIT_COMMIT=e2e-stack "$api_repo"
  # Export so the probe below (and compose.yml's ${E2E_API_IMAGE}) always see a concrete tag.
  export E2E_API_IMAGE="dfx-api:${E2E_PROJECT}"
fi

if [[ -z "${E2E_WALLET_API_IMAGE:-}" || -z "${E2E_ELECTRS_IMAGE:-}" ]]; then
  wallet_api_repo="$(resolve_repo "${E2E_WALLET_API_REPO:-../wallet-api}" Dockerfile 'wallet-api' E2E_WALLET_API_REPO)"
fi
if [[ -z "${E2E_WALLET_API_IMAGE:-}" ]]; then
  # The `e2e` build target: the deployed image plus the test-only start command `sync-hermetic` (the Spark simulator)
  # that wallet-sync-dev runs (compose.yml); the deployed image has no simulator entrypoint. CI builds the same target
  # (.github/workflows/full-stack-e2e.yml).
  log_info "Building wallet-api image dfx-wallet-api:${E2E_PROJECT} (target e2e) from ${wallet_api_repo} ..."
  docker build --target e2e -t "dfx-wallet-api:${E2E_PROJECT}" "$wallet_api_repo"
  export E2E_WALLET_API_IMAGE="dfx-wallet-api:${E2E_PROJECT}"
fi
if [[ -z "${E2E_ELECTRS_IMAGE:-}" ]]; then
  # A Rust build of several minutes the first time; Docker's layer cache keeps it afterwards. CI builds it with
  # the GitHub Actions cache and passes E2E_ELECTRS_IMAGE (.github/workflows/full-stack-e2e.yml).
  log_info "Building electrs image dfx-wallet-api-electrs:${E2E_PROJECT} from ${wallet_api_repo}/docker/electrs ..."
  docker build -t "dfx-wallet-api-electrs:${E2E_PROJECT}" "$wallet_api_repo/docker/electrs"
  export E2E_ELECTRS_IMAGE="dfx-wallet-api-electrs:${E2E_PROJECT}"
fi

if [[ -z "${E2E_FRONT_API_IMAGE:-}" ]]; then
  # Dockerfile, as for the other two: front-api's entry file moved from server.js into its NestJS build.
  front_api_repo="$(resolve_repo "${E2E_FRONT_API_REPO:-../front-api}" Dockerfile 'front-api' E2E_FRONT_API_REPO)"
  log_info "Building front-api image dfx-front-api:${E2E_PROJECT} from ${front_api_repo} ..."
  # The checkout's commit as build argument GIT_COMMIT (front-api's /version and image label name it); empty when the
  # folder is no Git checkout, and front-api then reports null.
  front_api_commit="$(git -C "$front_api_repo" rev-parse HEAD 2>/dev/null || true)"
  docker build -t "dfx-front-api:${E2E_PROJECT}" --build-arg GIT_COMMIT="$front_api_commit" "$front_api_repo"
  export E2E_FRONT_API_IMAGE="dfx-front-api:${E2E_PROJECT}"
fi

# front-api's switch set (compose.yml, FEATURE_ENV of front-api, front-api-stg and front-api-dev): `test` when the
# image ships it, else `loc` for a front-api from before that set existed (scripts/front-api-feature-env.sh says why).
# front-api refuses an environment it does not know at boot, so the value comes from the image, not from this file.
if ! E2E_FRONT_API_FEATURE_ENV="$(bash "$STACK_DIR/scripts/front-api-feature-env.sh" "$E2E_FRONT_API_IMAGE")"; then
  log_error "Cannot choose the feature environment of front-api image '${E2E_FRONT_API_IMAGE}' (see above)."
  exit 1
fi
export E2E_FRONT_API_FEATURE_ENV
log_info "front-api runs with FEATURE_ENV=${E2E_FRONT_API_FEATURE_ENV} (its config/features/${E2E_FRONT_API_FEATURE_ENV}.json)."

# The commit front-api's image was built from, read from its label (prebuilt or built above):
# specs/shared/front-api-version.spec.ts checks that /version names exactly it. Empty for an image without the label.
E2E_FRONT_API_COMMIT="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$E2E_FRONT_API_IMAGE" 2>/dev/null || true)"
[[ "$E2E_FRONT_API_COMMIT" == "<no value>" ]] && E2E_FRONT_API_COMMIT=""
export E2E_FRONT_API_COMMIT

# Same pattern for the three images built from this repository (frontend, widget, tests): remember whether the
# caller provided a prebuilt image BEFORE defaulting — after the exports below the variables are always set and
# that distinction is gone. CI sets them to the tags it built once per run (see
# .github/workflows/full-stack-e2e.yml); locally they stay unset and the harness builds as usual.
frontend_prebuilt=${E2E_FRONTEND_IMAGE:+1}
widget_prebuilt=${E2E_WIDGET_IMAGE:+1}
tests_prebuilt=${E2E_TESTS_IMAGE:+1}
# Export concrete defaults so the ${E2E_FRONTEND_IMAGE}/${E2E_WIDGET_IMAGE} references in
# compose.yml / compose.tests.yml resolve to the same tag in every compose invocation:
# `compose build` tags the local build with exactly this name, and `compose up` runs it.
export E2E_FRONTEND_IMAGE="${E2E_FRONTEND_IMAGE:-dfx-services-frontend:e2e}"
export E2E_WIDGET_IMAGE="${E2E_WIDGET_IMAGE:-dfx-services-widget:e2e}"
export E2E_TESTS_IMAGE="${E2E_TESTS_IMAGE:-dfx-e2e-stack-tests:e2e}"

# The API has to be able to survive an unreachable third party on its own. It could not always:
# a Spark SDK failure reached the process error handler, whose own logging call threw on the value
# it was handed, and the process exited. An image without that fix cannot come up in this network,
# and the harness will not paper over it — an earlier version set --unhandled-rejections=warn for
# the whole process, which silences every unhandled rejection, including ones introduced later.
#
# safe-log is the module that closes it, so its presence is what gets probed. The image runs as a
# non-root user, so a search from / walks into directories it may not read and find exits non-zero
# on those alone: discard find's own status and its stderr, and answer with one exact word so a
# stray line from the Docker client cannot be mistaken for a match. A Docker-level failure still
# surfaces, because then `docker run` never reaches the `exit 0` below.
if ! probe_output=$(
  docker run --rm --entrypoint sh "$E2E_API_IMAGE" -c \
    "if find / -xdev -name 'safe-log.js' -not -path '*/node_modules/*' -print -quit 2>/dev/null | grep -q .; then echo E2E_PROBE_FOUND; fi; exit 0" 2>&1
); then
  log_error "Failed to probe API image '${E2E_API_IMAGE}' for safe-log.js."
  log_error "docker run exited non-zero (image missing/broken, or Docker error). Output:"
  log_error "${probe_output}"
  exit 1
fi

if ! printf '%s\n' "$probe_output" | grep -qx 'E2E_PROBE_FOUND'; then
  log_error "API image '${E2E_API_IMAGE}' predates the guarded process error handling (no safe-log.js)."
  log_error "It cannot stay up in this network: the error handler throws while logging and the"
  log_error "process exits. Build the image from an API revision that carries the fix."
  exit 1
fi

# Record the decision where every later Compose invocation will read it. Exporting alone is not
# enough: the test run is a separate `docker compose` call in a separate shell, and a service whose
# resolved configuration differs from the running container gets recreated — which restarted the
# API without the option and killed it mid-run.
#
# The file is generated and rewritten on every up, so it carries its own name rather than `.env`,
# which belongs to whoever works here. Because an explicit --env-file replaces Compose's own `.env`
# handling, a developer's `.env` is copied in first, so their settings keep working.
generated_env="$STACK_DIR/.env.generated"
: > "$generated_env"
if [[ -f "$STACK_DIR/.env" ]]; then
  cat "$STACK_DIR/.env" >> "$generated_env"
  printf '\n' >> "$generated_env"
fi
printf 'E2E_API_IMAGE=%s\n' "$E2E_API_IMAGE" >> "$generated_env"
# Same reasoning for the frontend and widget images: every later compose call must resolve
# them to the tags decided here, prebuilt or locally built.
printf 'E2E_FRONTEND_IMAGE=%s\n' "$E2E_FRONTEND_IMAGE" >> "$generated_env"
printf 'E2E_WIDGET_IMAGE=%s\n' "$E2E_WIDGET_IMAGE" >> "$generated_env"
printf 'E2E_TESTS_IMAGE=%s\n' "$E2E_TESTS_IMAGE" >> "$generated_env"
printf 'E2E_WALLET_API_IMAGE=%s\n' "$E2E_WALLET_API_IMAGE" >> "$generated_env"
printf 'E2E_ELECTRS_IMAGE=%s\n' "$E2E_ELECTRS_IMAGE" >> "$generated_env"
printf 'E2E_FRONT_API_IMAGE=%s\n' "$E2E_FRONT_API_IMAGE" >> "$generated_env"
# The switch set and what follows from it (top of this file): the builds, wallet-api and the tests read them.
printf 'E2E_SWITCH_SET=%s\n' "$E2E_SWITCH_SET" >> "$generated_env"
printf 'E2E_WALLET_API_LOC_PROFILE=%s\n' "$E2E_WALLET_API_LOC_PROFILE" >> "$generated_env"
printf 'E2E_WALLET_API_RP_ID=%s\n' "$E2E_WALLET_API_RP_ID" >> "$generated_env"
printf 'E2E_WALLET_API_ORIGIN=%s\n' "$E2E_WALLET_API_ORIGIN" >> "$generated_env"
printf 'E2E_WALLET_API_LOCAL_ORIGIN=%s\n' "$E2E_WALLET_API_LOCAL_ORIGIN" >> "$generated_env"
printf 'E2E_FRONT_API_FEATURE_ENV=%s\n' "$E2E_FRONT_API_FEATURE_ENV" >> "$generated_env"
printf 'E2E_FRONT_API_COMMIT=%s\n' "$E2E_FRONT_API_COMMIT" >> "$generated_env"
# A fresh PIV attestation test chain for this run, made in memory and never committed: the API's local environment
# trusts its root (and only that environment does), and the tests sign the attestation of a stand-in YubiKey with its
# f9 key, so hardware-key.spec.ts runs a real self-registration. Every up makes a new chain, so the API and the tests
# always read the same one from this file.
node "$STACK_DIR/scripts/piv-test-chain.mjs" >> "$generated_env"
# The same for the WebAuthn fallback: a fresh FIDO attestation test chain. Its root goes to api-webauthn (the API process
# with the WebAuthn origin http://localhost:3001, compose.yml), its attestation certificate and key to the tests, whose
# stand-in YubiKey answers navigator.credentials with attestations of that chain (hardware-key.spec.ts).
node "$STACK_DIR/scripts/fido-test-chain.mjs" >> "$generated_env"
# A fresh payment webhook signing key for this run, made in memory and never committed: the API signs the webhooks of
# payment links with it (P-256 PKCS#8 PEM; the API reads newlines as <br>, so the PEM fits on one line).
node -e "
const { generateKeyPairSync } = require('crypto');
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).trim().replace(/\n/g, '<br>');
process.stdout.write('E2E_PAYMENT_WEBHOOK_PRIVATE_KEY=' + pem + '\n');
" >> "$generated_env"
# A fresh X25519 test key pair for the DFX link of the merged business history, made in memory and never committed:
# wallet-api in DEV seals the DFX history credentials to the public key, its sync service opens them with the private
# key (compose.yml, wallet-api-dev and wallet-sync-dev). Both raw 32 bytes in base64url, as wallet-api reads them.
node -e "
const { generateKeyPairSync } = require('crypto');
const { publicKey, privateKey } = generateKeyPairSync('x25519');
process.stdout.write('E2E_WALLET_DFX_CREDENTIAL_PUBLIC_KEY=' + publicKey.export({ format: 'jwk' }).x + '\n');
process.stdout.write('E2E_SYNC_DFX_CREDENTIAL_KEY=' + privateKey.export({ format: 'jwk' }).d + '\n');
" >> "$generated_env"

if [[ -z "$frontend_prebuilt" ]]; then
  log_info "Building frontend image..."
  compose build frontend
else
  log_info "Using prebuilt frontend image ${E2E_FRONTEND_IMAGE} - skipping the local build."
fi

# Rebuild frontend-widget too: Compose auto-builds a *missing* image, but never rebuilds an
# *existing* one on its own. Without this, a source change that affects the widget bundle
# (src/index-widget.tsx or anything it imports) would leave the previous widget image running,
# and widget.spec.ts would keep testing stale code while staying green — the exact failure mode
# this harness exists to catch. A prebuilt image passed in via E2E_WIDGET_IMAGE does not have
# that problem: CI builds it from exactly the resolved revision of this run.
if [[ -z "$widget_prebuilt" ]]; then
  log_info "Building frontend-widget image..."
  compose build frontend-widget
else
  log_info "Using prebuilt frontend-widget image ${E2E_WIDGET_IMAGE} - skipping the local build."
fi

# Rebuild the tests image here (not only from run.sh): Compose never rebuilds an *existing*
# image on its own, and specs are COPY'd at build time with no bind mounts. A shared stack
# started by up.sh and exercised from a separate shell — including a CI rerun that reuses the
# same Compose project — would otherwise keep running a stale tests image while the checkout
# already has newer specs. Always rebuild, even when frontend/widget images are prebuilt;
# normal Docker layer cache still applies. A prebuilt tests image (E2E_TESTS_IMAGE, built by CI from this very
# checkout) is the one exception.
if [[ -z "$tests_prebuilt" ]]; then
  build_tests_image
else
  log_info "Using prebuilt tests image ${E2E_TESTS_IMAGE} - skipping the local build."
fi

# The small images of this directory (wallet-link, price mock, wallet-api's database, debug proxy): Compose builds
# a missing image but never rebuilds an existing one, so a changed link or mock would otherwise keep running the
# old one. Layer cache makes this a few seconds when nothing changed.
log_info "Building wallet-link, wallet-link-stg, wallet-link-dev, wallet-link-locdev, wallet-link-locstg, price-mock, wallet-db and proxy images..."
compose build wallet-link wallet-link-stg wallet-link-dev wallet-link-locdev wallet-link-locstg price-mock wallet-db proxy

# The hosted relying parties and the isolated loc builds of STG's and DEV's wallet-api profile (compose.yml; the specs
# that use them are listed in README.md, "The hosted relying parties"): the app built for STG and DEV, their databases,
# and tls-edge (their front-api uses the front-api image). The app builds always run here, from this checkout: there is
# no prebuilt image of them, and a stale one would test old code. They share the dependency layer of `frontend`.
# The isolated loc builds (frontend-locdev, frontend-locstg) carry the onchain cases that need DEV's or STG's
# wallet-api switches, since the STG and DEV builds run Bitcoin mainnet, which no chain of this sandbox serves.
# The four app builds run in batches of at most two (lib.sh, build_app_images): four at once ran the runner out of
# memory. A failed batch ends the start here (set -e).
log_info "Building the STG and DEV databases and tls-edge..."
compose build wallet-db-stg wallet-db-dev tls-edge
build_app_images

# The app as Cloudflare Pages serves it, with the builds of a deploy (compose.yml, frontend-pages; the update cases of
# specs/pwa-update.spec.ts). Always from this checkout, like the STG and DEV builds: there is no prebuilt image.
log_info "Building the frontend-pages image (four app builds served by wrangler's Pages runtime)..."
compose build frontend-pages

# The regtest chain first: electrs leaves its start-up wait only once bitcoind is past the initial block
# download, which on a fresh regtest chain means once a block exists.
log_info "Starting the regtest chain (bitcoind)..."
compose up -d bitcoind
# bitcoind healthcheck budget (compose.yml): start_period 5s + retries 40 * (interval 3s + timeout 5s) = 325s.
if ! wait_for_healthy bitcoind 340; then
  log_error "bitcoind failed to become healthy. Recent logs:"
  service_logs --tail=100 bitcoind || true
  exit 1
fi
bitcoin_cli() {
  compose exec -T bitcoind bitcoin-cli -regtest -rpcuser=e2e -rpcpassword=e2e-regtest "$@"
}
# The funding wallet of the tests (specs/fixtures/regtest.ts): 101 blocks, so its first coinbase is spendable.
if ! bitcoin_cli listwallets | grep -q '"e2e-funding"'; then
  bitcoin_cli -named createwallet wallet_name=e2e-funding load_on_startup=true > /dev/null
fi
if [[ "$(bitcoin_cli getblockcount)" -lt 101 ]]; then
  funding_address="$(bitcoin_cli -rpcwallet=e2e-funding getnewaddress)"
  bitcoin_cli generatetoaddress 101 "$funding_address" > /dev/null
fi

# wallet-api before its sync service: the sync service waits for a healthy wallet-api (compose.yml), and a
# `compose up` that waits on a dependency which never gets healthy fails with one line and no logs. Starting
# wallet-api on its own lets the wait below print what went wrong (migrations, roles, configuration).
log_info "Starting wallet-api (wallet-db, wallet-api, price-mock, electrs)..."
compose up -d --no-deps wallet-db
# wallet-db healthcheck budget (compose.yml): start_period 10s + retries 20 * (interval 5s + timeout 5s) = 210s.
if ! wait_for_healthy wallet-db 240; then
  log_error "wallet-api's database failed to become healthy. Recent logs:"
  service_logs --tail=200 wallet-db || true
  exit 1
fi
compose up -d --no-deps wallet-api price-mock electrs
# wallet-api healthcheck budget (compose.yml): start_period 20s + retries 30 * (interval 5s + timeout 5s) =
# 320s; it runs its migrations first.
if ! wait_for_healthy wallet-api 340; then
  log_error "wallet-api failed to become healthy. Recent logs:"
  service_logs --tail=200 wallet-db wallet-api || true
  exit 1
fi

# wallet-api in STG and DEV, each with its own database, started on their own for the same reason as wallet-api.
log_info "Starting wallet-api in STG and DEV (wallet-db-stg, wallet-db-dev, wallet-api-stg, wallet-api-dev)..."
compose up -d --no-deps wallet-db-stg wallet-db-dev
for service in wallet-db-stg wallet-db-dev; do
  if ! wait_for_healthy "$service" 240; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done
compose up -d --no-deps wallet-api-stg wallet-api-dev
for service in wallet-api-stg wallet-api-dev; do
  if ! wait_for_healthy "$service" 340; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "${service/wallet-api/wallet-db}" "$service" || true
    exit 1
  fi
done
# The second wallet-api process in DEV, without the DFX link key (compose.yml, wallet-api-dev-unlinked), on the schema
# wallet-api-dev has just migrated.
# The third one, in the shared Waystone mode (compose.yml, wallet-api-dev-waystone), on the same schema.
compose up -d --no-deps wallet-api-dev-unlinked wallet-api-dev-waystone
for service in wallet-api-dev-unlinked wallet-api-dev-waystone; do
  if ! wait_for_healthy "$service" 340; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done

# wallet-api-locstg (STG's profile behind the isolated loc build) starts here too, with wallet-link-locstg: front-api-locstg
# starts below with --no-deps, which skips its dependency on them, and nothing else starts them (full-stack run
# 50653127556, Shard 23: front-api-locstg answered 503 to every wallet route). wallet-api-locdev comes with
# wallet-link-locdev.
log_info "Starting stack (db, api, frontend, wallet-api's sync services, wallet-link, wallet-link-stg, wallet-link-dev, wallet-link-locdev, wallet-link-locstg)..."
if ! compose up -d db api frontend wallet-sync wallet-sync-stg wallet-sync-dev wallet-link wallet-link-stg \
  wallet-link-dev wallet-link-locdev wallet-link-locstg; then
  log_error "The stack did not start. Recent logs:"
  service_logs --tail=200 api wallet-api wallet-sync wallet-sync-stg wallet-sync-dev electrs price-mock wallet-link \
    wallet-link-stg wallet-link-dev wallet-api-locdev wallet-link-locdev wallet-api-locstg wallet-link-locstg || true
  exit 1
fi

# db healthcheck budget (compose.yml): a probe may take its own timeout before it counts as a
# failure, so the budget is start_period 10s + retries 20 * (interval 5s + timeout 5s) = 210s.
if ! wait_for_healthy db 240; then
  log_error "Database failed to become healthy. Recent API logs:"
  service_logs --tail=200 api || true
  exit 1
fi

# API healthcheck budget (compose.yml): start_period 60s + retries 30 * (interval 10s + timeout
# 5s) = 510s before Docker itself marks the container unhealthy. This wait must stay >= that
# budget, or up.sh reports a false failure while the container is still inside its allowed window.
if ! wait_for_healthy api 540; then
  log_error "API failed to become healthy. Recent API logs:"
  service_logs --tail=200 api || true
  exit 1
fi

# Rows the API reads into memory once at boot have to exist before that boot, and the schema only
# exists after the API has created it — so the API starts, gets seeded, and starts again. The rows
# that need this today are the transaction specifications behind the minimum-amount checks (CHF in
# for buy, ETH in for sell): TransactionHelper fills its cache in onModuleInit and refreshes it only
# every five minutes, so a row written afterwards stays invisible for the length of a whole test run.
# The ETH minimum is small because the sell and swap tests quote 0.1 ETH and must stay above it.
# AED (priced by the seed's price rules) is offered on the buy screen as well, so that GET /v1/fiat lists a payable
# currency without a personal IBAN (personalIbanAvailable false) for specs/buy.spec.ts; the API and front-api cache
# the fiat list, so the row has to change before this restart as well.
log_info "Seeding boot-cached master data and restarting the API so it reads it..."
compose exec -T db psql -v ON_ERROR_STOP=1 -U sa -d dfx <<'SQL'
INSERT INTO transaction_specification (system, asset, direction, "minVolume", "minFee")
SELECT 'Fiat', 'CHF', 'In', 1, 0
WHERE NOT EXISTS (
  SELECT 1 FROM transaction_specification WHERE system = 'Fiat' AND asset = 'CHF' AND direction = 'In'
);
INSERT INTO transaction_specification (system, asset, direction, "minVolume", "minFee")
SELECT 'Ethereum', 'ETH', 'In', 0.05, 0
WHERE NOT EXISTS (
  SELECT 1 FROM transaction_specification WHERE system = 'Ethereum' AND asset = 'ETH' AND direction = 'In'
);
UPDATE fiat SET sellable = true WHERE name = 'AED';
SQL
# The TIN settings of the tax self-certification (e2e-stack/specs/kyc-tax-residence.spec.ts). The API's migration
# SeedCountryTaxSettings1797900000001 writes them, and this harness runs no migrations (schema by synchronize, see
# README.md), so every country would keep the column defaults (Required for both person types, no format). The values
# of the countries the spec uses are copied from that migration (DFXswiss/backend#6927): Switzerland NotIssued for
# both; Austria Optional for individuals, Required for entities, with its format; Germany Required for individuals,
# Optional for entities, without a format; the Netherlands the defaults Required with its format. Written before the
# restart below, so the API's country cache never holds the defaults. The heredoc is quoted, so the shell passes the
# backslashes of the formats through as they are, and PostgreSQL's standard strings keep them. A missing country row
# fails the start; a second run writes the same values.
# The columns exist only in the schema of an API with DFXswiss/backend#6927. The schema is read first: with all four
# columns the settings are written, and a missing country row fails the start; without any of them the API has no tax
# self-certification, the seed is skipped and the harness starts (the tax residence spec then names the missing columns
# as its prerequisite, and front-api's database route /v1/country answers 503 against such a schema, compose.yml, so a
# spec that needs the country list without a session fails as well); a schema with only some of them fails the start.
tax_tin_columns="$(
  compose exec -T db psql -v ON_ERROR_STOP=1 -U sa -d dfx -At <<'SQL' | tr -d '[:space:]'
SELECT count(*) FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = 'country'
  AND column_name IN ('taxTinIndividual', 'taxTinEntity', 'taxTinFormat', 'taxTinFormatDescription');
SQL
)"
if [ "$tax_tin_columns" = "0" ]; then
  log_warn "The table country has no TIN columns (an API without DFXswiss/backend#6927): skipping the TIN settings; e2e-stack/specs/kyc-tax-residence.spec.ts cannot pass against this API."
elif [ "$tax_tin_columns" != "4" ]; then
  log_error "The table country has $tax_tin_columns of the 4 TIN columns (taxTinIndividual, taxTinEntity, taxTinFormat, taxTinFormatDescription): the TIN settings cannot be written."
  exit 1
else
log_info "Writing the TIN settings of the countries the tax residence spec uses..."
compose exec -T db psql -v ON_ERROR_STOP=1 -U sa -d dfx <<'SQL'
CREATE TEMP TABLE e2e_country_tax ("symbol", "taxTinIndividual", "taxTinEntity", "taxTinFormat", "taxTinFormatDescription") AS
VALUES
  ('CH', 'NotIssued', 'NotIssued', NULL::varchar, NULL::varchar),
  ('AT', 'Optional', 'Required', '\d{2}-?\d{3}/?\d{4}', '9 digits (99-999/9999)'),
  ('DE', 'Required', 'Optional', NULL, NULL),
  ('NL', 'Required', 'Required', '\d{9}', '9 digits');
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t."symbol", ', ') INTO missing
  FROM e2e_country_tax t
  WHERE NOT EXISTS (SELECT 1 FROM country c WHERE c."symbol" = t."symbol");
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'country rows missing for the TIN settings: %', missing;
  END IF;
END
$$;
UPDATE country c
SET "taxTinIndividual" = t."taxTinIndividual",
  "taxTinEntity" = t."taxTinEntity",
  "taxTinFormat" = t."taxTinFormat",
  "taxTinFormatDescription" = t."taxTinFormatDescription"
FROM e2e_country_tax t
WHERE c."symbol" = t."symbol";
SQL
fi
# The request side of the tax self-certification (process KycTaxResidence) is permitted by DISABLED_PROCESSES of the api
# service and switched off here through the API's runtime list of switched-off processes (setting disabledProcess, a
# JSON array of process names): with it on, the KYC ladder of every individual and organization holds the step
# TaxResidence, which the other specs do not expect. kyc-tax-residence.spec.ts takes the name out of the setting for
# its own cases and writes the setting back afterwards. Written before the restart below, so the API never runs with
# the process on outside that spec; a second run keeps a list that already names it. An API without the process
# ignores the name.
log_info "Switching the request side of the tax self-certification off at runtime (setting disabledProcess)..."
compose exec -T db psql -v ON_ERROR_STOP=1 -U sa -d dfx <<'SQL'
INSERT INTO setting (key, value) VALUES ('disabledProcess', '["KycTaxResidence"]')
ON CONFLICT (key) DO UPDATE
SET value = CASE
  WHEN setting.value::jsonb ? 'KycTaxResidence' THEN setting.value
  ELSE (setting.value::jsonb || '["KycTaxResidence"]'::jsonb)::text
END;
SQL
compose restart api
if ! wait_for_healthy api 540; then
  log_error "API failed to become healthy after the seed restart. Recent API logs:"
  service_logs --tail=200 api || true
  exit 1
fi

# front-api's login for its database routes (compose.yml, front-api): SELECT on country and language and nothing
# else, so a query of any other table fails instead of passing as the schema owner. The tables exist only now that
# the API has built the schema, and front-api starts below; on a database kept from an earlier up the role is
# already there and the grants are repeated.
log_info "Creating front-api's read-only database login..."
compose exec -T db psql -v ON_ERROR_STOP=1 -U sa -d dfx <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'front_api_e2e') THEN
    CREATE ROLE front_api_e2e LOGIN PASSWORD 'front_api_e2e';
  END IF;
END
$$;
GRANT CONNECT ON DATABASE dfx TO front_api_e2e;
GRANT USAGE ON SCHEMA public TO front_api_e2e;
GRANT SELECT ON country, language TO front_api_e2e;
SQL

# The further API processes (compose.yml): api-webauthn with the WebAuthn origin of the staff YubiKey fallback,
# api-switch-off with the switch hardwareKeyLogin off, api-approval (the one process without
# LOC_HARDWARE_KEY_ADMIN_APPROVAL=off, so it runs that switch as backend src/config/environments/loc.ts sets it), and
# api-dev-login, the DFX API of the DEV pair with the dev
# login text, which front-api-dev reaches (so before the hosted names below). Only now, on the schema and the seeded rows
# of the api service, which they neither create nor change; none needs another, so they start together and each gets
# the api service's healthcheck budget.
extra_apis=(api-webauthn api-switch-off api-approval api-dev-login)
log_info "Starting ${extra_apis[*]} (the further API processes)..."
if ! compose up -d --no-deps "${extra_apis[@]}"; then
  log_error "The further API processes did not start. Recent logs:"
  service_logs --tail=200 "${extra_apis[@]}" || true
  exit 1
fi
for service in "${extra_apis[@]}"; do
  if ! wait_for_healthy "$service" 540; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done

# wallet-sync healthcheck budget (compose.yml): start_period 20s + retries 60 * (interval 5s + timeout 5s) =
# 620s. Healthy means /health `ok`: no job is overdue and electrs's index is within 2 blocks of bitcoind's tip.
if ! wait_for_healthy wallet-sync 640; then
  log_error "The wallet-api sync service failed to become healthy. Recent logs:"
  service_logs --tail=200 wallet-sync electrs || true
  exit 1
fi

for service in wallet-link wallet-link-stg wallet-link-dev wallet-link-locdev wallet-link-locstg; do
  if ! wait_for_healthy "$service" 120; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done

# front-api only now: its first background refresh reads the API (swagger and the public cache), so the API has
# to be up with its seeded data. The debug proxy sits in front of it.
log_info "Starting front-api and the debug proxy..."
if ! compose up -d --no-recreate front-api proxy; then
  log_error "front-api did not start. Recent logs:"
  service_logs --tail=200 front-api || true
  exit 1
fi
# front-api healthcheck budget (compose.yml): start_period 5s + retries 40 * (interval 3s + timeout 3s) = 245s.
# Healthy means its public cache is filled from the API.
if ! wait_for_healthy front-api 260; then
  log_error "front-api failed to become healthy. Recent logs:"
  service_logs --tail=200 front-api api || true
  exit 1
fi

# The sync services of wallet-api in STG and DEV: same budget, same chain.
for service in wallet-sync-stg wallet-sync-dev; do
  if ! wait_for_healthy "$service" 640; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" electrs || true
    exit 1
  fi
done

# The wallet-api processes of the isolated loc profiles, healthy before the front-api processes in front of them start
# below with --no-deps (front-api-locdev through wallet-link-locdev, front-api-locstg through wallet-link-locstg).
# wallet-api's budget.
for service in wallet-api-locdev wallet-api-locstg; do
  if ! wait_for_healthy "$service" 340; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done

# The hosted names: the STG and DEV builds and their front-api behind tls-edge. front-api-stg and front-api-dev
# have front-api's budget (245s); the builds and tls-edge the frontend's (85s, rounded up); tls-edge makes this
# run's certificate authority at its first start.
log_info "Starting the hosted names and the isolated loc builds (frontend-*, front-api-*, tls-edge)..."
if ! compose up -d --no-deps frontend-stg frontend-dev frontend-locdev frontend-locstg front-api-stg front-api-dev \
  front-api-locdev front-api-locstg tls-edge; then
  log_error "The hosted names did not start. Recent logs:"
  service_logs --tail=200 frontend-stg frontend-dev frontend-locdev frontend-locstg front-api-stg front-api-dev \
    front-api-locdev front-api-locstg wallet-api-locstg wallet-link-locstg tls-edge || true
  exit 1
fi
for service in front-api-stg front-api-dev front-api-locdev front-api-locstg; do
  if ! wait_for_healthy "$service" 260; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done
for service in frontend-stg frontend-dev frontend-locdev frontend-locstg tls-edge; do
  if ! wait_for_healthy "$service" 120; then
    log_error "${service} failed to become healthy. Recent logs:"
    service_logs --tail=200 "$service" || true
    exit 1
  fi
done

# frontend-pages: start_period 10s + retries 30 * (interval 5s + timeout 5s) = 310s, rounded up; healthy once each of
# its four builds answers its start page.
log_info "Starting frontend-pages..."
if ! compose up -d --no-deps frontend-pages; then
  log_error "frontend-pages did not start. Recent logs:"
  service_logs --tail=200 frontend-pages || true
  exit 1
fi
if ! wait_for_healthy frontend-pages 330; then
  log_error "frontend-pages failed to become healthy. Recent logs:"
  service_logs --tail=200 frontend-pages || true
  exit 1
fi

# frontend healthcheck budget (compose.yml): start_period 5s + retries 10 * (interval 5s +
# timeout 3s) = 85s, rounded up.
if ! wait_for_healthy frontend 120; then
  log_error "Frontend failed to become healthy. Recent frontend logs:"
  service_logs --tail=200 frontend || true
  exit 1
fi

# proxy healthcheck budget (compose.yml): start_period 5s + retries 10 * (interval 5s + timeout
# 3s) = 85s, rounded up; it also has to wait on the frontend it proxies to.
if ! wait_for_healthy proxy 120; then
  log_error "Proxy failed to become healthy. Recent proxy logs:"
  service_logs --tail=200 proxy || true
  exit 1
fi

api_port="${E2E_PORT_API:-3000}"
frontend_port="${E2E_PORT_FRONTEND:-3001}"

log_info "E2E stack is up and healthy."
log_info "  API:      http://localhost:${api_port} (front-api: /v1/wallet/* to wallet-api, the rest to the API)"
log_info "  Frontend: http://localhost:${frontend_port}"
