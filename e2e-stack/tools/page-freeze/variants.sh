#!/bin/bash
# Whether a page still answers while something it waits for does not come: the named tests run with the real guard
# against the local stand-in, once per variant of the stand-in (stand-in.mjs, VARIANT), every page asked by hang.cjs
# (HANG_PROBE) through Playwright and directly, and its script stopped once for its stack when the page is 5 s old.
#   BUILD=/tmp/build.tgz SPECS="shared/a.spec.ts shared/b.spec.ts" GREP="title one|title two" bash tools/page-freeze/variants.sh
# Writes its results to OUT (default: /tmp/page-freeze-variants). BUILD as for freeze.sh.
set -u
T=$(cd "$(dirname "$0")" && pwd)
STACK=$(cd "$T/../.." && pwd)
OUT=${OUT:-/tmp/page-freeze-variants}
SPECS=${SPECS:?name the spec files}
GREP=${GREP:?name the tests}
BUILD=${BUILD:?name the archive of the build (a tar.gz with the folder build)}
VARIANTS=${VARIANTS:-"none hold slow chunk404 document"}
REPEAT=${REPEAT:-2}
LIMIT=${LIMIT:-780}
mkdir -p "$OUT" /tmp/app
[ -d /opt/node-v24.24.0/bin ] && export PATH=/opt/node-v24.24.0/bin:$PATH
node -v; nproc; uname -m
tar xzf "$BUILD" -C /tmp/app
cd "$STACK" || exit 1
npm ci --no-audit --no-fund > /tmp/npm.log 2>&1 || { tail -20 /tmp/npm.log; exit 1; }
npx playwright --version
timeout 600 npx playwright install chromium > /tmp/pwinstall.log 2>&1 || { tail -c 600 /tmp/pwinstall.log; exit 1; }
for variant in $VARIANTS; do
  VARIANT=$variant node "$T/stand-in.mjs" /tmp/app/build > "$OUT/stand-in-$variant.log" 2>&1 &
  STAND_IN=$!
  sleep 1
  START=$(date +%s)
  # shellcheck disable=SC2086
  APP_PORT=3901 node "$T/make-config.mjs" . "/tmp/out-$variant" $SPECS > "/tmp/stand-in-$variant.json"
  E2E_RUN_ENVIRONMENT=stand-in E2E_ENVIRONMENT_TEST_CONFIG="/tmp/stand-in-$variant.json" \
    HANG_DIR="$OUT/$variant" HANG_PROBE=1 HANG_MAX_PROOFS=2 NODE_OPTIONS="--require $T/preload.cjs" \
    timeout "$LIMIT" npx playwright test -c playwright.environments.config.ts --workers=1 --repeat-each="$REPEAT" -g "$GREP" \
    > "$OUT/run-$variant.jsonl" 2> "$OUT/run-$variant.err"
  echo "=== variant $variant: exit $?, $(( $(date +%s) - START )) s, stand-in: $(grep '^served' "$OUT/stand-in-$variant.log" | tail -1)"
  kill $STAND_IN
  wait $STAND_IN 2> /dev/null
  find "/tmp/out-$variant" -name 'failure-evidence*.json' 2> /dev/null | head -6 | while read -r f; do
    cp "$f" "$OUT/$variant-$(basename "$(dirname "$f")" | cut -c1-60)-$(basename "$f")"
  done
  node -e '
const fs = require("fs"); const [out, variant] = process.argv.slice(1);
const tests = []; const requests = {};
for (const l of fs.readFileSync(`${out}/run-${variant}.jsonl`, "utf8").split("\n")) {
  let r; try { r = JSON.parse(l); } catch { continue; }
  if (r.type === "test") tests.push(`${r.result} ${r.duration ?? ""} ms | ${r.test.split(" > ").pop().slice(0, 60)} | ${String(r.error ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n")[0].slice(0, 150)}`);
  if (r.type === "request") requests[r.outcome] = (requests[r.outcome] || 0) + 1;
}
for (const t of tests) console.log(" test", t);
console.log(" requests", JSON.stringify(requests));
let files = []; try { files = fs.readdirSync(`${out}/${variant}`); } catch {}
const sum = { pages: 0, questions: 0, both: 0, direct_only: 0, playwright_only: 0, neither: 0, failed: 0, stacks_asked: 0, stopped: 0 };
const notable = [];
const lived = [];
for (const f of files.filter((f) => f.startsWith("probe-"))) {
  let p; try { p = JSON.parse(fs.readFileSync(`${out}/${variant}/${f}`, "utf8")); } catch { continue; }
  sum.pages += 1; lived.push(p.lived_ms);
  for (const row of p.rows) {
    sum.questions += 1;
    const pw = row.playwright === "answered", direct = row.direct === "answered";
    if (row.playwright === "failed" || row.direct === "failed") sum.failed += 1;
    else if (pw && direct) sum.both += 1; else if (direct) sum.direct_only += 1; else if (pw) sum.playwright_only += 1; else sum.neither += 1;
    if (!(pw && direct) && notable.length < 12) notable.push(`${row.age} ms ${row.path}: playwright ${row.playwright}, direct ${row.direct}`);
  }
  if (p.stack) { sum.stacks_asked += 1; if (p.stack.stopped) { sum.stopped += 1; if (notable.length < 16) notable.push(`stack at ${p.stack.age} ms: ${p.stack.frames.slice(0, 6).join(" < ")}`); } }
}
console.log(" pages", JSON.stringify(sum), "lived ms", JSON.stringify(lived));
for (const n of notable) console.log("  ", n);
console.log(" proofs of a silent page:", files.filter((f) => f.startsWith("hang-")).length);
' "$OUT" "$variant"
done
du -sh "$OUT"
exit 0
