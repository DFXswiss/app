// The frontend-pages service: the app served as Cloudflare Pages serves it in production, with a deploy a test can
// trigger.
//
// Every build of build-all.sh runs in its own `wrangler pages dev` (the local Pages runtime of the wrangler that the
// deploy workflows use), with this repository's functions/ next to it, so public/_headers, public/_redirects,
// public/_routes.json and functions/[[path]].js answer as in production. Port 80 forwards each request to the build
// that is live at that moment; the control port switches it, which is a deploy for every browser of the stack: the
// same origin answers with the files of the other build from the next request on, the earlier build's files are gone.
//
//   GET  :8099/build          the live build, {"build":"a"}
//   PUT  :8099/build/<name>   makes <name> (a, b, b-broken or off) the live build
//   PUT  :8099/reachable/<bool> false: port 80 ends every connection without an answer (a browser without network)
//   GET  :8099/files/<name>   the main script and every file under /static/ of a build, {"main":…,"statics":[…]}
//   GET  :8099/ready          200 once every build answers its start page
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';

const BUILDS = ['a', 'b', 'b-broken', 'off'];
const FIRST_PORT = 8781;
const COMPATIBILITY_DATE = process.env.PAGES_COMPATIBILITY_DATE ?? '2024-09-23';
const port = (name) => FIRST_PORT + BUILDS.indexOf(name);

let live = 'a';
let reachable = true;

for (const name of BUILDS) {
  // Each wrangler gets a directory of its own for its state, with the functions of this repository next to it.
  const dir = `/srv/run/${name}`;
  mkdirSync(dir, { recursive: true });
  cpSync('/srv/functions', `${dir}/functions`, { recursive: true });
  const child = spawn(
    'wrangler',
    [
      'pages',
      'dev',
      `/builds/${name}`,
      '--ip',
      '127.0.0.1',
      '--port',
      String(port(name)),
      '--inspector-port',
      String(port(name) + 1000),
      '--compatibility-date',
      COMPATIBILITY_DATE,
      '--log-level',
      'warn',
    ],
    { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  child.on('exit', (code, signal) => {
    console.error(`wrangler of build ${name} ended (${code ?? signal})`);
    process.exit(1);
  });
}

function forward(request, response) {
  // Unreachable: every connection ends without an answer, as for a browser without network. Playwright's offline mode
  // does not reach the browser's own update check of a service worker script, this does.
  if (!reachable) {
    request.socket.destroy();
    return;
  }
  const target = http.request(
    {
      host: '127.0.0.1',
      port: port(live),
      method: request.method,
      path: request.url,
      headers: request.headers,
      agent: false,
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
      answer.pipe(response);
    },
  );
  target.on('error', (error) => {
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' });
    response.end(`frontend-pages: build ${live} did not answer: ${error.message}`);
  });
  request.pipe(target);
}

async function answers(name) {
  try {
    const result = await fetch(`http://127.0.0.1:${port(name)}/`, { redirect: 'manual' });
    return result.status === 200;
  } catch {
    return false;
  }
}

// The main script and every file under /static/ of a build, as paths of the origin.
function buildFiles(name) {
  const root = `/builds/${name}`;
  const statics = [];
  const walk = (dir) => {
    for (const entry of readdirSync(`${root}/${dir}`, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else statics.push(`/${path}`);
    }
  };
  walk('static');
  const manifest = JSON.parse(readFileSync(`${root}/asset-manifest.json`, 'utf8'));
  return { main: `/${manifest.files['main.js'].replace(/^\//, '')}`, statics: statics.sort() };
}

function control(request, response) {
  const json = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const switchTo = /^\/build\/([a-z-]+)$/.exec(request.url ?? '');
  if (request.method === 'GET' && request.url === '/build') return json(200, { build: live });
  if (request.method === 'PUT' && switchTo) {
    if (!BUILDS.includes(switchTo[1])) return json(404, { error: `no build ${switchTo[1]}`, builds: BUILDS });
    live = switchTo[1];
    console.log(`live build: ${live}`);
    return json(200, { build: live });
  }
  const reach = /^\/reachable\/(true|false)$/.exec(request.url ?? '');
  if (request.method === 'PUT' && reach) {
    reachable = reach[1] === 'true';
    console.log(`reachable: ${reachable}`);
    return json(200, { reachable });
  }
  const files = /^\/files\/([a-z-]+)$/.exec(request.url ?? '');
  if (request.method === 'GET' && files) {
    if (!BUILDS.includes(files[1])) return json(404, { error: `no build ${files[1]}`, builds: BUILDS });
    return json(200, buildFiles(files[1]));
  }
  if (request.method === 'GET' && request.url === '/ready') {
    return Promise.all(BUILDS.map(answers)).then((ready) =>
      json(ready.every(Boolean) ? 200 : 503, Object.fromEntries(BUILDS.map((name, i) => [name, ready[i]]))),
    );
  }
  return json(404, { error: 'unknown request' });
}

http.createServer(forward).listen(80, '0.0.0.0');
http.createServer(control).listen(8099, '0.0.0.0');
