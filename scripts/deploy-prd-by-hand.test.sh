#!/usr/bin/env bash
# Tests of scripts/deploy-prd-by-hand.sh: build (with npm and node replaced by stubs that write a small build),
# check, pack, publish, the smoke test and rollback, against a local git repository as GitHub, a fake wrangler
# and a local HTTP server as app.dfx.swiss, the GitHub API and the Cloudflare API. Nothing leaves this
# machine. Needs bash, git, curl, python3, tar and sha256sum or shasum.
#
#   bash scripts/deploy-prd-by-hand.test.sh
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd -P)/deploy-prd-by-hand.sh"
work=$(mktemp -d)
server_pid=''
cleanup() { [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null; rm -rf "$work"; }
trap cleanup EXIT
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

passed=0
failed=0
ok() { passed=$((passed + 1)); echo "ok   - $1"; }
bad() { failed=$((failed + 1)); echo "FAIL - $1"; [ -n "${2:-}" ] && sed 's/^/       /' "$2"; return 0; }

# expect_ok NAME CMD...: CMD succeeds; expect_fail NAME PATTERN CMD...: CMD fails and prints PATTERN
expect_ok() {
  local name=$1; shift
  if "$@" > "$work/out" 2>&1; then ok "$name"; else bad "$name" "$work/out"; fi
}
expect_fail() {
  local name=$1 pattern=$2; shift 2
  if "$@" > "$work/out" 2>&1; then bad "$name (succeeded)" "$work/out"
  elif grep -qF -- "$pattern" "$work/out"; then ok "$name"
  else bad "$name (no '$pattern')" "$work/out"; fi
}

# --- GitHub: a local repository whose main is the source commit
git init -q "$work/origin"
git -C "$work/origin" -c user.name=t -c user.email=t@t commit -q --allow-empty -m one
git -C "$work/origin" branch -M main
commit=$(git -C "$work/origin" rev-parse HEAD)
export DEPLOY_TEST_REPO_URL="$work/origin"

# --- app.dfx.swiss: serves what the fake wrangler deployed, a bare 404 for a missing asset
mkdir -p "$work/site"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
cat > "$work/server.py" <<'PY'
import http.server, os, sys
root, port = sys.argv[1], int(sys.argv[2])
def read(name):
    f = os.path.join(root, name)
    return open(f).read().strip() if os.path.exists(f) else ''
class H(http.server.BaseHTTPRequestHandler):
    def answer(self, status, body, ctype='text/plain'):
        self.send_response(status); self.send_header('content-type', ctype); self.end_headers()
        self.wfile.write(body.encode())
    def do_POST(self):
        # Cloudflare Pages rollback API
        if '/pages/projects/dfx-app-prd/deployments/' in self.path and self.path.endswith('/rollback'):
            ok = '/deployments/prev-deploy-id/' in self.path and self.headers.get('authorization') == 'Bearer t0ken'
            return self.answer(200 if ok else 400, '{"success":true,"result":{"id":"prev-deploy-id"}}' if ok
                               else '{"success":false,"errors":[{"message":"not found"}]}', 'application/json')
        self.answer(404, '')
    def do_GET(self):
        path = self.path.split('?')[0]
        mode = read('.mode') or 'good'
        if path == '/repos/DFXswiss/app/commits/main':
            head = read('.github-head')
            return self.answer(200, head) if head else self.answer(403, '{"message":"API rate limit exceeded"}')
        def late(name):
            # the first two answers come from an edge node that has not caught up
            n = int(read('.count-' + name) or 0) + 1
            open(os.path.join(root, '.count-' + name), 'w').write(str(n))
            return n <= 2
        if path == '/deploy-id.txt' and (mode == 'nomarker' or (mode == 'latemarker' and late('marker'))):
            return self.answer(404, '')
        if path.startswith('/static/js/does-not-exist') and mode == 'late404' and late('404'):
            return self.answer(200, '<!doctype html>', 'text/html')
        if path == '/version.json' and mode in ('oldversion', 'lateversion'):
            # lateversion: the old version twice, as from an edge node that has not caught up, then the new one
            n = int(read('.count') or 0) + 1
            open(os.path.join(root, '.count'), 'w').write(str(n))
            if mode == 'oldversion' or n <= 2:
                return self.answer(200, '{"commit": "96ae5fc7d3e81d95931bee9df82ea75a6f750fbd"}')
        if path.startswith('/static/js/does-not-exist'):
            self.send_response(404)
            self.send_header('content-type', 'text/html' if mode == 'bad' else 'text/plain; charset=utf-8')
            self.send_header('cache-control', 'public, max-age=60' if mode == 'cache' else 'no-store')
            self.end_headers(); self.wfile.write(b'Not found'); return
        f = os.path.join(root, path.lstrip('/'))
        if os.path.isfile(f):
            self.send_response(200); self.end_headers(); self.wfile.write(open(f, 'rb').read())
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', port), H).serve_forever()
PY
python3 "$work/server.py" "$work/site" "$port" &
server_pid=$!
export DEPLOY_TEST_HOST="http://127.0.0.1:$port"
export DEPLOY_TEST_GITHUB_API="$DEPLOY_TEST_HOST"
export DEPLOY_TEST_CLOUDFLARE_API="$DEPLOY_TEST_HOST"
export DEPLOY_TEST_SLEEP=0
for _ in $(seq 1 50); do curl -s "$DEPLOY_TEST_HOST/" >/dev/null 2>&1 && break; sleep 0.1; done

# --- wrangler: records its calls; pages deploy copies build/ into the site
cat > "$work/wrangler" <<SH
#!/usr/bin/env bash
echo "\$*" >> "$work/wrangler.log"
case "\$1 \$2" in
  "whoami "*) if [ -f "$work/signed-out" ]; then echo "You are not authenticated."; else echo "You are logged in with an OAuth Token"; fi ;;
  "login "*) rm -f "$work/signed-out" ;;
  "logout "*) touch "$work/signed-out" ;;
  "pages deployment")
    case "\$*" in *"--project-name=dfx-app-prd"*"--environment=production"*) ;; *) echo "unexpected: \$*" >&2; exit 3 ;; esac
    echo "Id  Environment  Branch  Source"; echo "prev-deploy-id  Production  main  96ae5fc7" ;;
  "pages deploy") cp -R build/. "$work/site/" ;;
