/**
 * Unit test of the tools that reproduce a page that stops answering (tools/page-freeze). It needs no stack and no
 * browser, and reaches nothing beyond 127.0.0.1, so it runs in the project `coverage-gate` with the light checks. The
 * scripts run for real with `node`. The watch against a real browser: environment-run.spec.ts.
 *
 * Covered: the stand-in serves the files of its build directory and no file outside it, neither by a path to a directory
 * beside it nor by a link; the preload ends a process whose run is not the local stand-in, and switches Playwright's
 * protocol log off; the native debugger is refused every process but a renderer below the browser this process started;
 * of its output only symbols and numbers are kept; and without the debugger only the first session of a page is changed.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import { createServer } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { expect, test } from '@playwright/test';

const TOOLS = path.join(__dirname, '..', 'tools', 'page-freeze');
const SECRET = 'planted-secret-value';

interface Hang {
  nativeFrames(text: string): string[];
  rendererRefusal(pid: unknown, processes: { browser: number | null; renderers: number[] }): string | null;
}
const hang = (): Hang => require(path.join(TOOLS, 'hang.cjs')) as Hang;

function temporary(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'page-freeze-')));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')),
      );
    });
  });
}

/** A GET with the path exactly as written: fetch would resolve it first. */
function get(port: number, rawPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path: rawPath }, (response) => {
      let body = '';
      response.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on('error', reject);
  });
}

test('the stand-in serves its build directory and nothing outside it', async () => {
  const dir = temporary();
  const build = path.join(dir, 'build');
  const beside = path.join(dir, 'build-other');
  fs.mkdirSync(path.join(build, 'static'), { recursive: true });
  fs.mkdirSync(beside);
  fs.writeFileSync(path.join(build, 'index.html'), 'the app');
  fs.writeFileSync(path.join(build, 'static', 'a.txt'), 'a file of the build');
  fs.writeFileSync(path.join(beside, 'b.txt'), SECRET);
  fs.symlinkSync(path.join(beside, 'b.txt'), path.join(build, 'link.txt'));
  fs.symlinkSync(beside, path.join(build, 'static', 'linked'));
  fs.symlinkSync(path.join(build, 'static', 'a.txt'), path.join(build, 'within.txt'));
  const [appPort, apiPort] = [await freePort(), await freePort()];
  const child = spawn(process.execPath, [path.join(TOOLS, 'stand-in.mjs'), build], {
    env: {
      PATH: process.env.PATH ?? '',
      APP_PORT: String(appPort),
      API_PORT: String(apiPort),
      MIN_MS: '0',
      MAX_MS: '1',
    },
    stdio: 'ignore',
  });
  try {
    await expect(async () => expect((await get(appPort, '/')).status).toBe(200)).toPass({ timeout: 10_000 });
    expect(await get(appPort, '/static/a.txt')).toEqual({ status: 200, body: 'a file of the build' });
    expect(await get(appPort, '/within.txt')).toEqual({ status: 200, body: 'a file of the build' });
    // A path of the app, and one that cannot be decoded, get the app's page.
    expect(await get(appPort, '/buy')).toEqual({ status: 200, body: 'the app' });
    expect(await get(appPort, '/%ff')).toEqual({ status: 200, body: 'the app' });
    for (const outside of ['/..%2fbuild-other/b.txt', '/..%2f..%2fb.txt', '/link.txt', '/static/linked/b.txt']) {
      expect(await get(appPort, outside), outside).toEqual({ status: 404, body: 'Not Found' });
    }
  } finally {
    child.kill('SIGKILL');
  }
});

const CONFIG = {
  name: 'stand-in',
  appUrl: 'http://127.0.0.1:3901/',
  apiUrl: 'http://127.0.0.1:3900/',
  allowedRequests: [{ method: 'GET', host: '127.0.0.1:3900', path: '/v1/fiat', why: 'made up' }],
};

/** Runs `script` in a node process with the preload, as freeze.sh starts the runner. */
function preloaded(script: string, environment: string, config: unknown, env: Record<string, string> = {}) {
  const file = path.join(temporary(), 'stand-in.json');
  fs.writeFileSync(file, JSON.stringify(config));
  return spawnSync(process.execPath, ['--require', path.join(TOOLS, 'preload.cjs'), '-e', script], {
    cwd: path.join(__dirname, '..'),
    env: {
      PATH: process.env.PATH ?? '',
      E2E_RUN_ENVIRONMENT: environment,
      E2E_ENVIRONMENT_TEST_CONFIG: file,
      ...env,
    },
    encoding: 'utf8',
  });
}

test('the preload ends a process whose run is not the local stand-in', () => {
  const script = 'process.stdout.write("ran")';
  expect(preloaded(script, 'stand-in', CONFIG)).toMatchObject({ status: 0, stdout: 'ran' });
  const host = `${SECRET}.example`;
  const others: Array<[string, unknown]> = [
    ['dev', CONFIG],
    ['stand-in', { ...CONFIG, name: 'dev' }],
    ['stand-in', { ...CONFIG, appUrl: `https://${host}/` }],
    ['stand-in', { ...CONFIG, apiUrl: `http://${host}/` }],
    ['stand-in', { ...CONFIG, apiUrl: 'http://localhost:3900/' }],
    ['stand-in', { ...CONFIG, allowedRequests: [...CONFIG.allowedRequests, { method: 'GET', host, path: '/' }] }],
    ['stand-in', null],
  ];
  for (const [environment, config] of others) {
    const run = preloaded(script, environment, config);
    expect(run.status, JSON.stringify(config)).not.toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('runs against the local stand-in only');
    expect(run.stderr).not.toContain(SECRET);
  }
});

