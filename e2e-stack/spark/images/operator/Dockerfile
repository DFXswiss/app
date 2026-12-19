# A Spark operator with its FROST signer: breez/spark at the commit breez/spark-sdk pins, with
# patches/spark-so-query-nodes-unknown-status.patch (Breez SDK 0.28.3 names a node status this operator lacks).
# Entry point, configuration and readiness probe are those of breez/spark-sdk at the pinned commit
# (crates/spark-itest/docker, regtest/local/scripts); the stages follow its spark-so.dockerfile.
FROM debian:bookworm-20250721-slim AS source

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates git

ARG SPARK_URL=https://github.com/breez/spark.git
ARG SPARK_COMMIT=b54845c68118197124c53eff5d0fa2db4338e3b5
ARG SPARK_SDK_URL=https://github.com/breez/spark-sdk.git
ARG SPARK_SDK_COMMIT=7b61242274e068861d66dc6de7527671e2926cf0

WORKDIR /source
RUN git init -q && git remote add origin "$SPARK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_COMMIT" && git checkout -q FETCH_HEAD
COPY patches/spark-so-query-nodes-unknown-status.patch /tmp/
RUN git apply /tmp/spark-so-query-nodes-unknown-status.patch

WORKDIR /spark-sdk
RUN git init -q && git remote add origin "$SPARK_SDK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_SDK_COMMIT" && git checkout -q FETCH_HEAD


FROM golang:1.27.0-bookworm AS operator-builder

RUN apt-get update -qq && \
    apt-get install -y --no-install-recommends libzmq3-dev

WORKDIR /app/spark
COPY --from=source /source/spark/go.mod /source/spark/go.sum ./
RUN go mod download

WORKDIR /app
COPY --from=source /source/ ./

WORKDIR /app/spark
RUN go build ./bin/operator


FROM rust:1.89.0-bookworm AS signer-builder

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends protobuf-compiler libprotobuf-dev

WORKDIR /app
COPY --from=source /source/signer/ ./
COPY --from=source /source/protos/ /protos/
WORKDIR /app/spark-frost-signer
RUN cargo install --path .


FROM debian:bookworm-20250721-slim AS final

ARG USER=so

RUN adduser --disabled-password --home "/data" --gecos "" "$USER"

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends postgresql-client libzmq3-dev sed openssl && \
    rm -rf /var/lib/apt/lists/*

COPY --from=source /spark-sdk/crates/spark-itest/docker/entrypoint.sh /entrypoint.sh
COPY --from=source /spark-sdk/regtest/local/scripts/operator-ready.sh /scripts/operator-ready.sh
RUN chmod +x /entrypoint.sh /scripts/operator-ready.sh

RUN mkdir -p /data/ && chown -R $USER:$USER /data/
RUN mkdir -p /config/ && chown -R $USER:$USER /config/

USER $USER

EXPOSE 8535

COPY --from=source /spark-sdk/crates/spark-itest/docker/so.config.yaml /config/
COPY --from=operator-builder /app/spark/operator /bin/
COPY --from=signer-builder /usr/local/cargo/bin/spark-frost-signer /bin/

ENTRYPOINT ["/entrypoint.sh"]