esac
SH
chmod +x "$work/wrangler"
export DEPLOY_TEST_WRANGLER="$work/wrangler"

# --- a synthetic PRD build as build writes it
build_id="manual-0a1b2c3d-${commit:0:8}"
make_build() {
  local out=$1
  rm -rf "$out"; mkdir -p "$out/build/static/js" "$out/build/widget" "$out/functions" "$out/tools"
  cp "$script" "$out/tools/"
  cat > "$out/build/index.html" <<HTML
<link rel="manifest" href="$DEPLOY_TEST_HOST/manifest.json"/><script defer src="/static/js/main.1234abcd.js"></script>
HTML
  printf 'const a={REACT_APP_BUILD_ID:"%s"};const u="https://api.dfx.swiss";\n' "$build_id" > "$out/build/static/js/main.1234abcd.js"
  printf 'chunk\n' > "$out/build/static/js/77.aaaa1111.chunk.js"
  printf '{\n  "commit": "%s",\n  "branch": "HEAD"\n}\n' "$commit" > "$out/build/version.json"
  printf '%s' "$build_id" > "$out/build/deploy-id.txt"
  printf '/*\n  X-Content-Type-Options: nosniff\n' > "$out/build/_headers"
  printf '{"version":1}\n' > "$out/build/_routes.json"
  printf 'widget\n' > "$out/build/widget/v1.0"
  printf 'export function onRequest() {}\n' > "$out/functions/[[path]].js"
  echo "$commit" > "$out/source-commit"
  echo "$build_id" > "$out/build-id"
  (cd "$out" && find build functions tools -type f | LC_ALL=C sort | while read -r f; do sha256 "$f"; done > SHA256SUMS)
}
resum() { (cd "$1" && find build functions tools -type f | LC_ALL=C sort | while read -r f; do sha256 "$f"; done > SHA256SUMS); }
run() { OUT="$1" bash "$script" "${@:2}"; }
out="$work/out-dir"

