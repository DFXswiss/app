#!/usr/bin/env bash
# The container smoke test of the handbook image (Dockerfile.handbook).
#
#   bash scripts/handbook/image-smoke.sh           build the image, test it and remove it
#   bash scripts/handbook/image-smoke.sh <image>   test this image
#
# The container has a name and a free port of its own, so two runs on one machine do not meet.
set -euo pipefail

name="handbook-smoke-$$-${RANDOM}"
work="$(mktemp -d)"
image="${1:-}"
built=''

clean_up() {
  docker rm -f "$name" > /dev/null 2>&1 || true
  [ -z "$built" ] || docker rmi "$built" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean_up EXIT

fail() {
  echo "$1" >&2
  docker logs "$name" >&2 || true
  exit 1
}

if [ -z "$image" ]; then
  image="dfx-app-${name}"
  built="$image"
  docker build --file Dockerfile.handbook --tag "$image" .
fi

# Fail loud: the container must not start an unauthenticated handbook.
code=0
timeout 60 docker run --rm --name "$name" "$image" || code=$?
case "$code" in
  0) fail 'expected container to exit non-zero without HANDBOOK_USER/PASSWORD' ;;
  124) fail 'the container started without HANDBOOK_USER/PASSWORD' ;;
  # Of timeout or Docker itself, so the entrypoint did not answer.
  125 | 126 | 127) fail "the container could not be started (exit code ${code})" ;;
esac
echo 'entrypoint correctly refused start without credentials'

docker run -d --name "$name" -p 127.0.0.1::8080 -e HANDBOOK_USER=ci -e HANDBOOK_PASSWORD=ci "$image" > /dev/null
url="http://$(docker port "$name" 8080/tcp | head -n 1)"

for _ in $(seq 1 20); do
  if curl -fsS --max-time 3 "$url/healthz" 2> /dev/null | grep -q OK; then
    break
  fi
  sleep 1
done

# /healthz is outside auth_basic
curl -fsS --max-time 5 "$url/healthz" | grep -q OK || fail 'no OK from /healthz'

# Gated root must be 401 without credentials
code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$url/")"
[ "$code" = 401 ] || fail "expected 401 from / without auth, got $code"

# With test credentials: 200 (follow redirect to index.html)
code="$(curl -sS -o /dev/null -w '%{http_code}' -u ci:ci -L --max-time 5 "$url/")"
[ "$code" = 200 ] || fail "expected 200 from / with auth, got $code"

# Sample one artifact per category from the generated manifest
# (no hard-coded filenames — renames must not break this check).
docker cp "$name:/usr/share/nginx/html/manifest.json" "$work/manifest.json"
node - "$work" << 'NODE'
const fs = require('fs');
const work = process.argv[2];
const m = JSON.parse(fs.readFileSync(`${work}/manifest.json`, 'utf8'));
if (!m.artifacts || !m.artifacts.length) {
  console.error('manifest has no artifacts');
  process.exit(1);
}
const byCat = {};
for (const a of m.artifacts) {
  if (!byCat[a.category]) byCat[a.category] = a;
}
const paths = Object.values(byCat)
  .map((a) => a.outputPath)
  .filter((p) => p && p !== 'index.html');
// Always include index.html as a gated page sample
paths.unshift('index.html');
// Encode per segment: a filename may legitimately contain '#' or '?',
// which curl would otherwise read as fragment/query and cut the path short.
const encoded = paths.map((p) => p.split('/').map(encodeURIComponent).join('/'));
fs.writeFileSync(`${work}/paths.txt`, encoded.join('\n') + '\n');
console.log('sampling paths:\n' + paths.join('\n'));
NODE

while IFS= read -r path; do
  code="$(curl -sS -o /dev/null -w '%{http_code}' -u ci:ci --max-time 10 "$url/${path}")"
  # Anything outside 2xx is a failure. Checking only for 404 let a 401,
  # 403 or 500 pass as if the artifact were served correctly.
  case "$code" in
    2*) echo "ok ${code} ${path}" ;;
    *) fail "artifact sample ${code}: ${path}" ;;
  esac
done < "$work/paths.txt"
