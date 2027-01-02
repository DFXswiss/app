#!/bin/bash
# The reproduction of a page that stops answering, with the real guard against the local stand-in: the named spec files
# repeated in LANES runs side by side (one worker each), every page watched by hang.cjs, which takes the proof of a
# silent page by itself. Ends after LIMIT seconds or once STOP_AFTER proofs exist.
#   BUILD=/tmp/build.tgz LANES=2 LIMIT=4200 SPECS="shared/a.spec.ts shared/b.spec.ts" bash tools/page-freeze/freeze.sh
# Every lane runs only the tests that match GREP (when set). Writes its results to OUT (default: /tmp/page-freeze-out).
# BUILD is an archive of the app built as the frontend image builds it, with the
# addresses of the stand-in: REACT_APP_API_URL=http://127.0.0.1:3900 and REACT_APP_PUBLIC_URL=http://127.0.0.1:3901.
set -u
T=$(cd "$(dirname "$0")" && pwd)
STACK=$(cd "$T/../.." && pwd)
OUT=${OUT:-/tmp/page-freeze-out}
LANES=${LANES:-2}
# Each lane lists REPEAT times its tests before it starts: a number in the hundreds, since a very large one exhausts memory.
REPEAT=${REPEAT:-600}
SPECS=${SPECS:?name the spec files}
LIMIT=${LIMIT:-4200}
STOP_AFTER=${STOP_AFTER:-3}
BUILD=${BUILD:?name the archive of the build (a tar.gz with the folder build)}
GREP=${GREP:-}
mkdir -p "$OUT" /tmp/app
[ -d /opt/node-v24.24.0/bin ] && export PATH=/opt/node-v24.24.0/bin:$PATH
node -v; nproc; uname -m
(apt-get install -y gdb > /tmp/apt.log 2>&1 || apt-get update > /dev/null 2>&1 && apt-get install -y gdb >> /tmp/apt.log 2>&1) ; command -v gdb || echo "no gdb"
tar xzf "$BUILD" -C /tmp/app
ls /tmp/app/build/static/js | grep '^main.*js$'
node $T/stand-in.mjs /tmp/app/build > /tmp/standin.log 2>&1 &
STAND_IN=$!
cd "$STACK" || exit 1
npm ci --no-audit --no-fund > /tmp/npm.log 2>&1 || { tail -20 /tmp/npm.log; exit 1; }
npx playwright --version
timeout 600 npx playwright install chromium > /tmp/pwinstall.log 2>&1 || { tail -c 600 /tmp/pwinstall.log; exit 1; }
START=$(date +%s)
PIDS=""
for lane in $(seq 1 "$LANES"); do
  (
    # Lanes come in pairs that differ in the debugger alone: lanes 1 and 2 use the app address that sets a cookie, lanes
    # 3 and 4 the plain one, and so on.
    APP_PORT=$(( 3901 + 2 * (((lane + 1) / 2) % 2) ))
    # shellcheck disable=SC2086
    APP_PORT=$APP_PORT node $T/make-config.mjs . "/tmp/out-$lane" $SPECS > "/tmp/stand-in-$lane.json"
    export E2E_RUN_ENVIRONMENT=stand-in E2E_ENVIRONMENT_TEST_CONFIG="/tmp/stand-in-$lane.json"
    export HANG_DIR="$OUT/hang" NODE_OPTIONS="--require $T/preload.cjs"
    # Even lanes run without a debugger in any page (hang.cjs), so a freeze the debugger itself causes or hides shows.
    [ $(( lane % 2 )) = 0 ] && export HANG_NO_DEBUGGER=1
    if [ -n "$GREP" ]; then
      exec timeout "$LIMIT" npx playwright test -c playwright.environments.config.ts --repeat-each="$REPEAT" -g "$GREP" > "/tmp/run-$lane.jsonl" 2> "/tmp/run-$lane.err"
    fi
    exec timeout "$LIMIT" npx playwright test -c playwright.environments.config.ts --repeat-each="$REPEAT" > "/tmp/run-$lane.jsonl" 2> "/tmp/run-$lane.err"
  ) &
  PIDS="$PIDS $!"