# --- check
make_build "$out"
expect_ok "check accepts a complete build" run "$out" check
grep -q "Fingerprint" "$work/out" && ok "check prints the fingerprint" || bad "check prints the fingerprint" "$work/out"

make_build "$out"; echo x >> "$out/build/static/js/77.aaaa1111.chunk.js"
expect_fail "check refuses a changed file" "SHA256SUMS does not match" run "$out" check

make_build "$out"; echo x > "$out/build/static/js/extra.js"
expect_fail "check refuses an added file" "SHA256SUMS does not list" run "$out" check

make_build "$out"; echo x >> "$out/tools/deploy-prd-by-hand.sh"
expect_fail "check refuses a changed script" "SHA256SUMS does not match" run "$out" check

make_build "$out"; echo 'name = "x"' > "$out/wrangler.toml"
expect_fail "check refuses a file next to the build" "no part of a build" run "$out" check

make_build "$out"; ln -s /etc/hosts "$out/build/static/js/link.js"
expect_fail "check refuses a symlink" "symlink" run "$out" check

make_build "$out"; sed -i.bak "s/$commit/0000000000000000000000000000000000000000/" "$out/build/version.json" && rm "$out/build/version.json.bak"; resum "$out"
expect_fail "check refuses version.json of another commit" "version.json does not name" run "$out" check

make_build "$out"; echo 'const d="https://dev.api.dfx.swiss";' >> "$out/build/static/js/77.aaaa1111.chunk.js"; resum "$out"
expect_fail "check refuses a DEV API address" "API addresses" run "$out" check

make_build "$out"; echo 'const d="http://localhost:3000";' >> "$out/build/static/js/77.aaaa1111.chunk.js"; resum "$out"
expect_fail "check refuses a local API address" "API addresses" run "$out" check

make_build "$out"; echo 'const r="http://localhost:8545";' >> "$out/build/static/js/77.aaaa1111.chunk.js"; resum "$out"
expect_ok "check accepts the localhost ports that libraries name" run "$out" check

make_build "$out"; sed -i.bak "s|$DEPLOY_TEST_HOST|https://dev-app.dfx.swiss|" "$out/build/index.html" && rm "$out/build/index.html.bak"; resum "$out"
expect_fail "check refuses index.html for another host" "index.html is not built for" run "$out" check

make_build "$out"; printf 'x' > "$out/build/deploy-id.txt"; resum "$out"
expect_fail "check refuses another deploy marker" "deploy-id.txt is not" run "$out" check

make_build "$out"; rm "$out/build/_headers"; resum "$out"
expect_fail "check refuses a missing _headers" "build/_headers is missing" run "$out" check

make_build "$out"; rm "$out/functions/[[path]].js"; resum "$out"
expect_fail "check refuses missing Pages Functions" "functions/[[path]].js is missing" run "$out" check

make_build "$out"; rm "$out/build/_routes.json"; resum "$out"
expect_fail "check refuses a missing _routes.json" "build/_routes.json is missing" run "$out" check

make_build "$out"; rm -r "$out/build/widget"; resum "$out"
expect_fail "check refuses a missing widget" "build/widget is missing" run "$out" check

make_build "$out"; echo 'const d="https://stg.api.dfx.swiss";' >> "$out/build/widget/v1.0"; resum "$out"
expect_fail "check refuses a STG API address in the widget" "API addresses" run "$out" check

make_build "$out"; rm "$out/build/static/js/main.1234abcd.js"; resum "$out"
expect_fail "check refuses an index.html whose main bundle is missing" "names no main bundle" run "$out" check

make_build "$out"; sed -i.bak "s/$build_id/manual-other/" "$out/build/static/js/main.1234abcd.js" && rm "$out/build/static/js/main.1234abcd.js.bak"; resum "$out"
expect_fail "check refuses a bundle without the build id" "is not in the bundle" run "$out" check

