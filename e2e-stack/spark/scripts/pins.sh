#!/usr/bin/env bash
# The pinned public sources of the local Spark network of the harness (../README.md). Sourced by build-images.sh.
# Every image of the network is built from these commits; nothing is pulled from a registry but the base images the
# Dockerfiles name.

SPARK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# breez/spark-sdk at the last commit before its public-operator Dockerfiles were dropped: the SSP (sspd) and its CLI,
# the set-up scripts of regtest/local and the fixed regtest keys of that local environment (play money only).
SPARK_SDK_URL="${SPARK_SDK_URL:-https://github.com/breez/spark-sdk.git}"
SPARK_SDK_COMMIT="${SPARK_SDK_COMMIT:-7b61242274e068861d66dc6de7527671e2926cf0}"
# The operators and their FROST signer: breez/spark at the commit breez/spark-sdk pins at SPARK_SDK_COMMIT.
SPARK_URL="${SPARK_URL:-https://github.com/breez/spark.git}"
SPARK_COMMIT="${SPARK_COMMIT:-b54845c68118197124c53eff5d0fa2db4338e3b5}"
# The Lightning nodes (the SSP's and Alice's): upstream ldk-server with the public breez/ldk-node.
LDK_SERVER_URL="${LDK_SERVER_URL:-https://github.com/lightningdevkit/ldk-server.git}"
LDK_SERVER_COMMIT="${LDK_SERVER_COMMIT:-8163f4fe139368613959bf4f10b19ee6a5b9b4ab}"
LDK_NODE_URL="${LDK_NODE_URL:-https://github.com/breez/ldk-node}"
LDK_NODE_COMMIT="${LDK_NODE_COMMIT:-17f01bb5d244ec330e8b2c947ec8339a99e027a3}"
