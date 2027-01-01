#!/usr/bin/env bash
# PRD deploy by hand: does what .github/workflows/prd.yml does, for when GitHub Actions cannot run.
# See "When the PRD workflow cannot run" in CONTRIBUTING.md. Tests: scripts/deploy-prd-by-hand.test.sh.
#
#   bash scripts/deploy-prd-by-hand.sh build [<ref>]       # default origin/main: lint, test, build, widget, check
#   bash "$OUT/tools/deploy-prd-by-hand.sh" check          # repeats the checks of the built output
#   bash "$OUT/tools/deploy-prd-by-hand.sh" pack           # the checked build as one archive for another machine
#   EXPECTED_FINGERPRINT=<sha256> bash <dir>/tools/deploy-prd-by-hand.sh publish   # deploy to dfx-app-prd
#   bash <dir>/tools/deploy-prd-by-hand.sh rollback <deployment-id>   # back to an earlier production deployment
#
# OUT is the output directory outside the checkout (default: the directory above tools/ when it holds a build,
# as in an unpacked archive, else $HOME/dfx-app-prd-out).
# build:   clones the repository into a fresh temporary directory (no local .env files, no ignored files),
#          checks out the ref (default origin/main) detached, runs npm with a fixed environment (env -i: PATH,
#          HOME, TMPDIR, LANG, proxies, NODE_OPTIONS, CI=true as on GitHub Actions; no REACT_APP_* and other
#          build variables of the shell): npm ci, lint, test, the PRD build and the PRD widget exactly as
#          prd.yml, the deploy marker; copies build/ and functions/ to $OUT with the script of the built commit
#          (which must be this one), source-commit, build-id and SHA256SUMS. Another ref than origin/main is for
#          checks only.
# check:   SHA256SUMS matches and lists every file of build/, functions/ and tools/, $OUT holds nothing else
#          and no symlink, version.json names the source commit, every API address of the bundle is
#          https://api.dfx.swiss, index.html is built for https://app.dfx.swiss, the build id is in the bundle,
#          the widget and the Pages files are there. Prints the fingerprint (SHA-256 of SHA256SUMS).
# pack:    check, then dfx-app-prd-<build id>.tar.gz next to $OUT with its .sha256 file.
# publish: check, refuses without EXPECTED_FINGERPRINT equal to the fingerprint, refuses a source commit that
#          is not the head of main, refuses a wrangler.toml/.json/.jsonc in $OUT or above, wrangler sign-in in the browser (or CLOUDFLARE_API_TOKEN with
#          CLOUDFLARE_ACCOUNT_ID), records the production deployments, wrangler pages deploy --branch=main from
#          $OUT (so functions/ goes along), then the smoke test of prd.yml (deploy marker, a missing asset answers a
#          bare 404) and version.json. Needs curl, shasum or sha256sum, and Node 20 or later for wrangler.
# rollback: Cloudflare Pages rollback of dfx-app-prd to the given earlier deployment (API, needs
#          CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID); without them it prints the way in the dashboard.
#
# DEPLOY_TEST_* exist for scripts/deploy-prd-by-hand.test.sh only. When one is set, all of them must be: the
# script then talks to no GitHub, no Cloudflare and no app.dfx.swiss.
set -euo pipefail

cmd=${1:-}
PROJECT=dfx-app-prd
test_mode=false
for v in $(compgen -e); do case "$v" in DEPLOY_TEST_*) test_mode=true ;; esac; done
if [ "$test_mode" = true ]; then
  for v in DEPLOY_TEST_REPO_URL DEPLOY_TEST_HOST DEPLOY_TEST_WRANGLER DEPLOY_TEST_GITHUB_API DEPLOY_TEST_CLOUDFLARE_API; do
    [ -n "${!v:-}" ] || { echo "FAIL: test mode needs $v as well (all DEPLOY_TEST_* or none)" >&2; exit 1; }
  done
  echo "NOTE: test mode (DEPLOY_TEST_*): no GitHub, Cloudflare or app.dfx.swiss" >&2
