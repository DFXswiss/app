#!/usr/bin/env bash
# PRD deploy by hand: does what .github/workflows/prd.yml does, for when GitHub Actions cannot run.
# See "When the PRD workflow cannot run" in CONTRIBUTING.md.
#
#   bash scripts/deploy-prd-by-hand.sh build [<ref>]      # default origin/main: lint, test, build, widget, checks
#   bash "$OUT/tools/deploy-prd-by-hand.sh" check         # repeats the checks of the built output
#   bash "$OUT/tools/deploy-prd-by-hand.sh" pack          # the checked build as one archive for another machine
#   bash <dir>/tools/deploy-prd-by-hand.sh publish        # Cloudflare sign-in, deploy to dfx-app-prd, smoke test
#   bash <dir>/tools/deploy-prd-by-hand.sh rollback <deployment-id>   # back to an earlier production deployment
#
# OUT is the output directory outside the checkout (default: the directory above tools/ when it holds a build,
# as in an unpacked archive, else $HOME/dfx-app-prd-out).
# build:   copies this script to $OUT/tools, checks out the ref (default origin/main) detached in a clean tree,
#          npm ci, lint, test, the PRD build and the PRD widget exactly as prd.yml, writes the deploy marker,
#          copies build/ and functions/ to $OUT, writes SHA256SUMS, source-commit and the build id, then check.
#          Another ref than origin/main is for checks only: publish deploys nothing but the head of main.
# check:   SHA256SUMS matches and lists every file, version.json names the source commit, the bundle calls
#          https://api.dfx.swiss only, the build id is in the bundle, the widget and the Pages files are there.
#          Prints the fingerprint (SHA-256 of SHA256SUMS) to compare with the one the builder reports.
# pack:    check, then dfx-app-prd-<build id>.tar.gz next to $OUT with its .sha256 file; no Node needed later.
# publish: check, refuses a source commit that is not the head of main, wrangler sign-in in the browser (or
#          CLOUDFLARE_API_TOKEN), records the current production deployments, wrangler pages deploy
#          --branch=main from $OUT (so functions/ goes along), then the smoke test of prd.yml (deploy marker,
#          then a missing asset answers a bare 404) and version.json. Needs curl and Node for wrangler, no build.
# rollback: Cloudflare Pages rollback of dfx-app-prd to the given earlier deployment (API, needs
#          CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID); without them it prints the way in the dashboard.
set -euo pipefail

cmd=${1:-}
PROJECT=dfx-app-prd
REPO_URL=https://github.com/DFXswiss/app.git
HOST=https://app.dfx.swiss
API_HOST=https://api.dfx.swiss
WRANGLER=(npx --yes wrangler@4)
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

