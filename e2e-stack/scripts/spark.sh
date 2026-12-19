#!/usr/bin/env bash
# The steps of scripts/up.sh for a run with the local Spark network (E2E_SPARK=1, compose.spark.yml, spark/README.md).
# Sourced by up.sh only behind `spark_enabled`; the default run never reads this file.

SPARK_STACK_DIR="$STACK_DIR/spark"

# Waits until a one-shot service ended with exit code 0. Returns 1 when it failed or the time is up.
wait_for_completed() {
  local service="$1" timeout_seconds="${2:-120}" elapsed=0 cid state code
  log_info "Waiting for service '${service}' to complete (timeout ${timeout_seconds}s)..."
  while (( elapsed <= timeout_seconds )); do
    cid="$(compose ps -aq "$service" 2> /dev/null || true)"
    if [[ -n "$cid" ]]; then
      state="$(docker inspect --format '{{.State.Status}}' "$cid" 2> /dev/null || true)"
      if [[ "$state" == "exited" ]]; then
        code="$(docker inspect --format '{{.State.ExitCode}}' "$cid" 2> /dev/null || true)"
        if [[ "$code" == "0" ]]; then
          log_info "Service '${service}' completed."
          return 0
        fi
        log_error "Service '${service}' ended with exit code ${code}. Recent logs:"
        service_logs --tail=50 "$service" || true
        return 1
      fi
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done
  log_error "Timed out after ${timeout_seconds}s waiting for '${service}' to complete."
  return 1
}

# The images of the Spark network from pinned public commits (spark/scripts/build-images.sh), unless they are given:
# the full-stack-e2e workflow builds them once per run and passes E2E_SPARK_SKIP_IMAGE_BUILD=1.
spark_build_images() {
  if [[ "${E2E_SPARK_SKIP_IMAGE_BUILD:-}" == "1" ]]; then
    log_info "E2E_SPARK_SKIP_IMAGE_BUILD=1 - using the Spark images that exist."
    return 0
  fi
  log_info "Building the images of the local Spark network (spark/scripts/build-images.sh)..."
  bash "$SPARK_STACK_DIR/scripts/build-images.sh"
}

# The small images of compose.spark.yml: the operators' database, the proxy, Alice's control service and the stations
# (the SSP and the two Lightning nodes below a supervisor). Rebuilt on every run: their bases may have changed.
spark_build_small_images() {
  log_info "Building the small images of the Spark network (database, proxy, Alice, stations)..."
  compose build spark-postgres spark-proxy spark-alice spark-sspd spark-ldk-ssp spark-ldk-alice
}

# The fixed regtest keys of breez/spark-sdk's local environment, out of the tools image into the generated environment
# file as E2E_SPARK_<name>. They are public play-money keys; this repository holds none of them.
spark_write_env() { # generated env file
  local tools="${E2E_SPARK_TOOLS_IMAGE:-dfx-e2e-spark-tools:e2e}" keys
  if ! keys="$(docker run --rm --entrypoint cat "$tools" /spark.env)"; then
    log_error "Could not read the network keys from the image ${tools}. Build it with spark/scripts/build-images.sh."
    exit 1
  fi
  printf 'E2E_SPARK=1\n' >> "$1"
  printf '%s\n' "$keys" | grep -E '^[A-Z_]+=' | grep -v '^DATA_SYNC_VERSION=' | sed 's/^/E2E_SPARK_/' >> "$1"
  # bitcoind takes the network's RPC login as an -rpcauth line (user:salt$hmac-sha256), next to the harness's own.
  local user password salt hash
  user="$(printf '%s\n' "$keys" | sed -n 's/^BITCOIND_RPC_USER=//p')"
  password="$(printf '%s\n' "$keys" | sed -n 's/^BITCOIND_RPC_PASSWORD=//p')"
  salt="$(openssl rand -hex 16)"
  hash="$(printf '%s' "$password" | openssl dgst -sha256 -hmac "$salt" -hex | sed 's/^.*= *//')"
  # Single quotes: Compose reads the value as it is, with its `$`.
  printf "E2E_SPARK_BITCOIND_RPCAUTH='%s:%s\$%s'\n" "$user" "$salt" "$hash" >> "$1"
}

# The wallet `default` of the set-up scripts, with the first 100 coinbases of the chain, so the miner, the funder and
# Alice's channel find mature coins at once. Runs before the funding wallet of the tests gets its 101 blocks (up.sh).
spark_prepare_chain() {
  if ! bitcoin_cli listwallets | grep -q '"default"'; then
    bitcoin_cli -named createwallet wallet_name=default load_on_startup=true > /dev/null
  fi
  if [[ "$(bitcoin_cli getblockcount)" -eq 0 ]]; then
    bitcoin_cli generatetoaddress 100 "$(bitcoin_cli -rpcwallet=default getnewaddress mining bech32)" > /dev/null
  fi
}