fi
REPO_URL=${DEPLOY_TEST_REPO_URL:-https://github.com/DFXswiss/app.git}
HOST=${DEPLOY_TEST_HOST:-https://app.dfx.swiss}
GITHUB_API=${DEPLOY_TEST_GITHUB_API:-https://api.github.com}
CLOUDFLARE_API=${DEPLOY_TEST_CLOUDFLARE_API:-https://api.cloudflare.com}
API_HOST=https://api.dfx.swiss
# one exact version, the same as in prd.yml
if [ -n "${DEPLOY_TEST_WRANGLER:-}" ]; then WRANGLER=("$DEPLOY_TEST_WRANGLER"); else WRANGLER=(npx --yes wrangler@4.173.1); fi
here=$(cd "$(dirname "$0")" && pwd -P)
if [ -z "${OUT:-}" ] && [ "$(basename "$here")" = tools ] && [ -f "$here/../SHA256SUMS" ]; then
  OUT=$(dirname "$here")
fi
OUT=${OUT:-$HOME/dfx-app-prd-out}
case "$(basename "$OUT")" in /|.|..) echo "OUT must name a directory: $OUT" >&2; exit 1 ;; esac
mkdir -p "$(dirname "$OUT")"
parent=$(cd "$(dirname "$OUT")" && pwd -P)
OUT="${parent%/}/$(basename "$OUT")"
export OUT
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
fail() { echo "FAIL: $*" >&2; exit 1; }

# what SHA256SUMS lists: every file of these directories
SUMMED_DIRS='build functions tools'
# what $OUT may hold besides them
OUT_ENTRIES='SHA256SUMS build build-id deployments-before.txt functions source-commit tools'

write_sums() {
  # shellcheck disable=SC2086
  (cd "$OUT" && find $SUMMED_DIRS -type f | LC_ALL=C sort | while read -r f; do sha256 "$f"; done > SHA256SUMS)
}

fingerprint() { sha256 < "$OUT/SHA256SUMS" | cut -d' ' -f1; }

# head of main on GitHub, without a checkout
main_head() {
  local sha=''
  command -v git >/dev/null && sha=$(git ls-remote "$REPO_URL" refs/heads/main 2>/dev/null | cut -f1 || true)
  if [ -z "$sha" ]; then
    sha=$(curl -s --max-time 10 -H 'Accept: application/vnd.github.sha' \
      "$GITHUB_API/repos/DFXswiss/app/commits/main" || true)
  fi
  case "$sha" in *[!0-9a-f]* | '') return 0 ;; esac
  [ "${#sha}" = 40 ] && printf '%s' "$sha"
  return 0
}

check() {
  [ -f "$OUT/SHA256SUMS" ] || fail "no build in $OUT"
  local sums commit build_id js entry hosts
  for entry in "$OUT"/* "$OUT"/.[!.]*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    case " $OUT_ENTRIES " in *" $(basename "$entry") "*) ;; *) fail "$OUT holds $(basename "$entry"), which is no part of a build" ;; esac
  done
  [ -z "$(find "$OUT" -type l)" ] || fail "$OUT holds a symlink: $(find "$OUT" -type l | head -1)"
  if ! sums=$(cd "$OUT" && sha256 -c SHA256SUMS 2>&1); then
    printf '%s\n' "$sums" | grep -v ': OK$' >&2 || true
    fail "SHA256SUMS does not match"
  fi
  # shellcheck disable=SC2086
  [ "$(cd "$OUT" && find $SUMMED_DIRS -type f | LC_ALL=C sort)" = "$(sed 's/^[0-9a-f]* [ *]//' "$OUT/SHA256SUMS")" ] \
    || fail "build/, functions/ or tools/ holds files that SHA256SUMS does not list"
  commit=$(cat "$OUT/source-commit")
  build_id=$(cat "$OUT/build-id")
  [ "$(cat "$OUT/build/deploy-id.txt")" = "$build_id" ] || fail "deploy-id.txt is not $build_id"
  grep -qE "\"commit\": *\"$commit\"" "$OUT/build/version.json" || fail "version.json does not name $commit"
  js=$(grep -o 'static/js/main\.[0-9a-f]*\.js' "$OUT/build/index.html" | head -1 || true)
  [ -n "$js" ] && [ -f "$OUT/build/$js" ] || fail "index.html names no main bundle that exists"
  grep -qF "$HOST/manifest.json" "$OUT/build/index.html" || fail "index.html is not built for $HOST"
  grep -rqF "\"$build_id\"" "$OUT/build/static/js" || fail "build id $build_id is not in the bundle"
  # the DFX API addresses, and the local API of .env.sample (libraries name other localhost ports)
  hosts=$(grep -rhoE 'https?://[a-z0-9.-]*api[a-z0-9.-]*\.dfx\.swiss|http://localhost:3000' \
    "$OUT/build/static/js" "$OUT/build/widget" | LC_ALL=C sort -u || true)
  [ "$hosts" = "$API_HOST" ] || fail "the bundle names these API addresses, not only $API_HOST: $(echo "$hosts" | tr '\n' ' ')"
  for entry in _headers _routes.json widget; do [ -e "$OUT/build/$entry" ] || fail "build/$entry is missing"; done
  [ -f "$OUT/functions/[[path]].js" ] || fail "functions/[[path]].js is missing"
  echo "OK: $OUT holds the PRD build of $commit (build id $build_id, $js)."
  echo "Fingerprint (SHA-256 of SHA256SUMS): $(fingerprint)"
}

smoke() {
  local build_id commit attempt body url raw status ctype cache
  build_id=$(cat "$OUT/build-id")
  commit=$(cat "$OUT/source-commit")
  for attempt in $(seq 1 24); do
    body=$(curl -s --max-time 10 "$HOST/deploy-id.txt?cb=$(date +%s)-$attempt" | tr -d '\r\n' || true)
    [ "$body" = "$build_id" ] && { echo "OK: deploy marker $build_id is live"; break; }
    [ "$attempt" = 24 ] && fail "deploy marker not live after 2 minutes (last: '$body')"
    sleep "${DEPLOY_TEST_SLEEP:-5}"
  done
  url="$HOST/static/js/does-not-exist.$build_id-$(date +%s).chunk.js"
  for attempt in $(seq 1 12); do
    raw=$(curl -s -D - -o /dev/null --max-time 10 -w 'HTTP_STATUS:%{http_code}\n' "$url" | tr -d '\r' || true)
    status=$(printf '%s\n' "$raw" | sed -n 's/^HTTP_STATUS://p')
    ctype=$(printf '%s\n' "$raw" | awk -F': *' 'tolower($1)=="content-type"{print tolower($2); exit}')
    cache=$(printf '%s\n' "$raw" | awk -F': *' 'tolower($1)=="cache-control"{print tolower($2); exit}')
    if [ "$status" = 404 ] && [ "$ctype" = "text/plain; charset=utf-8" ] && [ "$cache" = no-store ]; then
      echo "OK: a missing asset answers 404, text/plain, no-store"; break
    fi
    [ "$attempt" = 12 ] && fail "a missing asset answers $status / $ctype / $cache instead of a bare 404 -- consider rollback"
    sleep "${DEPLOY_TEST_SLEEP:-5}"
  done
  for attempt in $(seq 1 12); do
    curl -s --max-time 10 "$HOST/version.json?cb=$(date +%s)-$attempt" | grep -qF "\"$commit\"" && break
    [ "$attempt" = 12 ] && fail "$HOST/version.json does not name $commit -- consider rollback"
    sleep "${DEPLOY_TEST_SLEEP:-5}"
  done
  echo "OK: $HOST serves $commit."
}

# wrangler reads a wrangler.toml / .json / .jsonc in the directory it runs in and in every directory above it
no_wrangler_config() {
  local dir=$1 f
  while :; do
    for f in wrangler.toml wrangler.json wrangler.jsonc; do
      [ ! -e "$dir/$f" ] || fail "$dir/$f would change the deploy: move it away or publish from another directory"
    done
    [ "$dir" = / ] && break
    dir=$(dirname "$dir")
  done
}

case "$cmd" in
  build)
    ref=${2:-origin/main}
    node -v | grep -q '^v24' || fail "use Node 24 (NODE_VERSION in .github/workflows/prd.yml)"
    top=$(cd "$(git rev-parse --show-toplevel)" && pwd -P)
    case "$OUT/" in "$top"/*) fail "OUT must be outside the checkout: $OUT" ;; esac
    case "$top/" in "$OUT"/*) fail "OUT must not contain the checkout: $OUT" ;; esac
    if [ -n "$(ls -A "$OUT" 2>/dev/null)" ] && [ ! -f "$OUT/tools/deploy-prd-by-hand.sh" ]; then
      fail "OUT exists and is not the output of an earlier build: $OUT"
    fi
    src=$(mktemp -d)
    trap 'rm -rf "$src"' EXIT
    # a fresh clone: no .env.local, no ignored or untracked file of this checkout reaches the build
    git clone --quiet --no-checkout "$REPO_URL" "$src/app"
    cd "$src/app"
    git fetch --quiet origin main develop
    git checkout --quiet --detach "$ref"
    commit=$(git rev-parse HEAD)
    [ "$commit" = "$(git rev-parse origin/main)" ] || echo "NOTE: $ref is not origin/main; publish will refuse this build."
    # the script goes into the build and runs at the publisher: the one of the built commit, and this one must
    # be it; a commit without the script (older than it) takes this one, only as committed in this checkout
    if [ -f scripts/deploy-prd-by-hand.sh ]; then
      cmp -s scripts/deploy-prd-by-hand.sh "$here/deploy-prd-by-hand.sh" \
        || fail "this script differs from scripts/deploy-prd-by-hand.sh of $ref: run that one"
      tool="$src/app/scripts/deploy-prd-by-hand.sh"
    else
      (cd "$here" && git ls-files --error-unmatch deploy-prd-by-hand.sh >/dev/null 2>&1 \
        && git diff --quiet HEAD -- deploy-prd-by-hand.sh) \
        || fail "scripts/deploy-prd-by-hand.sh is not committed as it is: commit or restore it first"
      echo "NOTE: $ref has no scripts/deploy-prd-by-hand.sh; the build takes the committed one of this checkout."
      tool="$here/deploy-prd-by-hand.sh"
    fi
    # same shape as the deploy of 2026-11-30 (manual-<id>-<commit>), so the menu and client errors name it
    build_id="manual-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')-$(git rev-parse --short=8 HEAD)"
    # the production build needs more than the default heap of a machine with 8 GB (it stops at about 2 GB),
    # and with its workers about 10 GB of memory in all: the GitHub runner of prd.yml has 16 GB
    node_options=${NODE_OPTIONS:-}
    case " $node_options " in *--max-old-space-size*) ;; *) node_options="$node_options --max-old-space-size=4096" ;; esac
    # npm and the build see only these variables (no REACT_APP_*, PUBLIC_URL, CUSTOM_CHUNK_PATH and the like
    # of this shell), with CI=true as on GitHub Actions
    clean_env=(env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" LANG="${LANG:-C.UTF-8}" CI=true
      NODE_OPTIONS="$node_options")
    for v in HTTPS_PROXY HTTP_PROXY NO_PROXY https_proxy http_proxy no_proxy; do
      [ -z "${!v:-}" ] || clean_env+=("$v=${!v}")
    done
    "${clean_env[@]}" npm ci
    "${clean_env[@]}" npm run lint
    "${clean_env[@]}" npm run test
    "${clean_env[@]}" REACT_APP_BUILD_ID="$build_id" npm run build
    "${clean_env[@]}" npm run widget
    version=$(echo "v$(node -p 'require("./package.json").version')" | cut -d '.' -f1-2)
    mkdir -p "./build/widget/$version-chunks"
    cp ./widget/static/js/main.*.js "./build/widget/$version"
    cp ./widget/static/css/main.*.css "./build/widget/$version.css"
    cp ./widget/"$version"-chunks/*.chunk.js "./build/widget/$version-chunks"
    cp ./widget/"$version"-chunks/*.chunk.css "./build/widget/$version-chunks"
    cp ./widget/"$version"-chunks/*.wasm "./build/widget/$version-chunks"
    sed -i.bak "s|main-widget.css|https://app.dfx.swiss/widget/$version.css|g" "./build/widget/$version" && rm "./build/widget/$version.bak"
    printf '%s' "$build_id" > build/deploy-id.txt
    rm -rf "$OUT" && mkdir -p "$OUT/tools"
    cp "$tool" "$OUT/tools/deploy-prd-by-hand.sh"
    cp -R build functions "$OUT/"
    echo "$commit" > "$OUT/source-commit"
    echo "$build_id" > "$OUT/build-id"
    write_sums
    check
    echo "Report the fingerprint, then run: bash \"$OUT/tools/deploy-prd-by-hand.sh\" pack (or publish)"
    ;;
  check)
    check
    ;;
  pack)
    check
    name="dfx-app-prd-$(cat "$OUT/build-id")"
    archive="$(dirname "$OUT")/$name.tar.gz"
    stage=$(mktemp -d)
    trap 'rm -rf "$stage"' EXIT
    mkdir "$stage/$name"
    (cd "$OUT" && cp -R tools build functions SHA256SUMS source-commit build-id "$stage/$name/")
    # COPYFILE_DISABLE: BSD tar on macOS would add ._* files that check refuses
    COPYFILE_DISABLE=1 tar -czf "$archive" -C "$stage" "$name"
    (cd "$(dirname "$archive")" && sha256 "$name.tar.gz" > "$name.tar.gz.sha256")
    echo "Archive: $archive ($(du -h "$archive" | cut -f1)), SHA-256 $(cut -d' ' -f1 < "$archive.sha256")"
    echo "Fingerprint to report on another channel than the archive: $(fingerprint)"
    echo "On the other machine:"
    echo "  shasum -a 256 -c $name.tar.gz.sha256 && tar -xzf $name.tar.gz"
    echo "  (cd $name && shasum -a 256 -c SHA256SUMS >/dev/null && shasum -a 256 SHA256SUMS)   # compare"
    echo "  EXPECTED_FINGERPRINT=<reported fingerprint> bash $name/tools/deploy-prd-by-hand.sh publish"
    ;;
  publish)
    check
    command -v curl >/dev/null || fail "curl is needed for the smoke test"
    [ -n "${EXPECTED_FINGERPRINT:-}" ] || fail "set EXPECTED_FINGERPRINT to the fingerprint the builder reported"
    [ "$EXPECTED_FINGERPRINT" = "$(fingerprint)" ] \
      || fail "fingerprint $(fingerprint) is not the reported $EXPECTED_FINGERPRINT"
    head=$(main_head)
    [ -n "$head" ] || fail "cannot read the head of main from GitHub"
    [ "$head" = "$(cat "$OUT/source-commit")" ] \
      || fail "this build is of $(cat "$OUT/source-commit"), the head of main is $head: build main again"
    no_wrangler_config "$OUT"
    [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] \
      || fail "CLOUDFLARE_API_TOKEN needs CLOUDFLARE_ACCOUNT_ID as well (as in prd.yml)"
    logged_in_here=false
    if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
      whoami=$("${WRANGLER[@]}" whoami 2>&1 || true)
      case "$whoami" in *"You are logged in"*) ;; *) "${WRANGLER[@]}" login; logged_in_here=true ;; esac
    fi
    if [ "$logged_in_here" = true ]; then trap '"${WRANGLER[@]}" logout >/dev/null 2>&1 || true' EXIT; fi
    # the production deployment before this one: its id is what rollback needs
    "${WRANGLER[@]}" pages deployment list --project-name="$PROJECT" --environment=production > "$OUT/deployments-before.txt"
    head -8 "$OUT/deployments-before.txt"
    commit=$(cat "$OUT/source-commit")
    (cd "$OUT" && "${WRANGLER[@]}" pages deploy build --project-name="$PROJECT" --branch=main \
      --commit-hash="$commit" --commit-message="PRD deploy by hand $(cat build-id)")
    smoke
    ;;
  rollback)
    id=${2:?deployment id of the earlier production deployment (see $OUT/deployments-before.txt)}
    if [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
      # the token goes in through stdin, so it does not show in the process list
      answer=$(printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_API_TOKEN" | curl -sS -K - -X POST \
        "$CLOUDFLARE_API/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$PROJECT/deployments/$id/rollback")
      printf '%s' "$answer" | grep -Eq '"success"[[:space:]]*:[[:space:]]*true' || fail "rollback refused: $answer"
      echo "rolled back to $id"
      curl -s --max-time 10 "$HOST/version.json?cb=$(date +%s)"; echo
    else
      echo "Without CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID: Cloudflare dashboard > Workers & Pages >"
      echo "$PROJECT > Deployments > production deployment $id > ... > Rollback to this deployment."
      echo "Then check: curl -s $HOST/version.json"
    fi
    ;;
  *)
    awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "$0" >&2
    exit 1
    ;;
esac
