#!/usr/bin/env bash
# The small stack that measures the load time of one page (scripts/response-times/measure.js): the backends such a page
# asks - Postgres, the DFX API, wallet-api and front-api -, stand-ins for the external services (page-stack-indexer.js,
# page-stack-bank.js), the app and a browser, started without Docker, so it fits a test VM of one core and 2 GiB. The
# large stack (up.sh) is for the tests.
#
#   page-stack.sh prepare <directory>              build the app and the three backends into an empty directory
#   page-stack.sh run <directory> <arguments>...   one stack of its own, `playwright test <arguments>`, then nothing left
#
# Every run has its own network without a way out, its own processes, shared memory, database and files, so it needs no
# other run, leaves nothing behind (also when it is stopped) and does not meet a second one on the same machine. Only
# the browser `prepare` installs stays, in Playwright's cache. It needs Linux, root, Node.js 24, PostgreSQL 16 and the
# checkouts up.sh takes (E2E_API_REPO, E2E_WALLET_API_REPO, E2E_FRONT_API_REPO).
set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$STACK_DIR/.." && pwd)"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"

fail() {
  echo "page-stack: $*" >&2
  exit 1
}

# A checkout without what a build makes anew, without the images of the app's visual tests and without the settings of
# a developer (.dockerignore leaves those out as well).
copy() {
  mkdir "$2"
  tar -C "$1" --exclude=./.git --exclude=./e2e --exclude=node_modules --exclude=./build --exclude=./dist \
    --exclude='./.env' --exclude='./.env.*' -cf - . | tar -C "$2" -xf -
}

# With a cache of its own: from a filled one npm unpacks everything at once and takes more memory than a test VM has.
install_packages() {
  npm ci --ignore-scripts --no-audit --no-fund --loglevel=error --cache "$PWD/.npm-cache" &&
    rm -rf .npm-cache
}

prepare() {
  local dir=$1 api_repo wallet_api_repo front_api_repo
  # Relative to this repository, as in up.sh.
  api_repo="$(cd "$REPO_DIR" && realpath -m "${E2E_API_REPO:-../api}")"
  wallet_api_repo="$(cd "$REPO_DIR" && realpath -m "${E2E_WALLET_API_REPO:-../wallet-api}")"
  front_api_repo="$(cd "$REPO_DIR" && realpath -m "${E2E_FRONT_API_REPO:-../front-api}")"
  [[ -d "$REPO_DIR/node_modules" ]] || fail "install the packages of this repository first: npm ci --ignore-scripts"
  [[ -f "$api_repo/package.json" ]] || fail "set E2E_API_REPO to a checkout of the DFX API (looked for $api_repo)"
  [[ -f "$wallet_api_repo/package.json" ]] || fail "set E2E_WALLET_API_REPO to a checkout of wallet-api (looked for $wallet_api_repo)"
  [[ -f "$front_api_repo/package.json" ]] || fail "set E2E_FRONT_API_REPO to a checkout of front-api (looked for $front_api_repo)"

  echo "page-stack: building the DFX API"
  copy "$api_repo" "$dir/api"
  # The types of the columns take about 1.2 GB; by default Node.js gives a test VM of 2 GiB hardly more.
  (cd "$dir/api" && install_packages && node --max-old-space-size=1400 "$STACK_DIR/scripts/page-stack-api-build.js" .)

  echo "page-stack: building wallet-api"
  copy "$wallet_api_repo" "$dir/wallet-api"
  (cd "$dir/wallet-api" && install_packages && npm run --silent build)

  echo "page-stack: building front-api"
  copy "$front_api_repo" "$dir/front-api"
  (cd "$dir/front-api" && install_packages && npm run --silent build)

  # The values of images/frontend/Dockerfile, with the installed packages of this checkout: a second copy of them does
  # not fit the disk of a test VM.
  echo "page-stack: building the app"
  copy "$REPO_DIR" "$dir/app"
  (
    cd "$dir/app"
    ln -s "$REPO_DIR/node_modules" node_modules
    export REACT_APP_API_URL=http://localhost:3000 REACT_APP_PUBLIC_URL=http://frontend.e2e.test
    export REACT_APP_BUILD_ID=e2e-stack REACT_APP_FEATURE_ENV=test CI=false
    node scripts/generate-version.js
    GENERATE_SOURCEMAP=false DISABLE_ESLINT_PLUGIN=true NODE_OPTIONS=--max-old-space-size=1100 \
      npx react-app-rewired build --config-overrides e2e-stack/scripts/page-stack-app-build.js
    cd e2e-stack
    install_packages
    npx playwright install chromium
  )
}

