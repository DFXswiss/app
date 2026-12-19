# The scripts that set the local Spark network up and keep it running (init, miner, lightning, funder), those of
# breez/spark-sdk regtest/local/scripts at the pinned commit, with the CLIs of the SSP and of the Lightning node.
# The harness uses no bind mounts, so the scripts are part of the image.
ARG SSPD_IMAGE=dfx-e2e-spark-sspd:e2e
ARG LDK_IMAGE=dfx-e2e-spark-ldk:e2e

FROM ${SSPD_IMAGE} AS sspd
FROM ${LDK_IMAGE} AS ldk

FROM debian:bookworm-slim AS source

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates git

ARG SPARK_SDK_URL=https://github.com/breez/spark-sdk.git
ARG SPARK_SDK_COMMIT=7b61242274e068861d66dc6de7527671e2926cf0

WORKDIR /source
RUN git init -q && git remote add origin "$SPARK_SDK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_SDK_COMMIT" && git checkout -q FETCH_HEAD


FROM debian:bookworm-slim

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates curl jq openssl postgresql-client xxd && \
    rm -rf /var/lib/apt/lists/*

COPY --from=sspd /usr/local/bin/ssp-cli /usr/local/bin/ssp-cli
COPY --from=ldk /usr/local/bin/ldk-server-cli /usr/local/bin/ldk-server-cli
COPY --from=source /source/regtest/local/scripts/ /scripts/
# The fixed regtest keys of that environment (never to be used where coins have value). scripts/spark.sh of the
# harness reads them from here into .env.generated, so this repository holds none of them.
COPY --from=source /source/regtest/local/.env /spark.env