done
while sleep 10; do
  alive=0
  for pid in $PIDS; do kill -0 "$pid" 2> /dev/null && alive=1; done
  [ "$alive" = 0 ] && break
  found=$(ls "$OUT/hang" 2> /dev/null | grep -c '^hang-')
  if [ "$found" -ge "$STOP_AFTER" ]; then
    echo "$found proofs after $(( $(date +%s) - START )) s: stopping"
    sleep 45
    for pid in $PIDS; do kill "$pid" 2> /dev/null; done
    sleep 5
    break
  fi
done
echo "ended after $(( $(date +%s) - START )) s"
kill $STAND_IN
for lane in $(seq 1 "$LANES"); do tail -c 300 "/tmp/run-$lane.err"; done
node -e '
const fs=require("fs");const out=process.argv[1];const lanes=Number(process.argv[2]);
const total={tests:{},requests:{}};const perTest={};const bad=[];
for(let lane=1;lane<=lanes;lane++){
  let text="";try{text=fs.readFileSync(`/tmp/run-${lane}.jsonl`,"utf8")}catch{continue}
  for(const l of text.split("\n")){if(!l)continue;let r;try{r=JSON.parse(l)}catch{continue}
    if(r.type==="test"){total.tests[r.result]=(total.tests[r.result]||0)+1;const k=r.test.split(" > ").pop().slice(0,70)+" | "+r.result;perTest[k]=(perTest[k]||0)+1;if(!["passed","skipped"].includes(r.result))bad.push({lane,...r})}
    if(r.type==="request"){total.requests[r.outcome]=(total.requests[r.outcome]||0)+1}
  }
}
console.log(JSON.stringify(total));console.log(JSON.stringify(perTest,null,1));
fs.writeFileSync(out+"/failures.txt",bad.slice(0,300).map(t=>JSON.stringify(t)).join("\n")+"\n");
const kinds={};for(const t of bad){const k=t.test.split(" > ").pop().slice(0,60)+" | "+String(t.error).replace(/\u001b\[[0-9;]*m/g,"").split("\n")[0].slice(0,140);kinds[k]=(kinds[k]||0)+1}
console.log("failures by kind",JSON.stringify(kinds,null,1));
const watch={pages:0,checks:0,answered:0,hangs:0};let files=[];try{files=fs.readdirSync(out+"/hang")}catch{}
for(const f of files){if(!f.startsWith("counts-"))continue;try{const c=JSON.parse(fs.readFileSync(out+"/hang/"+f,"utf8"));for(const k in watch)watch[k]+=c[k]||0}catch{}}
console.log("watch",JSON.stringify(watch),"proof files",files.filter(f=>f.startsWith("hang-")).length);
for(const f of files.filter(f=>f.startsWith("hang-")).slice(0,2)){const p=JSON.parse(fs.readFileSync(out+"/hang/"+f,"utf8"));
  console.log("PROOF",f,p.url,"silent",p.silent_ms,"cpu",JSON.stringify((p.cpu_first_second||[]).slice(0,2)).slice(0,600));
  console.log(" main thread",p.javascript.main_thread,"document waited for",JSON.stringify(p.javascript.document_waiting));
  for(const s of p.javascript.stacks.slice(0,3))console.log(" stack",s?s.slice(0,14).join(" < "):"none")}
' "$OUT" "$LANES"
n=0
for lane in $(seq 1 "$LANES"); do
  find "/tmp/out-$lane" -name 'failure-evidence*.json' 2>/dev/null | head -8 | while read -r f; do n=$((n+1)); cp "$f" "$OUT/lane$lane-$(basename "$(dirname "$f")" | cut -c1-70)-$(basename "$f")"; done
done
du -sh "$OUT"
exit 0
