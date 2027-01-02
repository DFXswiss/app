// The proof of a page that no longer answers, taken by itself: when a watched page gives no answer to a trivial
// evaluate for HANG_AFTER_MS, this writes one file into HANG_DIR with
//   - the CPU time of every renderer process and of each of its threads over one second (/proc),
//   - the JavaScript stack, several times, by DevTools' debugger (Debugger.enable, Debugger.pause): function names and
//     positions only, no values,
//   - a native stack of the busiest renderer (gdb, where installed) and the kernel's view of its threads (/proc).
// A stack means JavaScript is running and names the place; no stack with CPU time means native code loops; no stack
// without CPU time means the process waits.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const HANG_DIR = process.env.HANG_DIR;
const CHECK_MS = Number(process.env.HANG_CHECK_MS ?? 1500);
const HANG_AFTER_MS = Number(process.env.HANG_AFTER_MS ?? 6000);
const MAX_PROOFS = Number(process.env.HANG_MAX_PROOFS ?? 3);
const counts = { pages: 0, checks: 0, answered: 0, hangs: 0 };
let proofs = 0;
let probedPages = 0;
let countsTimer;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (work, ms) =>
  Promise.race([
    work.then(
      (value) => ({ value }),
      (error) => ({ error: String(error && error.message).split('\n')[0] }),
    ),
    sleep(ms).then(() => ({ timeout: ms })),
  ]);

function rendererPids() {
  const pids = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const line = fs.readFileSync(`/proc/${name}/cmdline`, 'utf8');
      if (line.includes('--type=renderer')) pids.push(Number(name));
    } catch {
      // gone
    }
  }
  return pids;
}

/** comm, state and CPU ticks (user + system) of a stat line. */
function statOf(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const end = text.lastIndexOf(')');
    const rest = text.slice(end + 2).split(' ');
    return { comm: text.slice(text.indexOf('(') + 1, end), state: rest[0], ticks: Number(rest[11]) + Number(rest[12]) };
  } catch {
    return undefined;
  }
}

function threadsOf(pid) {
  const threads = new Map();
  try {
    for (const tid of fs.readdirSync(`/proc/${pid}/task`)) {
      const stat = statOf(`/proc/${pid}/task/${tid}/stat`);
      if (stat) threads.set(tid, stat);
    }
  } catch {
    // gone
  }
  return threads;
}

/** CPU time of each renderer and its threads over `ms`: ticks are 1/100 s, so 100 ticks in a second is one full core. */
async function cpuSample(ms) {
  const before = new Map(
    rendererPids().map((pid) => [pid, { stat: statOf(`/proc/${pid}/stat`), threads: threadsOf(pid) }]),
  );
  await sleep(ms);
  const rows = [];
  for (const [pid, was] of before) {
    const now = statOf(`/proc/${pid}/stat`);
    if (!now || !was.stat) continue;
    const threads = [];
    for (const [tid, stat] of threadsOf(pid)) {
      const old = was.threads.get(tid);
      threads.push({ tid: Number(tid), comm: stat.comm, state: stat.state, ticks: stat.ticks - (old ? old.ticks : 0) });
    }
    threads.sort((a, b) => b.ticks - a.ticks);
    rows.push({ pid, ticks: now.ticks - was.stat.ticks, ms, threads: threads.slice(0, 8) });
  }
  rows.sort((a, b) => b.ticks - a.ticks);
  return rows;
}

