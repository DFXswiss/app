// A station of the Full-Stack test for Lightning that the tests can stop and start: this supervisor is the main
// process of the station's container and runs the station's own command as its child. Its control port (never
// reachable for the browser) stops the child for real (SIGTERM, or SIGKILL at once) and starts it again, in the same
// container, on the same volumes and addresses. Peers of a stopped station get a refused connection, as for a
// process that died. It follows the pattern of the wallet-link outage switch: the tests container has no Docker.
//
//   GET /health                   200 while the supervisor runs
//   GET /station                  {name, running, pid, starts, stops, lastExit, env}
//   PUT /station {"running": false, "signal"?: "SIGTERM" | "SIGKILL"}   stops the child and answers once it ended
//   PUT /station {"running": true, "env"?: {NAME: "value"}}             starts it; `env` replaces the overrides of
//                                                                        the names in STATION_ENV_ALLOW (a
//                                                                        comma-separated list) for this start and
//                                                                        the following ones, {} removes them
//
// When the child ends by itself the supervisor ends with its exit code, so the container's restart policy and
// health behave as without the supervisor. The harness runs its tests one at a time, and a test that stops a
// station starts it again in a `finally`.
import { spawn } from 'node:child_process';
import http from 'node:http';

const CONTROL_PORT = Number(process.env.STATION_CONTROL_PORT ?? 3998);
const NAME = process.env.STATION_NAME ?? 'station';
const ENV_ALLOW = new Set((process.env.STATION_ENV_ALLOW ?? '').split(',').filter(Boolean));
const STOP_GRACE_MS = Number(process.env.STATION_STOP_GRACE_MS ?? 10_000);
// A command that starts processes of its own in the background (the operator's entrypoint starts its FROST signer
// and the operator and waits for both) runs in a process group of its own, and a stop ends the whole group: ending
// only the shell would leave the operator running with its port.
const PROCESS_GROUP = process.env.STATION_PROCESS_GROUP === '1';

function send(target, signal) {
  if (PROCESS_GROUP) {
    try {
      process.kill(-target.pid, signal);
    } catch {
      // The group has ended already.
    }
    return;
  }
  target.kill(signal);
}
const command = process.argv.slice(2);
if (command.length === 0) {
  console.error('station: no command');
  process.exit(2);
}

let child;
let asked = false; // the control port asked for the stop that is running
let ending = false; // the container is being stopped
let envOverrides = {};
const counts = { starts: 0, stops: 0 };
let lastExit = null;
let exited = Promise.resolve();

function start() {
  counts.starts += 1;
  asked = false;
  const started = spawn(command[0], command.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, ...envOverrides },
    detached: PROCESS_GROUP,
  });
  child = started;
  exited = new Promise((resolve) => {
    started.on('exit', (code, signal) => {
      lastExit = { code, signal, at: new Date().toISOString() };
      if (child === started) child = undefined;
      resolve();
      if (ending) process.exit(0);
      if (!asked) process.exit(code ?? 1);
    });
    started.on('error', (error) => {
      console.error(`station ${NAME}: ${error.message}`);
      process.exit(127);
    });
  });
}

async function stop(signal) {
  if (!child) return;
  counts.stops += 1;
  asked = true;
  const stopping = child;
  send(stopping, signal);
  const timer = setTimeout(() => send(stopping, 'SIGKILL'), STOP_GRACE_MS);
  await exited;
  clearTimeout(timer);
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    ending = true;
    if (!child) process.exit(0);
    send(child, signal);
    setTimeout(() => process.exit(0), STOP_GRACE_MS).unref();
  });
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const state = () => ({
  name: NAME,
  running: child !== undefined,
  pid: child?.pid ?? null,
  ...counts,
  lastExit,
  env: envOverrides,
});

// One change at a time: a start that arrives while a stop is running waits for it.
let queue = Promise.resolve();

http
  .createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://station').pathname;
    if (req.method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/station') return json(res, 200, state());
    if (req.method === 'PUT' && path === '/station') {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return json(res, 400, { error: 'body must be JSON' });
      }
      if (typeof body?.running !== 'boolean') return json(res, 400, { error: 'running must be true or false' });
      const signal = body.signal ?? 'SIGTERM';
      if (signal !== 'SIGTERM' && signal !== 'SIGKILL') return json(res, 400, { error: 'signal: SIGTERM or SIGKILL' });
      if (body.env !== undefined) {
        const entries = body.env && typeof body.env === 'object' ? Object.entries(body.env) : undefined;
        if (!entries || !entries.every(([name, value]) => ENV_ALLOW.has(name) && typeof value === 'string')) {
          return json(res, 400, { error: `env: only strings for ${[...ENV_ALLOW].join(', ') || 'no name'}` });
        }
        if (!body.running) return json(res, 400, { error: 'env is given with running: true' });
      }
      queue = queue.then(async () => {
        if (body.running) {
          if (body.env !== undefined) envOverrides = body.env;
          if (!child) start();
        } else {
          await stop(signal);
        }
      });
      await queue;
      return json(res, 200, state());
    }
    json(res, 404, { error: 'not found' });
  })
  .listen(CONTROL_PORT, '0.0.0.0');

start();