wait_for() {
  local what=$1 url=$2 pid=$3
  for _ in $(seq 300); do
    if node -e "fetch('$url').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; then return; fi
    kill -0 "$pid" 2> /dev/null || break
    sleep 1
  done
  tail -n 50 "$RUN_DIR/$what.log" | cut -c 1-300 >&2
  fail "$what did not start"
}

sql() {
  "$PG_BIN/psql" -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U sa -d dfx
}

start_api() {
  local webhook_key
  webhook_key="$(node -e "
    const { privateKey } = require('crypto').generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    process.stdout.write(privateKey.export({ type: 'pkcs8', format: 'pem' }).trim().replace(/\n/g, '<br>'));")"
  # env/api.env as Docker reads it: the value is everything behind the first `=`, without a shell in between.
  # A swap gets a quote here: its process is on beside those the file names.
  mapfile -t api_env < <(grep -E '^[A-Z_0-9]+=' "$STACK_DIR/env/api.env" | sed '/^DISABLED_PROCESSES=/s/$/,!Swap/')
  (
    cd "$DIR/api"
    # NODE_PATH: the API imports by `src/...`, which page-stack-api-build.js leaves as it is.
    # The two MALLOC_ settings and the heap: without them the API takes so much that a test VM may end it.
    exec env "${api_env[@]}" PORT=3100 UV_THREADPOOL_SIZE=64 PAYMENT_WEBHOOK_PRIVATE_KEY="$webhook_key" \
      FRICK_BASE_URL=http://127.0.0.1:3997 FRICK_VBAN_API_URL=http://127.0.0.1:3997 FRICK_API_KEY=page-stack \
      FRICK_CUSTOMER=page-stack FRICK_PRIVATE_KEY="$BANK_PRIVATE_KEY" FRICK_SERVER_PUBLIC_KEY="$BANK_PUBLIC_KEY" \
      REALUNIT_GRAPH_URL=http://127.0.0.1:3998 REALUNIT_PRIZE_WALLET_ADDRESS=0x9999999999999999999999999999999999999999 \
      LOC_TEST_WEBAUTHN_ROOT_PEM="$FIDO_TEST_ROOT" NODE_PATH="$DIR/api/dist" MALLOC_ARENA_MAX=2 MALLOC_TRIM_THRESHOLD_=131072 \
      node --max-old-space-size=480 --max-semi-space-size=8 dist/src/main > "$RUN_DIR/api.log" 2>&1
  ) &
  API_PID=$!
  wait_for api http://127.0.0.1:3100/version "$API_PID"
}

