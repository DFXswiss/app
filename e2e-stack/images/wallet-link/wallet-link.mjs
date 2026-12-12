// The link between front-api and wallet-api in the harness: front-api's WALLET_API_URL points here, and every
// request is passed to wallet-api unchanged. It exists for one test only: the outage switch.
//
// Outage switch (control port only, never reachable for the browser): `PUT /wallet-api {"reachable": false}`
// points the link at a port where nothing listens, so front-api's connection to wallet-api is refused for real
// and the browser gets front-api's own answer for an unreachable wallet-api. `{"reachable": true}` restores it.
// The harness runs its tests one at a time within a shard (playwright.config.ts, workers: 1), so a test that
// switches the link off cannot disturb another one; it switches it back in a `finally`.
import http from 'node:http';

const LISTEN_PORT = Number(process.env.WALLET_LINK_PORT ?? 3000);
const CONTROL_PORT = Number(process.env.WALLET_LINK_CONTROL_PORT ?? 3999);
const WALLET_API = new URL(process.env.WALLET_LINK_UPSTREAM ?? 'http://wallet-api:3000');
// Nothing listens here (port 9, discard, is not served in this container): a refused connection.
const UNREACHABLE = new URL('http://127.0.0.1:9');

// One upstream connection per request: no reused socket that the upstream closed in the meantime can turn a
// request into a refused one.
const AGENT = new http.Agent({ keepAlive: false });

let walletApiReachable = true;
const counts = { forwarded: 0, refused: 0 };

function refused(res) {
  counts.refused += 1;
  // The client (front-api) sees a reset connection, as for an upstream that is down.
  res.socket?.destroy();
}

http
  .createServer((req, res) => {
    const upstream = walletApiReachable ? WALLET_API : UNREACHABLE;
    if (walletApiReachable) counts.forwarded += 1;
    const proxied = http.request(
      {
        hostname: upstream.hostname,
        port: upstream.port || 80,
        agent: AGENT,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(res);
      },
    );
    proxied.on('error', () => refused(res));
    req.pipe(proxied);
  })
  .listen(LISTEN_PORT, '0.0.0.0');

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

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

// Control: GET /health, GET /wallet-api, PUT /wallet-api {"reachable": boolean}.
http
  .createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://wallet-link').pathname;
    if (req.method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/wallet-api') return json(res, 200, { reachable: walletApiReachable, counts });
    if (req.method === 'PUT' && path === '/wallet-api') {
      let reachable;
      try {
        reachable = JSON.parse(await readBody(req)).reachable;
      } catch {
        return json(res, 400, { error: 'body must be JSON' });
      }
      if (typeof reachable !== 'boolean') return json(res, 400, { error: 'reachable must be true or false' });
      walletApiReachable = reachable;
      return json(res, 200, { reachable });
    }
    json(res, 404, { error: 'not found' });
  })
  .listen(CONTROL_PORT, '0.0.0.0');
