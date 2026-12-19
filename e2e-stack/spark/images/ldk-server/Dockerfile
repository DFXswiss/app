# The Lightning node of the local Spark network (the SSP's node and Alice), from public sources only.
# breez/spark-sdk pins the fork breez/ldk-server, which is not public. This builds upstream
# lightningdevkit/ldk-server with the public breez/ldk-node and the protocol files the SSP (sspd) vendors;
# glue.py carries the four protocol fields through that upstream lacks.
FROM debian:bookworm-slim AS source

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates git python3 && \
    rm -rf /var/lib/apt/lists/*

ARG LDK_SERVER_URL=https://github.com/lightningdevkit/ldk-server.git
ARG LDK_SERVER_COMMIT=8163f4fe139368613959bf4f10b19ee6a5b9b4ab
ARG SPARK_SDK_URL=https://github.com/breez/spark-sdk.git
ARG SPARK_SDK_COMMIT=7b61242274e068861d66dc6de7527671e2926cf0
ARG LDK_NODE_URL=https://github.com/breez/ldk-node
ARG LDK_NODE_COMMIT=17f01bb5d244ec330e8b2c947ec8339a99e027a3

WORKDIR /source/ldk-server
RUN git init -q && git remote add origin "$LDK_SERVER_URL" && \
    git fetch -q --depth 1 origin "$LDK_SERVER_COMMIT" && git checkout -q FETCH_HEAD
WORKDIR /source/spark-sdk
RUN git init -q && git remote add origin "$SPARK_SDK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_SDK_COMMIT" && git checkout -q FETCH_HEAD

WORKDIR /source/ldk-server
RUN for f in api events types; do \
      cp "/source/spark-sdk/crates/spark-service-provider/sspd/proto/ldk_server/$f.proto" "ldk-server-grpc/src/proto/$f.proto"; \
    done && \
    sed -i -E "s#^ldk-node = \{ git = \"https://github.com/lightningdevkit/ldk-node\", rev = \"[0-9a-f]+\" \}#ldk-node = { git = \"${LDK_NODE_URL}\", rev = \"${LDK_NODE_COMMIT}\" }#" ldk-server/Cargo.toml && \
    grep -q "${LDK_NODE_COMMIT}" ldk-server/Cargo.toml
COPY images/ldk-server/glue.py /tmp/glue.py
RUN python3 /tmp/glue.py /source/ldk-server


FROM rust:1.89.0-bookworm AS builder

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends protobuf-compiler libprotobuf-dev clang && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=source /source/ldk-server/ .
# First the Rust types of the protocol files (upstream commits the generated code and regenerates it only with this
# cfg), then the node and its CLI. Not --locked: the lock file of upstream names its own ldk-node.
RUN RUSTFLAGS="--cfg genproto" cargo build -p ldk-server-grpc && \
    cargo build --release -p ldk-server -p ldk-server-cli


FROM debian:bookworm-slim

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/ldk-server /usr/local/bin/ldk-server
COPY --from=builder /app/target/release/ldk-server-cli /usr/local/bin/ldk-server-cli

ENV LDK_SERVER_NODE_GRPC_SERVICE_ADDRESS=0.0.0.0:3536

EXPOSE 9735 3536

ENTRYPOINT ["ldk-server"]
