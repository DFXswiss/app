'use strict';

/**
 * The Node half of the request guard of a run on dev, stg or prd (playwright.environments.config.ts loads it into
 * the runner and, with `--require`, into every worker, in both before any spec module is evaluated).
 *
 * The test's requests go out only through fixtures/environment.ts, which checks each one against the environment's
 * list in e2e-stack/allowed-requests.json first. This file closes every other way out of the worker process at its
 * lowest level, so a reference a spec saved before the guard loaded, a module it loaded without an import, Node's own
 * fetch and WebSocket, and every client built on them are stopped as well:
 * - a TCP or TLS connection (net.Socket#connect, net.connect, tls.connect: http, https, http2, fetch, WebSocket and
 *   every other client use them),
 * - a UDP socket (dgram), a child process (child_process) and a worker thread (worker_threads, which would start
 *   without this guard),
 * - process.binding, process._linkedBinding and process.dlopen (native handles below net).
 * Two callers pass: the guard's own client (fixtures/environment.ts, through the one `allow` it claims), and
 * Playwright itself, when the code that opens the connection or starts the process is Playwright's (it starts the
 * browser and sends the request fixture's requests, which fixtures/environment.ts has checked before).
 *
 * Every refused attempt throws where it was made and is recorded; fixtures/environment.ts takes the records into the
 * log of the test and fails it, also when the attempt was made at module level, before any test.
 */

const KEY = Symbol.for('dfx.e2e.node-guard');

function install() {
  const net = require('net');
  const tls = require('tls');
  const dgram = require('dgram');
  const childProcess = require('child_process');
  const workerThreads = require('worker_threads');

  const refused = [];
  let allowed = 0;
  let claimed = false;

  /**
   * The file of the first frame of the call that is neither Node's own code nor this file, read from V8's structured
   * call sites under this guard's own formatter. When a spec has made that impossible (a locked
   * Error.prepareStackTrace or stack limit), the answer is no file, so the call counts as the spec's own: refused.
   */
  function callerFile() {
    const prepare = Error.prepareStackTrace;
    const limit = Error.stackTraceLimit;
    const own = (_error, sites) => sites;
    let sites;
    try {
      Error.prepareStackTrace = own;
      Error.stackTraceLimit = 100;
      if (Error.prepareStackTrace !== own) return '';
      const holder = {};
      Error.captureStackTrace(holder, callerFile);
      sites = holder.stack;
    } catch {
      return '';
    } finally {
      try {
        Error.prepareStackTrace = prepare;
        Error.stackTraceLimit = limit;
      } catch {
        // A locked property stays as the spec left it; the answer above is no file then.
      }
    }
    if (!Array.isArray(sites)) return '';
    for (const site of sites) {
      const file = typeof site.getFileName === 'function' ? site.getFileName() || '' : '';
      if (file.startsWith('node:') || file === __filename) continue;
      // A frame without a file (eval, a built-in) as the first caller counts as the spec's own.
      return file;
    }
    return '';
  }

  function fromPlaywright() {
    // playwright-core: the browser and the request fixture; playwright: the runner, which starts the workers.
    return /[\\/]node_modules[\\/]playwright(-core)?[\\/]lib[\\/]/.test(callerFile());
  }

  function check(what, target, joiner = ' to ') {
    if (allowed > 0 || fromPlaywright()) return;
    const text = `${what}${target ? `${joiner}${target}` : ''}`;
    refused.push({ what: text, target: target || null, time: new Date().toISOString() });
    throw new Error(
      `Blocked ${text}: in a run on a real environment only the request guard of fixtures/environment.ts sends ` +
        'requests (e2e-stack/allowed-requests.json).',
    );
  }

  function target(args) {
    const first = args[0];
    if (Array.isArray(first)) return target(first);
    if (first && typeof first === 'object') {
      if (first.path) return String(first.path);
      return `${first.host || first.hostname || 'localhost'}:${first.port ?? ''}`;
    }
    if (typeof first === 'number') return `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${first}`;
    return first === undefined ? '' : String(first);
  }

  const socketConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function connect(...args) {
    check('a network connection', target(args));
    return socketConnect.apply(this, args);
  };
  for (const [module, names] of [
    [net, ['connect', 'createConnection']],
    [tls, ['connect']],
  ]) {
    for (const name of names) {
      const original = module[name];
      module[name] = function guarded(...args) {
        check('a network connection', target(args));
        return original.apply(this, args);
      };
    }
  }

  const createSocket = dgram.createSocket;
  dgram.createSocket = function guarded(...args) {
    check('a UDP socket');
    return createSocket.apply(this, args);
  };

  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = childProcess[name];
    childProcess[name] = function guarded(...args) {
      check('a child process', typeof args[0] === 'string' ? args[0] : '', ': ');
      return original.apply(this, args);
    };
  }

  const Worker = workerThreads.Worker;
  workerThreads.Worker = class GuardedWorker extends Worker {
    constructor(...args) {
      check('a worker thread');
      super(...args);
    }
  };

  for (const name of ['binding', '_linkedBinding', 'dlopen']) {
    const original = process[name];
    if (typeof original !== 'function') continue;
    process[name] = function guarded(...args) {
      check(`process.${name}()`, typeof args[0] === 'string' ? args[0] : '', ': ');
      return original.apply(this, args);
    };
  }

  return {
    /**
     * The guard's own access, handed out once: fixtures/environment.ts claims it when it loads, before any spec code
     * runs; a second claim is refused and recorded.
     */
    claim() {
      if (claimed) {
        check('a second claim of the request guard');
        throw new Error('The request guard is claimed already.');
      }
      claimed = true;
      return {
        allow(work) {
          allowed += 1;
          try {
            return work();
          } finally {
            allowed -= 1;
          }
        },
        drain() {
          return refused.splice(0, refused.length);
        },
      };
    },
  };
}

// Every process of the run holds the guard: the runner, which requires this file from the config before it loads any
// spec file, and every process Playwright forks from it (the test workers and its loader), which get it with
// `--require` through NODE_OPTIONS before their first module.
if (!globalThis[KEY]) {
  Object.defineProperty(globalThis, KEY, { value: install(), enumerable: false, writable: false, configurable: false });
}

module.exports = globalThis[KEY];