test("the preload leaves no way to Playwright's protocol log", () => {
  const run = preloaded(
    'process.stdout.write(JSON.stringify([process.env.DEBUG ?? null, process.env.DEBUG_FILE ?? null]))',
    'stand-in',
    CONFIG,
    { PROTOCOL_DIR: os.tmpdir(), DEBUG: 'pw:protocol', DEBUG_FILE: path.join(os.tmpdir(), 'protocol.log') },
  );
  expect(run).toMatchObject({ status: 0, stdout: '[null,null]' });
});

test('without the debugger only the first session of a page is changed, which is the one of the evidence', () => {
  const core = temporary();
  const client = path.join(core, 'lib', 'client');
  fs.mkdirSync(client, { recursive: true });
  fs.writeFileSync(
    path.join(client, 'cdpSession.js'),
    'exports.CDPSession = class { constructor(name) { this.name = name; } async send(method) { sent.push(`${this.name} ${method}`); } };',
  );
  fs.writeFileSync(
    path.join(client, 'browserContext.js'),
    `const { CDPSession } = require('./cdpSession.js'); let n = 0;
     exports.BrowserContext = class { async newPage() {} async newCDPSession() { return new CDPSession(String(n += 1)); } };`,
  );
  fs.writeFileSync(path.join(client, 'browser.js'), 'exports.Browser = class { async newBrowserCDPSession() {} };');
  const script = `
    globalThis.sent = [];
    require(${JSON.stringify(path.join(TOOLS, 'hang.cjs'))}).install(${JSON.stringify(core)});
    const { BrowserContext } = require(${JSON.stringify(path.join(client, 'browserContext.js'))});
    (async () => {
      const context = new BrowserContext();
      const [page, other] = [{}, {}];
      for (const of of [page, page, other]) {
        const session = await context.newCDPSession(of);
        for (const method of ['Debugger.enable', 'Network.enable']) await session.send(method);
      }
      process.stdout.write(sent.join(', '));
    })();`;
  const off = preloaded(script, 'stand-in', CONFIG, { HANG_NO_DEBUGGER: '1' });
  expect(off.stdout, off.stderr).toBe('1 Network.enable, 2 Debugger.enable, 2 Network.enable, 3 Network.enable');
  const on = preloaded(script, 'stand-in', CONFIG);
  expect(on.stdout.match(/Debugger\.enable/g), on.stderr).toHaveLength(3);
});

test('the native debugger is refused every process but a renderer of the browser this process started', async () => {
  test.skip(process.platform !== 'linux', 'the watch reads /proc');
  const idle = 'setInterval(() => {}, 1000)';
  // A process with a child that looks like a renderer, as a browser has one, and such a process that stands alone.
  const start = (): ChildProcess =>
    spawn(
      process.execPath,
      [
        '-e',
        `const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(idle)}, '--', '--type=renderer'], { stdio: 'ignore' });
         process.stdout.write(child.pid + '\\n'); process.on('SIGTERM', () => { child.kill('SIGKILL'); process.exit(0); }); ${idle}`,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
  const rendererBelow = (browser: ChildProcess): Promise<number> =>
    new Promise((resolve) => browser.stdout?.once('data', (chunk: Buffer) => resolve(Number(String(chunk)))));
  const [browser, another] = [start(), start()];
  try {
    const [renderer, foreign] = await Promise.all([rendererBelow(browser), rendererBelow(another)]);
    const own = browser.pid as number;
    const { rendererRefusal } = hang();
    await expect(() => expect(rendererRefusal(renderer, { browser: own, renderers: [renderer] })).toBeNull()).toPass({
      timeout: 10_000,
    });
    const notOurs = 'the process is no renderer of the browser';
    expect(rendererRefusal(foreign, { browser: own, renderers: [renderer] })).toBe(notOurs);
    expect(rendererRefusal(foreign, { browser: own, renderers: [renderer, foreign] })).toBe(notOurs);
    expect(rendererRefusal(own, { browser: own, renderers: [own] })).toBe(notOurs);
    expect(rendererRefusal(renderer, { browser: process.ppid, renderers: [renderer] })).toBe(
      'the browser is none of this process',
    );
    expect(rendererRefusal(null, { browser: own, renderers: [renderer] })).toBe(
      'the browser named no renderer of the page',
    );
  } finally {
    browser.kill('SIGTERM');
    another.kill('SIGTERM');
  }
});

test('of a native stack only the symbols and the numbers are kept', () => {
  const frames = hang().nativeFrames(
    [
      `[New LWP 7] ${SECRET}`,
      `Thread 3 (Thread 0x7f0a (LWP 41) "${SECRET}"):`,
      `#0  0x00007f01 in blink::(anonymous namespace)::Parse (text="${SECRET}", size=12) at ../${SECRET}.cc:4`,
      `#1  v8::internal::Execution::Call(v8::internal::Isolate*, int) (isolate=<optimized out>, n=5)`,
      `#2  0x00007f02 in ?? () from /tmp/${SECRET}.so`,
      `#3  <signal handler called>`,
      `#4  0x00007f03 in "${SECRET}" ()`,
      `        local = "${SECRET}"`,
    ].join('\n'),
  );
  expect(frames).toEqual([
    'Thread 3 (LWP 41)',
    '#0 blink::{anonymous}::Parse',
    '#1 v8::internal::Execution::Call',
    '#2 ??',
    '#3 ??',
    '#4 ??',
  ]);
  expect(frames.join('\n')).not.toContain(SECRET);
});
