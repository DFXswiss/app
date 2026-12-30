# One BitBox02 firmware simulator of the maker (compose.yml, bitbox02-*): the device's firmware with a TCP socket in the
# place of USB. The maker publishes it for linux/amd64 only, so the service names that platform and another machine runs
# it under emulation (scripts/lib.sh, ensure_amd64_containers). Which simulator an image holds is pinned in compose.yml
# by address and SHA-256; a download with another checksum fails the build.
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
RUN apt-get update && apt-get install -y --no-install-recommends socat && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 entrypoint.sh /entrypoint.sh
# Below the shared layers, so the images of two firmware versions differ in this one file only.
ARG SIMULATOR_URL
ARG SIMULATOR_SHA256
ADD --chmod=755 --checksum=sha256:${SIMULATOR_SHA256} ${SIMULATOR_URL} /simulator
EXPOSE 15424
ENTRYPOINT ["/entrypoint.sh"]