make_build "$out"; touch "$out/.wrangler"
expect_fail "check refuses a hidden entry next to the build" "no part of a build" run "$out" check

expect_fail "check refuses an empty OUT" "no build in" run "$work/empty" check

# --- pack, then check from the unpacked archive without OUT
make_build "$out"
expect_ok "pack writes the archive" run "$out" pack
archive="$work/dfx-app-prd-$build_id.tar.gz"
[ -f "$archive" ] && [ -f "$archive.sha256" ] && ok "pack writes archive and .sha256" || bad "pack writes archive and .sha256"
mkdir -p "$work/other" && (cd "$work" && sha256 -c "$(basename "$archive").sha256" >/dev/null) && tar -xzf "$archive" -C "$work/other" \
  && ok "the archive matches its .sha256 and unpacks" || bad "the archive matches its .sha256 and unpacks"
unpacked="$work/other/dfx-app-prd-$build_id"
if (unset OUT; env -u OUT bash "$unpacked/tools/deploy-prd-by-hand.sh" check) > "$work/out" 2>&1 && grep -qF "$unpacked" "$work/out"; then
  ok "check runs in the unpacked archive without OUT"
else bad "check runs in the unpacked archive without OUT" "$work/out"; fi
fp=$(sha256 < "$unpacked/SHA256SUMS" | cut -d' ' -f1)
[ "$fp" = "$(sha256 < "$out/SHA256SUMS" | cut -d' ' -f1)" ] && ok "the unpacked archive has the fingerprint of the build" \
  || bad "the unpacked archive has the fingerprint of the build"

# --- publish
pub() { (cd "$work" && env -u OUT EXPECTED_FINGERPRINT="${1:-}" bash "$unpacked/tools/deploy-prd-by-hand.sh" publish); }
expect_fail "publish refuses without EXPECTED_FINGERPRINT" "set EXPECTED_FINGERPRINT" pub ''
expect_fail "publish refuses another fingerprint" "is not the reported" pub "$(printf '0%.0s' $(seq 1 64))"

git -C "$work/origin" -c user.name=t -c user.email=t@t commit -q --allow-empty -m two
expect_fail "publish refuses a build that is not the head of main" "the head of main is" pub "$fp"
git -C "$work/origin" reset -q --hard "$commit"

DEPLOY_TEST_REPO_URL="$work/missing" expect_fail "publish refuses when the head of main cannot be read" "cannot read the head of main" pub "$fp"

: > "$work/wrangler.log"
expect_ok "publish deploys the head of main and passes the smoke test" pub "$fp"
grep -q "pages deploy build --project-name=dfx-app-prd --branch=main --commit-hash=$commit" "$work/wrangler.log" \
  && ok "publish calls wrangler pages deploy for dfx-app-prd, branch main" || bad "publish calls wrangler pages deploy" "$work/wrangler.log"
grep -q "prev-deploy-id" "$unpacked/deployments-before.txt" && ok "publish keeps the earlier production deployments" \
  || bad "publish keeps the earlier production deployments"
expect_ok "check still accepts the build after publish" env -u OUT bash "$unpacked/tools/deploy-prd-by-hand.sh" check

echo bad > "$work/site/.mode"
expect_fail "publish fails when a missing asset gets no bare 404" "instead of a bare 404" pub "$fp"
echo cache > "$work/site/.mode"
expect_fail "publish fails when a missing asset may be cached" "instead of a bare 404" pub "$fp"
rm "$work/site/.mode"

: > "$work/wrangler.log"
expect_ok "publish with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID signs in through neither" \
  env CLOUDFLARE_API_TOKEN=t0ken CLOUDFLARE_ACCOUNT_ID=acc bash -c "cd '$work' && EXPECTED_FINGERPRINT=$fp bash '$unpacked/tools/deploy-prd-by-hand.sh' publish"
grep -qE "^(whoami|login)" "$work/wrangler.log" && bad "publish with a token calls no whoami or login" "$work/wrangler.log" \
  || ok "publish with a token calls no whoami or login"
