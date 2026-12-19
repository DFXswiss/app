# Alice's control service: the tests container has no Docker, so it asks Alice's Lightning node for invoices and
# payments over HTTP here. The node's own CLI does the work (server.mjs).
ARG LDK_IMAGE=dfx-e2e-spark-ldk:e2e
FROM ${LDK_IMAGE} AS ldk

FROM node:24-bookworm-slim
COPY --from=ldk /usr/local/bin/ldk-server-cli /usr/local/bin/ldk-server-cli
COPY server.mjs /server.mjs
EXPOSE 8080
CMD ["node", "/server.mjs"]