# What the network needs before the operators can make their keyshares, and the operators: that takes minutes and
# runs while the rest of the stack starts. Ends with the network's operators in the generated environment file, which
# wallet-api reads when it starts after this.
spark_start_network() {
  log_info "Starting the local Spark network (databases, configuration, operators, Lightning nodes)..."
  compose up -d --no-deps spark-postgres wallet-spark-db
  for service in spark-postgres wallet-spark-db; do
    if ! wait_for_healthy "$service" 240; then
      log_error "${service} failed to become healthy. Recent logs:"
      service_logs --tail=100 "$service" || true
      exit 1
    fi
  done
  compose up -d --no-deps spark-init spark-migrations-0 spark-migrations-1 spark-migrations-2
  for service in spark-init spark-migrations-0 spark-migrations-1 spark-migrations-2; do
    wait_for_completed "$service" 300 || exit 1
  done
  spark_write_local_operators "$STACK_DIR/.env.generated"
  compose up -d --no-deps spark-miner spark-so-0 spark-so-1 spark-so-2 spark-proxy spark-ldk-ssp spark-ldk-alice
}

# The signing operators of the network as wallet-api names them to the device (SPARK_LOCAL_OPERATORS, GET
# /v1/wallet/config -> sparkLocalOperators): threshold, id, identifier and identity public key of each, read from the
# configuration spark-init wrote for the SDK of wallet-sync. The device signs a claim, a transfer or a receive only for
# exactly these operators.
spark_write_local_operators() { # generated env file
  local container config operators
  container="$(compose ps -aq spark-init | head -n 1)"
  if ! config="$(docker cp "$container:/out/spark-config.json" - | tar -xO)"; then
    log_error "Could not read spark-config.json from spark-init."
    exit 1
  fi
  operators="$(printf '%s' "$config" | node -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk));
    process.stdin.on("end", () => {
      const config = JSON.parse(text);
      const operators = config.signing_operators.map((operator) => ({
        id: operator.id,
        identifier: operator.identifier,
        identityPublicKey: operator.identity_public_key,
      }));
      process.stdout.write(JSON.stringify({ threshold: config.threshold, operators }));
    });
  ')"
  sed -i '/^E2E_SPARK_LOCAL_OPERATORS=/d' "$1"
  # Single quotes: Compose reads the JSON as it is.
  printf "E2E_SPARK_LOCAL_OPERATORS='%s'\n" "$operators" >> "$1"
}

# Stops the run when wallet-api does not offer what the cases need: the spark family on, the regtest network, and the
# operators and the SSP of this network in its GET /v1/wallet/config. A wallet-api without them would show no Lightning
# at all, and every case would fail for that one reason; this says it once, before any case runs.
spark_check_wallet_api() {
  local config
  if ! config="$(compose exec -T wallet-api node -e "require('http').get('http://127.0.0.1:3000/v1/wallet/config', (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => console.log(b)); })")"; then
    log_error "Could not read GET /v1/wallet/config of wallet-api."
    exit 1
  fi
  local missing
  missing="$(printf '%s' "$config" | node -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk));
    process.stdin.on("end", () => {
      const config = JSON.parse(text);
      const missing = [];
      if (config.families?.spark !== true) missing.push("families.spark is not true");
      if (config.sparkNetwork !== "regtest") missing.push(`sparkNetwork is ${JSON.stringify(config.sparkNetwork)}, not "regtest"`);
      if (!config.sparkLocalSsp?.identityPublicKey) missing.push("sparkLocalSsp is missing");
      if (!Array.isArray(config.sparkLocalOperators?.operators)) missing.push("sparkLocalOperators is missing");
      if (config.features?.destinationCheck !== true) missing.push("features.destinationCheck is not true");
      process.stdout.write(missing.join("; "));
    });
  ')"
  if [[ -n "$missing" ]]; then
    log_error "wallet-api does not offer the local Spark network the Lightning cases need: ${missing}."
    log_error "See e2e-stack/spark/README.md, \"What wallet-api has to offer\"."
    exit 1
  fi
  log_info "wallet-api offers Spark on the local regtest network with its operators and SSP."
}

# Waits until a wallet can be served: the operators hold their keyshares, the SSP's pool is stocked, and Alice's
# channel with the SSP's node carries payments.
spark_wait_ready() {
  local started=$SECONDS
  log_info "Waiting for the operators of the Spark network (they make their keyshares first)..."
  for service in spark-so-0 spark-so-1 spark-so-2; do
    # start_period of the operators' healthcheck (compose.spark.yml): 2400s.
    if ! wait_for_healthy "$service" 2460; then
      log_error "${service} failed to become healthy. Recent logs:"
      service_logs --tail=100 "$service" || true
      exit 1
    fi
  done
  log_info "Starting the SSP, the funder, Alice's channel and her control service..."
  if ! compose up -d --no-deps spark-sspd spark-lightning spark-funder spark-alice; then
    log_error "The SSP of the Spark network did not start. Recent logs:"
    service_logs --tail=100 spark-sspd spark-lightning spark-funder spark-alice || true
    exit 1
  fi
  # start_period of the funder's and of Alice's healthcheck (compose.spark.yml): 30 minutes.
  for service in spark-funder spark-alice; do
    if ! wait_for_healthy "$service" 1860; then
      log_error "${service} failed to become healthy. Recent logs:"
      service_logs --tail=100 "$service" spark-sspd spark-lightning || true
      exit 1
    fi
  done
  log_info "The local Spark network serves wallets (waited $((SECONDS - started))s after the rest of the stack)."
}