# wallet-api with the roles of images/wallet-db and a database of its own. As in DEV every feature of the wallet pages is
# on (WALLET_LOC_PROFILE). Its sync service, a chain and a price source are left out: specs/fixtures/page-visit-wallet.ts
# writes the rows they would bring.
start_wallet_api() {
  local dfx_link_key
  "$PG_BIN/psql" -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U sa -d dfx -c 'CREATE ROLE wallet LOGIN SUPERUSER' \
    -f "$STACK_DIR/images/wallet-db/10-roles.sql" -c 'CREATE DATABASE wallet OWNER wallet'
  dfx_link_key="$(node -p "require('crypto').generateKeyPairSync('x25519').publicKey.export({ format: 'jwk' }).x")"
  (
    cd "$DIR/wallet-api"
    export ENVIRONMENT=loc WALLET_LOC_PROFILE=dev PORT=3200 WALLET_DFX_CREDENTIAL_PUBLIC_KEY="$dfx_link_key"
    export WALLET_SESSION_SECRET=page-stack-session-secret-not-for-production-use
    export PASSKEY_RP_ID=dev-app.dfx.swiss PASSKEY_ORIGIN=https://dev-app.dfx.swiss
    export PASSKEY_LOCAL_ORIGIN=http://localhost:3001
    DATABASE_URL=postgres://wallet:wallet@127.0.0.1:5432/wallet \
      node node_modules/typeorm/cli.js migration:run -d dist/data-source.js
    DATABASE_URL=postgres://wallet_api_e2e:wallet_api_e2e@127.0.0.1:5432/wallet MALLOC_ARENA_MAX=2 \
      exec node --max-old-space-size=160 --max-semi-space-size=4 dist/main.js
  ) > "$RUN_DIR/wallet-api.log" 2>&1 &
  wait_for wallet-api http://127.0.0.1:3200/v1/wallet/config $!
}