function nativeOf(pid) {
  const native = { pid };
  try {
    native.gdb = execFileSync('gdb', ['-p', String(pid), '-batch', '-ex', 'thread apply all bt 30'], {
      timeout: 60_000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter((line) => /^(Thread |#)/.test(line))
      .slice(0, 400);
  } catch (error) {
    native.gdb_error = String(error && error.message).split('\n')[0];
  }
  native.threads = [];
  for (const [tid, stat] of threadsOf(pid)) {
    const row = { tid: Number(tid), comm: stat.comm, state: stat.state };
    for (const file of ['syscall', 'stack', 'wchan']) {
      try {
        row[file] = fs
          .readFileSync(`/proc/${pid}/task/${tid}/${file}`, 'utf8')
          .trim()
          .split('\n')
          .slice(0, 12)
          .join(' | ');
      } catch {
        // not readable here
      }
    }
    native.threads.push(row);
  }
  return native;
}

/** The JavaScript stack by DevTools' debugger, `samples` times: function names and positions, never a value. */
async function javascriptStacks(openSession, samples) {
  // The session was opened with the page: a renderer whose main thread is busy attaches no new one, while a command of
  // a session it already has interrupts the running script.
  const opened = await within(openSession(), 5000);
  if (!opened.value)
    return { error: `no DevTools session: ${opened.error ?? `no answer within ${opened.timeout} ms`}` };
  const session = opened.value;
  const result = { enable: null, stacks: [] };
  let paused;
  session.on('Debugger.paused', (event) => paused && paused(event));
  result.enable = 'with the page';
  for (let i = 0; i < samples; i += 1) {
    const event = new Promise((resolve) => (paused = resolve));
    const sent = await within(session.send('Debugger.pause'), 5000);
    const got = await within(event, 5000);
    if (!got.value) {
      result.stacks.push({
        pause: sent.value ? 'answered' : (sent.error ?? `no answer within ${sent.timeout} ms`),
        paused: false,
      });
      continue;
    }
    result.stacks.push({
      paused: true,
      reason: got.value.reason,
      frames: got.value.callFrames.slice(0, 60).map((frame) => ({
        function: frame.functionName || '(anonymous)',
        url: String(frame.url).split('?')[0],
        line: frame.location.lineNumber + 1,
        column: frame.location.columnNumber + 1,
      })),
    });
    await within(session.send('Debugger.resume'), 5000);
    await sleep(200);
  }
  return result;
}

async function proofOf(page, openSession, label, silentMs) {
  proofs += 1;
  counts.hangs += 1;
  const proof = {
    time: new Date().toISOString(),
    process: process.pid,
    label,
    url: page.url().split('?')[0],
    silent_ms: silentMs,
  };
  proof.cpu_first_second = await cpuSample(1000);
  proof.javascript = await javascriptStacks(openSession, 5);
  proof.cpu_after_stacks = await cpuSample(1000);
  fs.mkdirSync(HANG_DIR, { recursive: true });
  const file = path.join(HANG_DIR, `hang-${Date.now()}-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(proof, null, 1));
  // The native stack stops this process for as long as the debugger needs: what is known so far is written first.
  const busiest = proof.cpu_first_second[0];
  if (busiest) proof.native = nativeOf(busiest.pid);
  proof.answers_after = Boolean((await within(page.evaluate('1'), 3000)).value);
  fs.writeFileSync(file, JSON.stringify(proof, null, 1));
}

/**
 * With HANG_PROBE=1 (variants.sh): asks every watched page each CHECK_MS two ways, through Playwright (`page.evaluate`,
 * 3 s) and directly through the DevTools session (`Runtime.evaluate`, 2 s), and once the page is 5 s old stops its
 * script once (`Debugger.pause`, 2 s) for its stack. One file per page in HANG_DIR (probe-<process>-<n>.json): the path
 * of the page at each question, both answers, and the stack (function names and positions, no values). A stop on an
 * idle page comes with the next script that runs, which is usually this watch's own question (`(anonymous)@:1:1`).
 */
async function probePage(page, openSession) {
  const born = Date.now();
  const rows = [];
  let stack = null;
  let paused;
  const session = await openSession().catch(() => undefined);
  if (session) {
    session.on('Debugger.paused', (event) => {
      if (paused) paused(event);
      void session.send('Debugger.resume').catch(() => undefined);
    });
  }
  const word = (result) => (result.timeout ? 'no answer' : result.error ? 'failed' : 'answered');
  const pathOf = () => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return '';
    }
  };
  probedPages += 1;
  const file = path.join(HANG_DIR, `probe-${process.pid}-${probedPages}.json`);
  // Written after every question: the process of a failed test ends without a last word.
  const write = (closed) => {
    try {
      fs.mkdirSync(HANG_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ lived_ms: Date.now() - born, closed, rows, stack }));
    } catch {
      // best effort
    }
  };
  page.once('close', () => write(true));
  let first = true;
  while (!page.isClosed()) {
    await sleep(first ? 400 : CHECK_MS);
    first = false;
    if (page.isClosed()) break;
    const age = Date.now() - born;
    const row = { age, path: pathOf() };
    const [playwright, direct] = await Promise.all([
      within(page.evaluate('1'), 3000),
      session
        ? within(session.send('Runtime.evaluate', { expression: '1', returnByValue: true }), 2000)
        : Promise.resolve({ error: 'no session' }),
    ]);
    row.playwright = word(playwright);
    row.direct = session ? word(direct) : 'no session';
    rows.push(row);
    write(page.isClosed());
    if (age >= 5000 && !stack && session && !page.isClosed()) {
      const event = new Promise((resolve) => (paused = resolve));
      void session.send('Debugger.pause').catch(() => undefined);
      const got = await within(event, 2000);
      paused = undefined;
      stack = { age, stopped: Boolean(got.value) };
      if (got.value) {
        stack.frames = got.value.callFrames
          .slice(0, 12)
          .map(
            (frame) =>
              `${frame.functionName || '(anonymous)'}@${String(frame.url).split('?')[0].split('/').pop()}:${frame.location.lineNumber + 1}:${frame.location.columnNumber + 1}`,
          );
      }
      write(page.isClosed());
    }
  }
  write(true);
}

/** Watches a page until it closes. `openSession` opens a DevTools session of the page. */
function watchPage(page, open, label) {
  counts.pages += 1;
  // The debugger is enabled with the page: a page whose script loops answers Debugger.pause only when it was enabled
  // before (pause-busy.mjs: enabled before, the pause answers within milliseconds; enabled in the loop, never).
  // HANG_NO_DEBUGGER=1 leaves the page without a debugger: this watch opens no DevTools session, and the one the guard
  // opens for its evidence does not enable its debugger (install). The proof is then the CPU time and the native stack
  // alone.
  const session = Promise.resolve()
    .then(() => (process.env.HANG_NO_DEBUGGER ? Promise.reject(new Error('off')) : open()))
    .then((opened) => opened.send('Debugger.enable').then(() => opened))
    .catch(() => undefined);
  const openSession = () =>
    session.then((value) => value ?? Promise.reject(new Error('it could not be opened with the page')));
  if (process.env.HANG_PROBE && HANG_DIR) void probePage(page, openSession).catch(() => undefined);
  void (async () => {
    while (!page.isClosed()) {
      await sleep(CHECK_MS);
      if (page.isClosed()) return;
      counts.checks += 1;
      const started = Date.now();
      const answer = page.evaluate('1').then(
        () => 'answered',
        () => 'failed',
      );
      const first = await Promise.race([answer, sleep(HANG_AFTER_MS).then(() => 'silent')]);
      if (first !== 'silent') {
        if (first === 'answered') counts.answered += 1;
        continue;
      }
      if (page.isClosed()) return;
      if (proofs < MAX_PROOFS) await proofOf(page, openSession, label, Date.now() - started).catch(() => undefined);
      await Promise.race([answer, page.waitForEvent('close').catch(() => undefined)]);
    }
  })();
}

function writeCounts() {
  if (!HANG_DIR) return;
  try {
    fs.mkdirSync(HANG_DIR, { recursive: true });
    fs.writeFileSync(path.join(HANG_DIR, `counts-${process.pid}.json`), JSON.stringify(counts));
  } catch {
    // best effort
  }
}

/** Watches every page a context of this process opens with newPage (called from the preload of a test run). */
function install(coreDirectory) {
  const { BrowserContext } = require(path.join(coreDirectory, 'lib/client/browserContext.js'));
  const newPage = BrowserContext.prototype.newPage;
  const newCDPSession = BrowserContext.prototype.newCDPSession;
  BrowserContext.prototype.newPage = async function (...args) {
    const page = await newPage.apply(this, args);
    watchPage(page, () => newCDPSession.call(this, page), 'test page');
    return page;
  };
  if (process.env.HANG_NO_DEBUGGER) {
    // The guard enables the debugger of every page for its own evidence (PageProbe of fixtures/failure-evidence.ts). Its
    // session stays, only this one command is answered here and not sent, so a stop then gets no stack.
    const { CDPSession } = require(path.join(coreDirectory, 'lib/client/cdpSession.js'));
    const send = CDPSession.prototype.send;
    CDPSession.prototype.send = function (method, ...args) {
      return method === 'Debugger.enable' ? Promise.resolve({}) : send.call(this, method, ...args);
    };
  }
  countsTimer = setInterval(writeCounts, 5000);
  countsTimer.unref();
  process.on('exit', writeCounts);
}

module.exports = { watchPage, install, counts };
