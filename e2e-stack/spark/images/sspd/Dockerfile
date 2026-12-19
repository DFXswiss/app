# The Spark service provider (sspd) and its CLI of breez/spark-sdk at the pinned commit, with
# patches/sspd-silent-payment-proof.patch (Breez's own later commit ce29ca045: Breez SDK 0.28.3 queries that field).
FROM debian:bookworm-slim AS source

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates git && \
    rm -rf /var/lib/apt/lists/*

ARG SPARK_SDK_URL=https://github.com/breez/spark-sdk.git
ARG SPARK_SDK_COMMIT=7b61242274e068861d66dc6de7527671e2926cf0

WORKDIR /source
RUN git init -q && git remote add origin "$SPARK_SDK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_SDK_COMMIT" && git checkout -q FETCH_HEAD
COPY patches/sspd-silent-payment-proof.patch /tmp/
RUN git apply /tmp/sspd-silent-payment-proof.patch && rm -rf .git


FROM rust:1.88 AS builder

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends protobuf-compiler libprotobuf-dev && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=source /source/ .
RUN cargo build --release --locked -p sspd -p ssp-cli


FROM debian:bookworm-slim

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/sspd /usr/local/bin/sspd
COPY --from=builder /app/target/release/ssp-cli /usr/local/bin/ssp-cli

EXPOSE 59049 59050

ENTRYPOINT ["sspd"]