# head of main on GitHub, without a checkout
main_head() {
  local sha=''
  command -v git >/dev/null && sha=$(git ls-remote "$REPO_URL" refs/heads/main 2>/dev/null | cut -f1)
  [ -n "$sha" ] || sha=$(curl -s --max-time 10 -H 'Accept: application/vnd.github.sha' \
    https://api.github.com/repos/DFXswiss/app/commits/main || true)
  printf '%s' "$sha"
}

check() {
  [ -f "$OUT/SHA256SUMS" ] || fail "no build in $OUT"
  local sums commit build_id js
  if ! sums=$(cd "$OUT" && sha256 -c SHA256SUMS 2>&1); then
    printf '%s\n' "$sums" | grep -v ': OK$' >&2
    fail "SHA256SUMS does not match"
  fi
  # every file that would be uploaded is listed: nothing was added after the build
  [ "$(cd "$OUT" && find build functions -type f | LC_ALL=C sort)" = "$(sed 's/^[0-9a-f]* [ *]//' "$OUT/SHA256SUMS")" ] \
    || fail "build/ or functions/ holds files that SHA256SUMS does not list"
  commit=$(cat "$OUT/source-commit")
  build_id=$(cat "$OUT/build-id")
  [ "$(cat "$OUT/build/deploy-id.txt")" = "$build_id" ] || fail "deploy-id.txt is not $build_id"
  grep -qE "\"commit\": *\"$commit\"" "$OUT/build/version.json" || fail "version.json does not name $commit"
  js=$(grep -o 'static/js/main\.[0-9a-f]*\.js' "$OUT/build/index.html" | head -1)
  [ -n "$js" ] && [ -f "$OUT/build/$js" ] || fail "index.html names no main bundle that exists"
  grep -rqF "\"$build_id\"" "$OUT/build/static/js" || fail "build id $build_id is not in the bundle"
  grep -rqF "$API_HOST" "$OUT/build/static/js" || fail "$API_HOST is not in the bundle"
  if grep -rlE 'https://(dev|stg)\.api\.dfx\.swiss|http://localhost:3000' "$OUT/build/static/js" "$OUT/build/widget"; then
    fail "the bundle above names a DEV, STG or local API"
  fi
  for f in _headers _routes.json widget; do [ -e "$OUT/build/$f" ] || fail "build/$f is missing"; done
  [ -f "$OUT/functions/[[path]].js" ] || fail "functions/[[path]].js is missing"
  echo "OK: $OUT holds the PRD build of $commit (build id $build_id, $js)."
  echo "Fingerprint (SHA-256 of SHA256SUMS): $(sha256 < "$OUT/SHA256SUMS" | cut -d' ' -f1)"
}

smoke() {
  local build_id commit attempt body url raw status ctype cache
  build_id=$(cat "$OUT/build-id")
  commit=$(cat "$OUT/source-commit")
  for attempt in $(seq 1 24); do
    body=$(curl -s --max-time 10 "$HOST/deploy-id.txt?cb=$(date +%s)-$attempt" | tr -d '\r\n' || true)
    [ "$body" = "$build_id" ] && { echo "OK: deploy marker $build_id is live"; break; }
    [ "$attempt" = 24 ] && fail "deploy marker not live after 2 minutes (last: '$body')"
    sleep 5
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
    sleep 5
  done
  curl -s --max-time 10 "$HOST/version.json?cb=$(date +%s)" | grep -qF "\"$commit\"" \
    || fail "$HOST/version.json does not name $commit -- consider rollback"
  echo "OK: $HOST serves $commit."
}

case "$cmd" in
  build)
    ref=${2:-origin/main}
    node -v | grep -q '^v24' || fail "use Node 24 (NODE_VERSION in .github/workflows/prd.yml)"
    cd "$(git rev-parse --show-toplevel)"
    top=$(pwd -P)
    case "$OUT/" in "$top"/*) fail "OUT must be outside the checkout: $OUT" ;; esac
    case "$top/" in "$OUT"/*) fail "OUT must not contain the checkout: $OUT" ;; esac
    if [ -n "$(ls -A "$OUT" 2>/dev/null)" ] && [ ! -f "$OUT/tools/deploy-prd-by-hand.sh" ]; then
      fail "OUT exists and is not the output of an earlier build: $OUT"
    fi
    test -z "$(git status --porcelain)" || fail "working tree not clean"
    rm -rf "$OUT" && mkdir -p "$OUT/tools"
    cp "$here/deploy-prd-by-hand.sh" "$OUT/tools/"
    git fetch origin main develop
    git checkout --detach "$ref"
    commit=$(git rev-parse HEAD)
    [ "$commit" = "$(git rev-parse origin/main)" ] || echo "NOTE: $ref is not origin/main; publish will refuse this build."
    # same shape as the deploy of 2026-11-30 (manual-<id>-<commit>), so the menu and client errors name it
    build_id="manual-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')-$(git rev-parse --short=8 HEAD)"
    # the production build needs more than the default heap of a machine with 8 GB (it stops at about 2 GB),
    # and with its workers about 10 GB of memory in all: the GitHub runner of prd.yml has 16 GB
    case " ${NODE_OPTIONS:-} " in *--max-old-space-size*) ;; *) export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=4096" ;; esac
    npm ci
    npm run lint
    npm run test
    REACT_APP_BUILD_ID="$build_id" npm run build
    npm run widget
    version=$(echo "v$(node -p 'require("./package.json").version')" | cut -d '.' -f1-2)
    mkdir -p "./build/widget/$version-chunks"
    cp ./widget/static/js/main.*.js "./build/widget/$version"
    cp ./widget/static/css/main.*.css "./build/widget/$version.css"
    cp ./widget/"$version"-chunks/*.chunk.js "./build/widget/$version-chunks"
    cp ./widget/"$version"-chunks/*.chunk.css "./build/widget/$version-chunks"
    cp ./widget/"$version"-chunks/*.wasm "./build/widget/$version-chunks"
    sed -i.bak "s|main-widget.css|$HOST/widget/$version.css|g" "./build/widget/$version" && rm "./build/widget/$version.bak"
    printf '%s' "$build_id" > build/deploy-id.txt
    cp -R build functions "$OUT/"
    rm -rf build widget
    echo "$commit" > "$OUT/source-commit"
    echo "$build_id" > "$OUT/build-id"
    (cd "$OUT" && find build functions -type f | LC_ALL=C sort | while read -r f; do sha256 "$f"; done > SHA256SUMS)
    check
    echo "Check $OUT, then run: bash \"$OUT/tools/deploy-prd-by-hand.sh\" publish (or pack)"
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
    tar -czf "$archive" -C "$stage" "$name"
    (cd "$(dirname "$archive")" && sha256 "$name.tar.gz" > "$name.tar.gz.sha256")
    echo "Archive: $archive ($(du -h "$archive" | cut -f1)), $(cut -d' ' -f1 < "$archive.sha256")"
    echo "On the other machine:"
    echo "  shasum -a 256 -c $name.tar.gz.sha256 && tar -xzf $name.tar.gz"
    echo "  bash $name/tools/deploy-prd-by-hand.sh publish"
    ;;
  publish)
    check
    command -v curl >/dev/null || fail "curl is needed for the smoke test"
    head=$(main_head)
    [ -n "$head" ] || fail "cannot read the head of main from GitHub"
    [ "$head" = "$(cat "$OUT/source-commit")" ] \
      || fail "this build is of $(cat "$OUT/source-commit"), the head of main is $head: build main again"
    logged_in_here=false
    if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && ! "${WRANGLER[@]}" whoami 2>/dev/null | grep -q 'You are logged in'; then
      "${WRANGLER[@]}" login
      logged_in_here=true
    fi
    if [ "$logged_in_here" = true ]; then trap '"${WRANGLER[@]}" logout >/dev/null 2>&1 || true' EXIT; fi
    # the production deployment before this one: its id is what rollback needs
    "${WRANGLER[@]}" pages deployment list --project-name="$PROJECT" --environment=production \
      | tee "$OUT/deployments-before.txt" | head -8
    commit=$(cat "$OUT/source-commit")
    (cd "$OUT" && "${WRANGLER[@]}" pages deploy build --project-name="$PROJECT" --branch=main \
      --commit-hash="$commit" --commit-message="PRD deploy by hand $(cat build-id)")
    smoke
    ;;
  rollback)
    id=${2:?deployment id of the earlier production deployment (see $OUT/deployments-before.txt)}
    if [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
      curl -sS --fail-with-body -X POST \
        -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
        "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$PROJECT/deployments/$id/rollback" \
        | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.success?"rolled back to "+r.result.id:JSON.stringify(r.errors));process.exit(r.success?0:1)})'
      curl -s --max-time 10 "$HOST/version.json?cb=$(date +%s)"; echo
    else
      echo "Without CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID: Cloudflare dashboard > Workers & Pages >"
      echo "$PROJECT > Deployments > production deployment $id > ... > Rollback to this deployment."
      echo "Then check: curl -s $HOST/version.json"
    fi
    ;;
  *)
    sed -n '2,20p' "$0" >&2
    exit 1
    ;;
esac
