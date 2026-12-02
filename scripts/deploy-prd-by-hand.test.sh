#!/usr/bin/env bash
# Tests of scripts/deploy-prd-by-hand.sh: check, pack, publish, smoke and rollback against a synthetic build,
# a local git repository as GitHub, a fake wrangler and a local HTTP server as app.dfx.swiss. Nothing leaves
# this machine. build is not tested here: it is npm ci, lint, test and the builds of prd.yml, and its output
# goes through check. Needs bash, git, curl, python3, tar and sha256sum or shasum.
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
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split('?')[0]
        mode = open(os.path.join(root, '.mode')).read().strip() if os.path.exists(os.path.join(root, '.mode')) else 'good'
        if path.startswith('/static/js/does-not-exist'):
            self.send_response(404)
            self.send_header('content-type', 'text/plain; charset=utf-8' if mode == 'good' else 'text/html')
            self.send_header('cache-control', 'no-store')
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
export DEPLOY_TEST_SLEEP=0
for _ in $(seq 1 50); do curl -s "$DEPLOY_TEST_HOST/" >/dev/null 2>&1 && break; sleep 0.1; done

# --- wrangler: records its calls; pages deploy copies build/ into the site
cat > "$work/wrangler" <<SH
#!/usr/bin/env bash
echo "\$*" >> "$work/wrangler.log"
case "\$1 \$2" in
  "whoami "*) echo "You are logged in with an API Token" ;;
  "pages deployment") echo "Id  Environment  Branch  Source"; echo "prev-deploy-id  Production  main  96ae5fc7" ;;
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
rm "$work/site/.mode"

# --- rollback
expect_ok "rollback without a token prints the dashboard way" env -u CLOUDFLARE_API_TOKEN bash "$unpacked/tools/deploy-prd-by-hand.sh" rollback prev-deploy-id
grep -q "Rollback to this deployment" "$work/out" && ok "rollback names the dashboard step" || bad "rollback names the dashboard step" "$work/out"

# --- usage
expect_fail "an unknown command prints the usage" "PRD deploy by hand" bash "$script" nonsense

echo "passed $passed, failed $failed"
[ "$failed" = 0 ]
