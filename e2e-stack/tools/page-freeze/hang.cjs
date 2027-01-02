// The proof of a page that no longer answers, taken by itself: when a watched page gives no answer to a trivial
// evaluate for HANG_AFTER_MS, this writes one file into HANG_DIR with
//   - the CPU time of every renderer process of the page's own browser and of each of its threads over one second,
//   - whether the page waits for a document, whether its main thread answers, and its JavaScript stack, several times
//     (PageProbe of specs/fixtures/failure-evidence.ts),
//   - a native stack of the page's own renderer process (gdb, where installed) and the kernel's view of its threads.
// A stack means JavaScript is running and names the place; no stack with CPU time means native code loops; no stack
// without CPU time means the process waits.
//
// What is written follows the rules of specs/fixtures/failure-evidence.ts, whose own functions reduce every address and
// every script frame: no name of a JavaScript function, no value, no text of an error. Only the process that renders
// the watched page is ever stopped (rendererOf, rendererRefusal), and only in a run against the local stand-in.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { standInRun } = require('./stand-in-only.cjs');

const HANG_DIR = process.env.HANG_DIR;
const CHECK_MS = Number(process.env.HANG_CHECK_MS ?? 1500);
const HANG_AFTER_MS = Number(process.env.HANG_AFTER_MS ?? 6000);
const MAX_PROOFS = Number(process.env.HANG_MAX_PROOFS ?? 3);
const counts = { pages: 0, checks: 0, answered: 0, hangs: 0 };
let proofs = 0;
let probedPages = 0;
let countsTimer;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The value of `work`, or why there is none: one of two fixed words, never the text of an error. */
const within = (work, ms) =>
  Promise.race([
    work.then(
      (value) => ({ value }),
      () => ({ error: 'failed' }),
    ),
    sleep(ms).then(() => ({ error: 'no answer' })),
  ]);

let rulesOfTheRun;
/** The evidence's own rules with what this run knows. Loaded in a worker, where Playwright reads TypeScript. */
function rules() {
  if (!rulesOfTheRun) {
    const { app, api } = standInRun();
    const evidence = require('../../specs/fixtures/failure-evidence.ts');
    rulesOfTheRun = { evidence, knows: evidence.known([app, api]) };
  }
  return rulesOfTheRun;
}

