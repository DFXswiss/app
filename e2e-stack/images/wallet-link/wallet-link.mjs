// The link between front-api and wallet-api in the harness: front-api's WALLET_API_URL points here, and every
// request is passed to wallet-api unchanged. It exists for two switches of single tests.
//
// Outage switch (control port only, never reachable for the browser): `PUT /wallet-api {"reachable": false}`
// points the link at a port where nothing listens, so front-api's connection to wallet-api is refused for real
// and the browser gets front-api's own answer for an unreachable wallet-api. `{"reachable": true}` restores it.
// Upstream switch: `PUT /wallet-api {"upstream": "alternate"}` passes the requests to WALLET_LINK_ALTERNATE instead,
// another wallet-api process with another configuration on the same database (wallet-link-dev:
// wallet-api-dev-unlinked, compose.yml); `{"upstream": "waystone"}` passes them to WALLET_LINK_WAYSTONE (wallet-link-dev:
// wallet-api-dev-waystone, the same image in the shared Waystone mode); `{"upstream": "primary"}` restores it. Both
// fields may come together.
// The harness runs its tests one at a time within a shard (playwright.config.ts, workers: 1), so a test that
// switches the link cannot disturb another one; it switches it back in a `finally`.
import http from 'node:http';

const LISTEN_PORT = Number(process.env.WALLET_LINK_PORT ?? 3000);
const CONTROL_PORT = Number(process.env.WALLET_LINK_CONTROL_PORT ?? 3999);
const WALLET_API = new URL(process.env.WALLET_LINK_UPSTREAM ?? 'http://wallet-api:3000');
const ALTERNATE = process.env.WALLET_LINK_ALTERNATE ? new URL(process.env.WALLET_LINK_ALTERNATE) : undefined;
const WAYSTONE = process.env.WALLET_LINK_WAYSTONE ? new URL(process.env.WALLET_LINK_WAYSTONE) : undefined;
// The named upstreams besides `primary`, and the variable each one needs.
const UPSTREAMS = { alternate: [ALTERNATE, 'WALLET_LINK_ALTERNATE'], waystone: [WAYSTONE, 'WALLET_LINK_WAYSTONE'] };
// Nothing listens here (port 9, discard, is not served in this container): a refused connection.
const UNREACHABLE = new URL('http://127.0.0.1:9');

// One upstream connection per request: no reused socket that the upstream closed in the meantime can turn a
// request into a refused one.
const AGENT = new http.Agent({ keepAlive: false });

let walletApiReachable = true;
let upstreamName = 'primary';
const counts = { forwarded: 0, refused: 0 };

function refused(res) {
  counts.refused += 1;
  // The client (front-api) sees a reset connection, as for an upstream that is down.
  res.socket?.destroy();
}

http
  .createServer((req, res) => {
    const target = upstreamName === 'primary' ? WALLET_API : UPSTREAMS[upstreamName][0];
    const upstream = walletApiReachable ? target : UNREACHABLE;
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

// Control: GET /health, GET /wallet-api,
// PUT /wallet-api {"reachable"?: boolean, "upstream"?: "primary"|"alternate"|"waystone"}.
http
  .createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://wallet-link').pathname;
    if (req.method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/wallet-api') {
      return json(res, 200, { reachable: walletApiReachable, upstream: upstreamName, counts });
    }
    if (req.method === 'PUT' && path === '/wallet-api') {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return json(res, 400, { error: 'body must be JSON' });
      }
      const { reachable, upstream } = body ?? {};
      if (reachable === undefined && upstream === undefined) {
        return json(res, 400, { error: 'reachable or upstream is required' });
      }
      if (reachable !== undefined && typeof reachable !== 'boolean') {
        return json(res, 400, { error: 'reachable must be true or false' });
      }
      // Only these exact strings: no other value (an array, a number, null) is turned into a name.
      if (upstream !== undefined && upstream !== 'primary' && upstream !== 'alternate' && upstream !== 'waystone') {
        return json(res, 400, { error: 'upstream must be primary, alternate or waystone' });
      }
      if ((upstream === 'alternate' || upstream === 'waystone') && !UPSTREAMS[upstream][0]) {
        return json(res, 409, { error: `this link has no ${upstream} upstream (${UPSTREAMS[upstream][1]})` });
      }
      if (reachable !== undefined) walletApiReachable = reachable;
      if (upstream !== undefined) upstreamName = upstream;
      return json(res, 200, { reachable: walletApiReachable, upstream: upstreamName });
    }
    json(res, 404, { error: 'not found' });
  })
  .listen(CONTROL_PORT, '0.0.0.0');