# Runs as process 1 of its own network, mounts and processes: whatever is still up at its end ends with it.
run_sealed() {
  shift
  DIR=$1 RUN_DIR=$2
  shift 2
  ip link set lo up
  # An interface that leads nowhere: with `lo` alone the browser is offline, and the wallet then loads nothing.
  ip link add lan type dummy
  ip address add 192.0.2.1/24 dev lan
  ip link set lan up
  printf '127.0.0.1 localhost sql-dfx-api-loc frontend.e2e.test\n' > "$RUN_DIR/hosts"
  mount --bind "$RUN_DIR/hosts" /etc/hosts
  mount -t tmpfs tmpfs /dev/shm
  mkdir "$RUN_DIR/tmp"
  export TMPDIR="$RUN_DIR/tmp"

  echo "page-stack: starting the stack"
  install -d -o postgres "$RUN_DIR/pg"
  runuser -u postgres -- "$PG_BIN/initdb" -D "$RUN_DIR/pg" -U sa --auth=trust -E UTF8 --locale=C.UTF-8 > "$RUN_DIR/db.log"
  runuser -u postgres -- "$PG_BIN/pg_ctl" -D "$RUN_DIR/pg" -w -l "$RUN_DIR/pg/db.log" \
    -o "-c unix_socket_directories= -c listen_addresses=127.0.0.1" start > "$RUN_DIR/db.log"
  "$PG_BIN/createdb" -h 127.0.0.1 -U sa dfx

  node "$STACK_DIR/scripts/page-stack-indexer.js" 3998 > "$RUN_DIR/indexer.log" 2>&1 &
  wait_for indexer http://127.0.0.1:3998/ $!
  # One key of this run signs on both sides: the calls of the API and the answers of the bank.
  BANK_PRIVATE_KEY="$(node -p "
    require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' })")"
  BANK_PUBLIC_KEY="$(BANK_PRIVATE_KEY="$BANK_PRIVATE_KEY" node -p "
    require('crypto').createPublicKey(process.env.BANK_PRIVATE_KEY).export({ type: 'spki', format: 'pem' })")"
  BANK_PRIVATE_KEY="$BANK_PRIVATE_KEY" node "$STACK_DIR/scripts/page-stack-bank.js" 3997 > "$RUN_DIR/bank.log" 2>&1 &
  wait_for bank http://127.0.0.1:3997/ $!

  # A test chain of this run, as up.sh makes one: the API trusts its root, and the stand-in YubiKey of the specs signs the
  # attestation of a registration with the certificate below it.
  local fido_chain
  fido_chain="$(node "$STACK_DIR/scripts/fido-test-chain.mjs")"
  FIDO_TEST_ROOT="$(sed -n 's/^E2E_WEBAUTHN_TEST_ROOT_PEM=//p' <<< "$fido_chain")"
  mapfile -t fido_leaf < <(grep '^E2E_WEBAUTHN_TEST_LEAF_' <<< "$fido_chain")

  # The API makes the schema at its first start and reads the rows of up.sh into memory only at the next one.
  start_api
  sed -n "/<<'SQL'/,/^SQL\$/p" "$STACK_DIR/scripts/up.sh" | grep -v 'SQL' | sql
  kill "$API_PID"
  wait "$API_PID" || true
  start_api
  start_wallet_api

  (
    cd "$DIR/front-api"
    exec env PORT=3000 BIND=127.0.0.1 BACKEND_URL=http://127.0.0.1:3100 WALLET_API_URL=http://127.0.0.1:3200 \
      FEATURE_ENV=test FRONT_API_DB_ROUTES=/v1/country,/v1/language SQL_HOST=sql-dfx-api-loc SQL_PORT=5432 SQL_DB=dfx \
      SQL_USERNAME=front_api_e2e SQL_PASSWORD=front_api_e2e UPSTREAM_CHECK_INTERVAL_MS=1000 \
      node dist/main.js > "$RUN_DIR/front-api.log" 2>&1
  ) &
  wait_for front-api http://127.0.0.1:3000/v1/asset $!
  node "$STACK_DIR/scripts/page-stack-frontend.js" "$DIR/app/build" > "$RUN_DIR/frontend.log" 2>&1 &
  wait_for frontend http://frontend.e2e.test/ $!

  echo "page-stack: measuring"
  cd "$DIR/app/e2e-stack"
  local variables
  variables="$(grep -E '^(EVM_DEPOSIT_SEED|PII_ENCRYPTION_KEYS)=' "$STACK_DIR/env/api.env" | sed 's/^/E2E_/')"
  mapfile -t test_env <<< "$variables"
  # The two synthetic IBANs of a run, made as images/playwright/entrypoint.sh makes them.
  local ibans
  ibans="$(sed -n "/<<'NODE'/,/^NODE\$/p" "$STACK_DIR/images/playwright/entrypoint.sh" | sed '1d;$d' | node -)"
  # NODE_OPTIONS: the test runner gets a small heap, so the memory is there for the browser.
  env "${test_env[@]}" "${fido_leaf[@]}" TEST_IBAN="${ibans% *}" TEST_COUNTERPARTY_IBAN="${ibans#* }" E2E_API_URL=http://127.0.0.1:3100 E2E_FRONTEND_URL=http://frontend.e2e.test \
    E2E_WALLET_API_URL=http://127.0.0.1:3200 E2E_WALLET_PG_URL=postgres://wallet:wallet@127.0.0.1:5432/wallet \
    NODE_OPTIONS='--max-old-space-size=192 --max-semi-space-size=2' node node_modules/@playwright/test/cli.js test --reporter=list --output="$RUN_DIR/results" "$@"
}

case "${1:-} $#" in
  'prepare 2')
    [[ -d "$2" && -z "$(ls -A "$2")" ]] || fail "not an empty directory: $2"
    prepare "$(realpath "$2")"
    ;;
  'run '*)
    [[ $# -gt 2 && -d "$2/app/build" ]] || fail "run <directory made by prepare> <arguments of playwright test>"
    dir="$(realpath "$2")"
    shift 2
    run_dir="$(mktemp -d "${TMPDIR:-/tmp}/page-stack-XXXXXX")"
    chmod 755 "$run_dir"
    # In the background, so a signal is handled at once: the stack ends with `unshare`, then its files go.
    unshare --net --mount --ipc --pid --fork --kill-child --mount-proc \
      bash "${BASH_SOURCE[0]}" sealed "$dir" "$run_dir" "$@" &
    sealed=$!
    trap 'kill -KILL "$sealed" 2> /dev/null || true; rm -rf "$run_dir" || { sleep 1; rm -rf "$run_dir"; }' EXIT
    trap 'exit 1' INT TERM
    wait "$sealed"
    ;;
  'sealed '*) run_sealed "$@" ;;
  *) fail 'usage: page-stack.sh prepare <directory> | run <directory> <arguments of playwright test>' ;;
esac