/** comm, state, parent and CPU ticks (user + system) of a stat line. */
function statOf(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const end = text.lastIndexOf(')');
    const rest = text.slice(end + 2).split(' ');
    return {
      comm: text.slice(text.indexOf('(') + 1, end),
      state: rest[0],
      parent: Number(rest[1]),
      ticks: Number(rest[11]) + Number(rest[12]),
    };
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

/** Whether `pid` descends from `ancestor`. */
function descendsFrom(pid, ancestor) {
  let at = pid;
  for (let step = 0; step < 32; step += 1) {
    const stat = statOf(`/proc/${at}/stat`);
    if (!stat || !(stat.parent > 0)) return false;
    if (stat.parent === ancestor) return true;
    at = stat.parent;
  }
  return false;
}

/** The processes of the page's browser as that browser lists them: its own and its renderers. */
async function processesOf(openBrowser) {
  const none = { browser: null, renderers: [] };
  const opened = await within(openBrowser(), 5000);
  if (!opened.value) return none;
  const answer = await within(opened.value.send('SystemInfo.getProcessInfo'), 5000);
  void opened.value.detach().catch(() => undefined);
  const list = answer.value?.processInfo;
  if (!Array.isArray(list)) return none;
  return {
    browser: list.find((entry) => entry.type === 'browser')?.id ?? null,
    renderers: list.filter((entry) => entry.type === 'renderer').map((entry) => entry.id),
  };
}

/**
 * The process that renders the main frame of the page, as the browser names it when a trace of that page starts (the
 * browser process answers this also while the page does not); null when it names none. Of the trace only this number is
 * taken.
 */
async function rendererOf(session) {
  let pid = null;
  let complete;
  const ended = new Promise((resolve) => (complete = resolve));
  const data = (payload) => {
    for (const event of payload.value ?? []) {
      if (event.name !== 'TracingStartedInBrowser') continue;
      const main = (event.args?.data?.frames ?? []).find((frame) => frame.isOutermostMainFrame && !frame.parent);
      if (Number.isInteger(main?.processId)) pid = main.processId;
    }
  };
  const done = () => complete(true);
  session.on('Tracing.dataCollected', data);
  session.on('Tracing.tracingComplete', done);
  const traceConfig = { includedCategories: ['disabled-by-default-devtools.timeline'] };
  const started = await within(session.send('Tracing.start', { traceConfig, transferMode: 'ReportEvents' }), 5000);
  // The trace ends only after it has started.
  const stopped = started.error ? started : await within(session.send('Tracing.end'), 5000);
  if (!stopped.error) await within(ended, 15_000);
  session.off('Tracing.dataCollected', data);
  session.off('Tracing.tracingComplete', done);
  return pid;
}

/**
 * Why the process `pid` may not be stopped by the native debugger, one of fixed texts; null when it may: a renderer the
 * page's browser lists, below the process of that browser, which this process started.
 */
function rendererRefusal(pid, { browser, renderers }) {
  if (!Number.isInteger(pid)) return 'the browser named no renderer of the page';
  if (!Number.isInteger(browser) || !descendsFrom(browser, process.pid)) return 'the browser is none of this process';
  if (!renderers.includes(pid) || !descendsFrom(pid, browser)) return 'the process is no renderer of the browser';
  try {
    const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    return args.some((arg) => /(^|\s)--type=renderer(\s|$)/.test(arg)) ? null : 'the process is no renderer';
  } catch {
    return 'the process is gone';
  }
}

/** CPU time of each of these processes and its threads over `ms`: ticks are 1/100 s, 100 in a second is one core. */
async function cpuSample(pids, ms) {
  const before = new Map(pids.map((pid) => [pid, { stat: statOf(`/proc/${pid}/stat`), threads: threadsOf(pid) }]));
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

/**
 * The output of gdb's `bt` as it may be written: of a thread its numbers, of a frame its number and the symbol of the
 * browser's own program; never an argument, a value, an address or a file. A frame without such a symbol is `??`.
 */
function nativeFrames(text) {
  const lines = [];
  for (const line of String(text).split('\n')) {
    const thread = /^Thread (\d+) \(.*?LWP (\d+)/.exec(line);
    if (thread) lines.push(`Thread ${thread[1]} (LWP ${thread[2]})`);
    const frame = /^#(\d+)\s+(?:0x[0-9a-f]+ in )?(.*)$/.exec(line);
    if (!frame) continue;
    // The name ends where its parameters or its arguments begin.
    const name = frame[2]
      .replace(/\(anonymous namespace\)/g, '{anonymous}')
      .split('(')[0]
      .trim();
    lines.push(`#${frame[1]} ${/^[A-Za-z_{~][\w:~<>{}*&, ]*$/.test(name) ? name : '??'}`);
  }
  return lines.slice(0, 400);
}

/** The native stack of a process rendererRefusal let pass, and the kernel's view of its threads (names and numbers). */
function nativeOf(pid) {
  const native = { pid };
  try {
    const args = ['-nx', '-p', String(pid), '-batch', '-ex', 'set print frame-arguments none'];
    native.stack = nativeFrames(
      execFileSync('gdb', [...args, '-ex', 'thread apply all bt 30'], {
        timeout: 60_000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch (error) {
    native.stack_error = error?.code === 'ENOENT' ? 'gdb is not installed' : 'gdb failed';
  }
  const read = (tid, file) => {
    try {
      return fs.readFileSync(`/proc/${pid}/task/${tid}/${file}`, 'utf8').trim();
    } catch {
      return ''; // not readable here
    }
  };
  native.threads = [...threadsOf(pid)].map(([tid, stat]) => ({
    tid: Number(tid),
    comm: stat.comm,
    state: stat.state,
    // The number of the system call; the arguments behind it are values.
    syscall: /^(\d+|running)\b/.exec(read(tid, 'syscall'))?.[1] ?? null,
    wchan: /^\w+$/.exec(read(tid, 'wchan'))?.[0] ?? null,
    kernel: [...read(tid, 'stack').matchAll(/^\[<[0-9a-f]+>\] ([\w.]+)/gm)].slice(0, 12).map((found) => found[1]),
  }));
  return native;
}

/** Writes the proof of a silent page. `watch` (watchPage) holds the evidence's probe, its scripts and a session. */
async function proofOf(page, watch, silentMs) {
  proofs += 1;
  counts.hangs += 1;
  const { evidence, knows } = rules();
  const { tracing, probe, recorder } = await watch;
  const proof = {
    time: new Date().toISOString(),
    process: process.pid,
    url: evidence.evidenceUrl(page.url(), knows),
    silent_ms: silentMs,
  };
  const before = await processesOf(() => openBrowserOf(page));
  proof.cpu_first_second = await cpuSample(before.renderers, 1000);
  proof.javascript = {
    debugger: process.env.HANG_NO_DEBUGGER ? 'off' : 'on',
    main_thread: await probe.mainThread(),
    document_waiting: probe.documentWaiting(knows),
    stacks: await probe.stacks(knows.app, recorder.scripts, 5, 5000),
  };
  proof.cpu_after_stacks = await cpuSample(before.renderers, 1000);
  proof.page_renderer = tracing ? await rendererOf(tracing) : null;
  fs.mkdirSync(HANG_DIR, { recursive: true });
  const file = path.join(HANG_DIR, `hang-${Date.now()}-${process.pid}.json`);
  const write = () => fs.writeFileSync(file, JSON.stringify(proof, null, 1));
  // Written after each step: the native stack stops this process for as long as the debugger needs, and the process of
  // a failed test ends without a last word.
  write();
  const refusal = rendererRefusal(proof.page_renderer, await processesOf(() => openBrowserOf(page)));
  proof.native = refusal === null ? nativeOf(proof.page_renderer) : { refused: refusal };
  write();
  proof.answers_after = (await within(page.evaluate('1'), 3000)).error === undefined;
  write();
}

/**
 * With HANG_PROBE=1 (variants.sh): asks every watched page each CHECK_MS two ways, through Playwright (`page.evaluate`,
 * 3 s) and directly through the DevTools session (`Runtime.evaluate`, 2 s), and once the page is 5 s old stops its
 * script once (`Debugger.pause`, 2 s) for its stack. One file per page in HANG_DIR (probe-<process>-<n>.json): the
 * reduced address of the page at each question, both answers, and the stack. A stop on an idle page comes with the next
 * script that runs, which is usually this watch's own question (`[other script]:1:1`).
 */
async function probePage(page, watch) {
  const born = Date.now();
  const rows = [];
  let stack = null;
  const { evidence, knows } = rules();
  const { probe, recorder } = await watch;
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
    const row = { age, url: evidence.evidenceUrl(page.url(), knows) };
    const [playwright, direct] = await Promise.all([within(page.evaluate('1'), 3000), probe.mainThread(2000)]);
    row.playwright = playwright.error ?? 'answered';
    row.direct = direct;
    rows.push(row);
    write(page.isClosed());
    if (age >= 5000 && !stack && !page.isClosed()) {
      const [frames] = await probe.stacks(knows.app, recorder.scripts, 1, 2000);
      stack = { age, stopped: frames !== null, ...(frames ? { frames: frames.slice(0, 12) } : {}) };
      write(page.isClosed());
    }
  }
  write(true);
}

/** The browsers that took their first trace (watchPage). */
const traced = new WeakSet();

/** Opens a DevTools session of the page's browser; set by install. */
let openBrowserOf = () => Promise.reject(new Error('not installed'));

/** A session whose debugger stays off: this one command is answered here and not sent, every other one passes. */
function withoutDebugger(session) {
  return {
    on: (event, listener) => session.on(event, listener),
    send: (method, params) => (method === 'Debugger.enable' ? Promise.resolve({}) : session.send(method, params)),
  };
}

/** Watches a page until it closes; resolves once the watch is set. `open` opens a DevTools session of the page. */
function watchPage(page, open) {
  counts.pages += 1;
  // The debugger is enabled with the page: a page whose script loops answers Debugger.pause only when it was enabled
  // before (pause-busy.mjs: enabled before, the pause answers within milliseconds; enabled in the loop, never).
  // HANG_NO_DEBUGGER=1 leaves the page without a debugger and changes nothing else: this watch opens the same sessions
  // and the guard's probe keeps its own, only neither enables the debugger (install). The proof then has no stack.
  const { evidence } = rules();
  const probe = new evidence.PageProbe();
  // A stop this watch did not ask for is the guard's to resume or to keep (it stops the run's wallet page on purpose).
  probe.keepPauses();
  const recorder = evidence.watchNavigations(page);
  const watch = Promise.resolve()
    .then(open)
    .then((session) => probe.start(process.env.HANG_NO_DEBUGGER ? withoutDebugger(session) : session))
    // A session of its own for rendererOf, so the trace shares none with the questions to the page. The first trace of a
    // browser starts its tracing service, which takes many seconds beside a looping page, and a trace that hangs refuses
    // every later one: it is taken here, while the page is still blank (newPage waits for it, install).
    .then(open)
    .then(async (tracing) => {
      const browser = page.context().browser();
      if (browser && !traced.has(browser)) {
        traced.add(browser);
        await rendererOf(tracing);
      }
      return { tracing, probe, recorder };
    })
    .catch(() => ({ tracing: undefined, probe, recorder }));
  if (process.env.HANG_PROBE && HANG_DIR) void probePage(page, watch).catch(() => undefined);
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
      if (proofs < MAX_PROOFS) await proofOf(page, watch, Date.now() - started).catch(() => undefined);
      await Promise.race([answer, page.waitForEvent('close').catch(() => undefined)]);
    }
  })();
  return watch;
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
  standInRun();
  const client = (file) => require(path.join(coreDirectory, 'lib/client', file));
  const { BrowserContext } = client('browserContext.js');
  const { Browser } = client('browser.js');
  const newPage = BrowserContext.prototype.newPage;
  const newCDPSession = BrowserContext.prototype.newCDPSession;
  const newBrowserCDPSession = Browser.prototype.newBrowserCDPSession;
  openBrowserOf = async (page) => newBrowserCDPSession.call(page.context().browser());
  BrowserContext.prototype.newPage = async function (...args) {
    const page = await newPage.apply(this, args);
    await watchPage(page, () => newCDPSession.call(this, page));
    return page;
  };
  if (process.env.HANG_NO_DEBUGGER) {
    // The guard opens a session with every page for its own evidence (PageProbe) and enables the debugger there. This
    // session stays, only this one command of it is answered here and not sent. Every later session of the page, such
    // as the one the guard stops the run's wallet page with, is left alone.
    const { CDPSession } = client('cdpSession.js');
    const send = CDPSession.prototype.send;
    const followed = new WeakSet();
    const probes = new WeakSet();
    BrowserContext.prototype.newCDPSession = async function (page) {
      const first = !followed.has(page);
      followed.add(page);
      const session = await newCDPSession.call(this, page);
      if (first) probes.add(session);
      return session;
    };
    CDPSession.prototype.send = function (method, ...args) {
      if (method === 'Debugger.enable' && probes.delete(this)) return Promise.resolve({});
      return send.call(this, method, ...args);
    };
  }
  countsTimer = setInterval(writeCounts, 5000);
  countsTimer.unref();
  process.on('exit', writeCounts);
}

module.exports = { install, nativeFrames, rendererRefusal };