expect_fail "publish refuses CLOUDFLARE_API_TOKEN without CLOUDFLARE_ACCOUNT_ID" "needs CLOUDFLARE_ACCOUNT_ID" \
  env CLOUDFLARE_API_TOKEN=t0ken bash -c "cd '$work' && EXPECTED_FINGERPRINT=$fp bash '$unpacked/tools/deploy-prd-by-hand.sh' publish"

echo 'name = "x"' > "$work/other/wrangler.toml"
expect_fail "publish refuses a wrangler.toml above the build" "would change the deploy" pub "$fp"
rm "$work/other/wrangler.toml"
echo '{}' > "$work/other/wrangler.json"
expect_fail "publish refuses a wrangler.json above the build" "wrangler.json would change the deploy" pub "$fp"
rm "$work/other/wrangler.json"
echo '{}' > "$work/wrangler.jsonc"
expect_fail "publish refuses a wrangler.jsonc two levels above the build" "wrangler.jsonc would change the deploy" pub "$fp"
rm "$work/wrangler.jsonc"

mkdir -p "$work/nocurl"
for f in /usr/bin/* /bin/*; do [ "$(basename "$f")" = curl ] || ln -sf "$f" "$work/nocurl/" 2>/dev/null || true; done
expect_fail "publish refuses without curl" "curl is needed" \
  env PATH="$work/nocurl" bash -c "cd '$work' && EXPECTED_FINGERPRINT=$fp bash '$unpacked/tools/deploy-prd-by-hand.sh' publish"

# --- rollback
expect_ok "rollback without a token prints the dashboard way" env -u CLOUDFLARE_API_TOKEN bash "$unpacked/tools/deploy-prd-by-hand.sh" rollback prev-deploy-id
grep -q "Rollback to this deployment" "$work/out" && ok "rollback names the dashboard step" || bad "rollback names the dashboard step" "$work/out"

echo "$commit" > "$work/site/.github-head"
DEPLOY_TEST_REPO_URL="$work/missing" expect_ok "publish reads the head of main from the GitHub API when git cannot" pub "$fp"
rm "$work/site/.github-head"

touch "$work/signed-out"; : > "$work/wrangler.log"
expect_ok "publish signs in when no one is signed in" pub "$fp"
grep -qx "login" "$work/wrangler.log" && grep -qx "logout" "$work/wrangler.log" && [ -f "$work/signed-out" ] \
  && ok "publish signs out again after its own sign-in" || bad "publish signs out again after its own sign-in" "$work/wrangler.log"

echo nomarker > "$work/site/.mode"
expect_fail "publish fails when the deploy marker does not go live" "deploy marker not live" pub "$fp"
echo oldversion > "$work/site/.mode"
expect_fail "publish fails when version.json names another commit" "/version.json does not name" pub "$fp"
for late in marker 404; do
  echo "late$late" > "$work/site/.mode"; rm -f "$work/site/.count-$late"
  expect_ok "publish waits for a late $late" pub "$fp"
  [ "$(cat "$work/site/.count-$late")" = 3 ] && ok "publish asks again until the $late is right" \
    || bad "publish asks again until the $late is right"
done
echo lateversion > "$work/site/.mode"; rm -f "$work/site/.count"
expect_ok "publish waits for version.json to name the commit" pub "$fp"
[ "$(cat "$work/site/.count")" = 3 ] && ok "publish asks version.json again until it names the commit" \
  || bad "publish asks version.json again until it names the commit"
rm "$work/site/.mode" "$work/site/.count"

for answer in "$(printf 'z%.0s' $(seq 1 40))" "${commit:0:39}"; do
  echo "$answer" > "$work/site/.github-head"
  DEPLOY_TEST_REPO_URL="$work/missing" expect_fail "publish takes no head of main from an API answer '${answer:0:12}...' of ${#answer} characters" \
    "cannot read the head of main" pub "$fp"
done
rm "$work/site/.github-head"

for name in / . ..; do
  expect_fail "OUT=$name is refused" "OUT must name a directory" env OUT="$name" bash "$script" check
  grep -q "no build in" "$work/out" && bad "OUT=$name stops the script at once" "$work/out" || ok "OUT=$name stops the script at once"
done

expect_fail "a partial test mode is refused" "test mode needs DEPLOY_TEST_WRANGLER" \
  env -u DEPLOY_TEST_WRANGLER bash "$unpacked/tools/deploy-prd-by-hand.sh" check

# --- rollback through the API
expect_ok "rollback through the API" env CLOUDFLARE_API_TOKEN=t0ken CLOUDFLARE_ACCOUNT_ID=acc \
  bash "$unpacked/tools/deploy-prd-by-hand.sh" rollback prev-deploy-id
grep -q "rolled back to prev-deploy-id" "$work/out" && ok "rollback names the deployment" || bad "rollback names the deployment" "$work/out"
expect_fail "rollback fails when the API refuses" "rollback refused" env CLOUDFLARE_API_TOKEN=t0ken CLOUDFLARE_ACCOUNT_ID=acc \
  bash "$unpacked/tools/deploy-prd-by-hand.sh" rollback unknown-id
expect_fail "rollback needs a deployment id" "deployment id of the earlier production deployment" \
  bash "$unpacked/tools/deploy-prd-by-hand.sh" rollback

# --- build, with npm and node replaced by stubs
mkdir -p "$work/bin" "$work/apprepo/functions" "$work/apprepo/scripts"
cat > "$work/bin/node" <<'SH'
#!/usr/bin/env bash
case "$1" in -v) echo "${NODE_STUB_VERSION:-v24.99.0}" ;; -p) echo 1.0.4 ;; esac
SH
# the npm stub records what the build would see; build runs it with env -i, so the host is written in here
cat > "$work/bin/npm" <<SH
#!/usr/bin/env bash
echo "npm \$* | CI=\${CI:-} | LEAK=\${REACT_APP_LEAK:-} | CHUNK=\${CUSTOM_CHUNK_PATH:-} | PUBLIC=\${PUBLIC_URL:-} | NO=\${NODE_OPTIONS:-} | ENVLOCAL=\$([ -f .env.local ] && echo yes || echo no)" >> "$work/npm.log"
echo "env[\$*] HOME=\${HOME:-} TMPDIR=\${TMPDIR:-} LANG=\${LANG:-} HTTPS_PROXY=\${HTTPS_PROXY:-} no_proxy=\${no_proxy:-}" >> "$work/env.log"
case "\$1 \${2:-}" in
  "run build")
    mkdir -p build/static/js
    printf '<link rel="manifest" href="%s/manifest.json"/><script src="/static/js/main.abcd1234.js"></script>' "$DEPLOY_TEST_HOST" > build/index.html
    printf 'const a="%s";const u="https://api.dfx.swiss";' "\$REACT_APP_BUILD_ID" > build/static/js/main.abcd1234.js
    printf '{\n  "commit": "%s"\n}\n' "\$(git rev-parse HEAD)" > build/version.json
    printf 'h' > build/_headers; printf '{}' > build/_routes.json ;;
  "run widget")
    mkdir -p widget/static/js widget/static/css widget/v1.0-chunks
    echo 'link main-widget.css' > widget/static/js/main.w1.js; echo c > widget/static/css/main.w1.css
    echo j > widget/v1.0-chunks/1.chunk.js; echo s > widget/v1.0-chunks/1.chunk.css; echo b > widget/v1.0-chunks/x.wasm ;;
esac
SH
chmod +x "$work/bin/node" "$work/bin/npm"
gc() { git -c user.name=t -c user.email=t@t commit -q "$@"; }
(
  # an old commit without the script, then main with it, and develop one commit further
  cd "$work/apprepo" && git init -q && echo '{"version":"1.0.4"}' > package.json && echo '.env.local' > .gitignore
  printf 'export function onRequest() {}\n' > 'functions/[[path]].js'
  git add -A && gc -m old && git branch -M main
  cp "$script" scripts/ && git add -A && gc -m app && git branch develop
  git checkout -q develop && gc --allow-empty -m dev && git checkout -q main
)
old=$(git -C "$work/apprepo" rev-parse main~1)
git clone -q "$work/apprepo" "$work/checkout"
echo 'REACT_APP_API_URL=https://dev.api.dfx.swiss' > "$work/checkout/.env.local"
# shellcheck disable=SC2120 # called with a ref through expect_ok and expect_fail
bld() { (cd "$work/checkout" && env -u NODE_OPTIONS PATH="$work/bin:$PATH" DEPLOY_TEST_REPO_URL="$work/apprepo" REACT_APP_LEAK=1 \
  CUSTOM_CHUNK_PATH=/widget/ PUBLIC_URL=https://dev-app.dfx.swiss OUT="$work/build-out" bash scripts/deploy-prd-by-hand.sh build "$@"); }
: > "$work/npm.log"
expect_ok "build builds origin/main and the result passes check" bld
for step in "ci" "run lint" "run test" "run build" "run widget"; do
  grep -qxF "npm $step | CI=true | LEAK= | CHUNK= | PUBLIC= | NO= --max-old-space-size=4096 | ENVLOCAL=no" "$work/npm.log" \
    && ok "build runs npm $step with CI=true, 4096 MB heap, no build variable of the shell and no .env.local" \
    || bad "build runs npm $step with CI=true, 4096 MB heap, no build variable of the shell and no .env.local" "$work/npm.log"
done
: > "$work/npm.log"
(cd "$work/checkout" && env PATH="$work/bin:$PATH" DEPLOY_TEST_REPO_URL="$work/apprepo" NODE_OPTIONS=--max-old-space-size=6144 \
  OUT="$work/build-out" bash scripts/deploy-prd-by-hand.sh build) > "$work/out" 2>&1 \
  && grep -qF "NO=--max-old-space-size=6144 |" "$work/npm.log" && ! grep -qF "4096" "$work/npm.log" \
  && ok "build keeps a heap size given in NODE_OPTIONS" || bad "build keeps a heap size given in NODE_OPTIONS" "$work/npm.log"
mkdir -p "$work/tmpdir"; : > "$work/env.log"
bld_set() { (export TMPDIR="$work/tmpdir" LANG=de_CH.UTF-8 HTTPS_PROXY=http://proxy.test:3128 no_proxy=localhost; bld); }
bld_unset() { (unset TMPDIR LANG HTTPS_PROXY no_proxy; bld); }
expect_ok "build with TMPDIR, LANG and proxies set" bld_set
grep -qxF "env[ci] HOME=$HOME TMPDIR=$work/tmpdir LANG=de_CH.UTF-8 HTTPS_PROXY=http://proxy.test:3128 no_proxy=localhost" "$work/env.log" \
  && ok "build passes HOME, TMPDIR, LANG and the proxies to npm" || bad "build passes HOME, TMPDIR, LANG and the proxies to npm" "$work/env.log"
: > "$work/env.log"
expect_ok "build without TMPDIR and LANG" bld_unset
grep -qxF "env[ci] HOME=$HOME TMPDIR=/tmp LANG=C.UTF-8 HTTPS_PROXY= no_proxy=" "$work/env.log" \
  && ok "build gives npm TMPDIR=/tmp and LANG=C.UTF-8 when the shell has none" || bad "build gives npm TMPDIR=/tmp and LANG=C.UTF-8 when the shell has none" "$work/env.log"
NODE_STUB_VERSION=v22.1.0 expect_fail "build refuses another Node than 24" "use Node 24" bld
mkdir -p "$work/junk" && touch "$work/junk/file"
expect_fail "build refuses an OUT that holds something else" "is not the output of an earlier build" \
  bash -c "cd '$work/checkout' && PATH='$work/bin:$PATH' OUT='$work/junk' bash scripts/deploy-prd-by-hand.sh build"
expect_fail "build refuses an OUT that contains the checkout" "must not contain the checkout" \
  bash -c "cd '$work/checkout' && PATH='$work/bin:$PATH' OUT='$work' bash scripts/deploy-prd-by-hand.sh build"
expect_ok "build of a commit without the script takes the committed one of this checkout" bld "$old"
grep -q "has no scripts/deploy-prd-by-hand.sh" "$work/out" && ok "build says where the script comes from" || bad "build says where the script comes from" "$work/out"
echo '# local change' >> "$work/checkout/scripts/deploy-prd-by-hand.sh"
expect_fail "build refuses a script with local changes" "not committed as it is" bld "$old"
expect_fail "build refuses a script that differs from the one of the built commit" "differs from scripts/deploy-prd-by-hand.sh of" bld
git -C "$work/checkout" checkout -q -- scripts/deploy-prd-by-hand.sh
rm -rf "$work/tmp-clean" && mkdir -p "$work/tmp-clean"
bld_tmp() { (export TMPDIR="$work/tmp-clean"; bld); }
expect_ok "build of main again" bld_tmp
[ -z "$(ls -A "$work/tmp-clean")" ] && ok "build leaves no temporary directory behind" \
  || bad "build leaves no temporary directory behind (left: $(ls "$work/tmp-clean"))"
w="$work/build-out/build/widget"
grep -q "https://app.dfx.swiss/widget/v1.0.css" "$w/v1.0" && [ -f "$w/v1.0.css" ] && [ -f "$w/v1.0-chunks/x.wasm" ] \
  && [ -f "$w/v1.0-chunks/1.chunk.js" ] && [ -f "$w/v1.0-chunks/1.chunk.css" ] \
  && ok "build copies the widget as prd.yml does (main, css, chunk js, chunk css, wasm)" \
  || bad "build copies the widget as prd.yml does (main, css, chunk js, chunk css, wasm)"
rm -rf "$work/tmp-clean" && mkdir -p "$work/tmp-clean"
expect_ok "pack of the build" env TMPDIR="$work/tmp-clean" OUT="$work/build-out" bash "$work/build-out/tools/deploy-prd-by-hand.sh" pack
[ -z "$(ls -A "$work/tmp-clean")" ] && ok "pack leaves no temporary directory behind" \
  || bad "pack leaves no temporary directory behind (left: $(ls "$work/tmp-clean"))"
[ "$(cat "$work/build-out/source-commit")" = "$(git -C "$work/apprepo" rev-parse main)" ] \
  && cmp -s "$work/build-out/tools/deploy-prd-by-hand.sh" "$script" \
  && ok "build records the source commit and puts the script into the build" || bad "build records the source commit and puts the script into the build"
expect_ok "build of another ref works for checks" bld origin/develop
grep -q "publish will refuse this build" "$work/out" && ok "build says that publish refuses another ref" || bad "build says that publish refuses another ref" "$work/out"
expect_fail "build refuses OUT inside the checkout" "OUT must be outside the checkout" \
  bash -c "cd '$work/checkout' && PATH='$work/bin:$PATH' OUT='$work/checkout/out' bash scripts/deploy-prd-by-hand.sh build"

# --- the wrangler of the script and of prd.yml: one exact version, the same in both
wranglers() { grep -v '^ *#' "$1" | grep -oE 'wrangler@[^ );]+' | sort -u; }
by_hand=$(wranglers "$script")
workflow=$(wranglers "$(dirname "$script")/../.github/workflows/prd.yml")
[[ "$by_hand" =~ ^wrangler@[0-9]+\.[0-9]+\.[0-9]+$ ]] && [ "$by_hand" = "$workflow" ] \
  && ok "the script and prd.yml name one exact wrangler version" \
  || bad "the script and prd.yml name one exact wrangler version (script: $by_hand, prd.yml: $workflow)"

# --- usage
expect_fail "an unknown command prints the usage" "PRD deploy by hand" bash "$script" nonsense
grep -q "rollback: Cloudflare Pages rollback" "$work/out" && ok "the usage shows the whole header" || bad "the usage shows the whole header" "$work/out"

echo "passed $passed, failed $failed"
[ "$failed" = 0 ]
