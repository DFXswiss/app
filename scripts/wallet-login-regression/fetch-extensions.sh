#!/usr/bin/env bash
# agent-resources: cpus=1
#
# Fetches the pinned release builds of Rabby and MetaMask for the opt-in extension check of the wallet login regression
# suite (docs/wallet-login-regression.md), verifies each archive against its pinned SHA-256 and unpacks it into a fresh
# directory. Prints the two variables run.sh needs. Nothing is installed into a browser profile.
#
#   scripts/wallet-login-regression/fetch-extensions.sh [target directory]
#
# The default target is ${XDG_CACHE_HOME:-~/.cache}/dfx-wallet-login-extensions. A mismatch of a checksum stops with
# exit 4 and leaves nothing unpacked.
set -euo pipefail

TARGET="${1:-${XDG_CACHE_HOME:-$HOME/.cache}/dfx-wallet-login-extensions}"

# name|version|url|sha256 (taken from the GitHub release on 2026-12-18; a new pin changes all four together)
PINS=(
  "rabby|0.94.20|https://github.com/RabbyHub/Rabby/releases/download/v0.94.20/Rabby_v0.94.20.zip|76bd5ac617129301ada739ce835215cceed2ef8c8972e3f3b29a7842cc4b5ee0"
  "metamask|13.61.0|https://github.com/MetaMask/metamask-extension/releases/download/v13.61.0/metamask-chrome-13.61.0.zip|6d939653b2371a026776d13b7379be56ce989f9f9b958212f3bbc40822bd6ea1"
)

for tool in curl unzip sha256sum; do
  command -v "$tool" > /dev/null || {
    echo "fetch-extensions: missing prerequisite: $tool" >&2
    exit 3
  }
done

mkdir -p "$TARGET"
for pin in "${PINS[@]}"; do
  IFS='|' read -r name version url sha <<< "$pin"
  archive="$TARGET/$name-$version.zip"
  dir="$TARGET/$name-$version"
  if [ ! -f "$archive" ] || ! echo "$sha  $archive" | sha256sum --check --status; then
    curl --fail --location --silent --show-error --output "$archive.part" "$url"
    mv "$archive.part" "$archive"
  fi
  if ! echo "$sha  $archive" | sha256sum --check --status; then
    echo "fetch-extensions: $name $version does not match its pinned SHA-256; nothing unpacked" >&2
    rm -f "$archive"
    exit 4
  fi
  rm -rf "$dir"
  mkdir "$dir"
  unzip -q "$archive" -d "$dir"
  [ -f "$dir/manifest.json" ] || {
    echo "fetch-extensions: $name $version holds no manifest.json" >&2
    exit 4
  }
done

# Shell-quoted (%q), so `eval "$(fetch-extensions.sh)"` sets exactly these two variables whatever the target path
# holds (spaces, quotes, $, ;, newlines); the only output on stdout.
printf 'export WALLET_LOGIN_RABBY_EXTENSION=%q\n' "$TARGET/rabby-0.94.20"
printf 'export WALLET_LOGIN_METAMASK_EXTENSION=%q\n' "$TARGET/metamask-13.61.0"
