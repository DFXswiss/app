#!/usr/bin/env bash
# The images of the local Spark network of the harness (../README.md), built locally from pinned public commits
# (pins.sh; the Dockerfiles carry the same commits as their defaults, which the full-stack-e2e workflow builds with).
# Three of them carry a patch, each named with its reason in ../README.md:
#   dfx-e2e-spark-ldk         upstream ldk-server + public breez/ldk-node + images/ldk-server/glue.py
#   dfx-e2e-spark-sspd        breez/spark-sdk + patches/sspd-silent-payment-proof.patch
#   dfx-e2e-spark-so          breez/spark + patches/spark-so-query-nodes-unknown-status.patch
# and two are unpatched: dfx-e2e-spark-migrations (operator schema) and dfx-e2e-spark-tools (set-up scripts).
# The first build compiles Rust and Go for a long time (about 5 to 9 minutes per image on 8 cores); Docker's layer
# cache keeps it afterwards. The small images of compose.spark.yml (proxy, database, Alice's control service and the
# stations) are built by scripts/spark.sh.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/pins.sh"

tag="${E2E_SPARK_IMAGE_TAG:-e2e}"
build() { # name dockerfile-directory [build args...]
  local name=$1 dir=$2 started=$SECONDS
  shift 2
  echo "[spark] building dfx-e2e-spark-${name}:${tag} ..."
  local log
  log="$(mktemp "${TMPDIR:-/tmp}/dfx-e2e-spark-${name}.XXXXXX")"
  if ! docker build --progress=plain -t "dfx-e2e-spark-${name}:${tag}" -f "$SPARK_DIR/images/${dir}/Dockerfile" \
    "$@" "$SPARK_DIR" > "$log" 2>&1; then
    echo "[spark] dfx-e2e-spark-${name}:${tag} failed after $((SECONDS - started))s; the end of its build log:" >&2
    tail -n 60 "$log" >&2
    rm -f "$log"
    return 1
  fi
  rm -f "$log"
  echo "[spark] dfx-e2e-spark-${name}:${tag} built in $((SECONDS - started))s"
}

sdk=(--build-arg "SPARK_SDK_URL=$SPARK_SDK_URL" --build-arg "SPARK_SDK_COMMIT=$SPARK_SDK_COMMIT")
so=(--build-arg "SPARK_URL=$SPARK_URL" --build-arg "SPARK_COMMIT=$SPARK_COMMIT")

build ldk ldk-server "${sdk[@]}" \
  --build-arg "LDK_SERVER_URL=$LDK_SERVER_URL" --build-arg "LDK_SERVER_COMMIT=$LDK_SERVER_COMMIT" \
  --build-arg "LDK_NODE_URL=$LDK_NODE_URL" --build-arg "LDK_NODE_COMMIT=$LDK_NODE_COMMIT" &
ldk_pid=$!
build sspd sspd "${sdk[@]}" &
sspd_pid=$!
build so operator "${sdk[@]}" "${so[@]}" &
so_pid=$!
build migrations migrations "${so[@]}" &
migrations_pid=$!
failed=0
for pid in "$ldk_pid" "$sspd_pid" "$so_pid" "$migrations_pid"; do
  wait "$pid" || failed=1
done
if [[ "$failed" -ne 0 ]]; then
  echo "[spark] an image build failed" >&2
  exit 1
fi
build tools tools "${sdk[@]}" \
  --build-arg "SSPD_IMAGE=dfx-e2e-spark-sspd:${tag}" --build-arg "LDK_IMAGE=dfx-e2e-spark-ldk:${tag}"
docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep '^dfx-e2e-spark-' | sort
