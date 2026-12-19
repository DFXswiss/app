# A station of the Full-Stack test for Lightning with its supervisor (station.mjs): the image of the station itself
# (BASE_IMAGE: wallet-api for the sync service, the SSP, the Lightning node) plus the supervisor and, where the base
# has no Node, Node's binary. The service sets the entrypoint to /station/run.sh followed by the station's own
# command (compose.spark.yml). Nothing of the station's image is changed.
ARG BASE_IMAGE
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS node

FROM ${BASE_IMAGE}
# The user the station runs as in its own image (wallet-api: node; the others: root).
ARG STATION_USER=root
USER root
COPY --from=node /usr/local/bin/node /station/node
COPY --chmod=0755 run.sh /station/run.sh
COPY station.mjs /station/station.mjs
USER ${STATION_USER}
