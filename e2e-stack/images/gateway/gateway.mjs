// The DFX API host of the harness, in the role front-api has in the deployed environments: the browser calls
// one origin, `/v1/wallet` and everything below it goes to wallet-api, every other path to the DFX API. Like
// front-api, it passes the upstream response through unchanged and adds no CORS headers of its own, so the CORS
// answer the browser sees on `/v1/wallet/*` is wallet-api's (wallet-api README, "Browser access (CORS)").
//
// Outage switch (control port only, never the browser port): `PUT /wallet-api {"reachable": false}` points the
// wallet route at a port where nothing listens, so the connection is refused for real and the browser gets the
// answer a forwarding host gives for an unreachable upstream (502). `{"reachable": true}` restores it. The DFX
// API route is never switched. The harness runs its tests one at a time (playwright.config.ts, workers: 1), so a
// test that switches the route off cannot disturb another one; it switches it back in a `finally`.
import http from 'node:http';
import net from 'node:net';

const LISTEN_PORT = Number(process.env.GATEWAY_PORT ?? 3000);
const CONTROL_PORT = Number(process.env.GATEWAY_CONTROL_PORT ?? 3999);
const API = new URL(process.env.GATEWAY_API_UPSTREAM ?? 'http://api:3000');
const WALLET_API = new URL(process.env.GATEWAY_WALLET_API_UPSTREAM ?? 'http://wallet-api:3000');
// Nothing listens here (port 9, discard, is not served in this container): a refused connection.
const UNREACHABLE = new URL('http://127.0.0.1:9');

// One upstream connection per request, as the plain TCP forwarder before it: no reused socket that the upstream
// closed in the meantime can turn a request into a 502.
const AGENT = new http.Agent({ keepAlive: false });

let walletApiReachable = true;
const counts = { wallet: 0, api: 0, refused: 0 };

export function isWalletPath(rawUrl) {
  const path = new URL(rawUrl ?? '/', 'http://gateway').pathname;
  return path === '/v1/wallet' || path.startsWith('/v1/wallet/');
}

function upstreamFor(rawUrl) {
  if (!isWalletPath(rawUrl)) {
    counts.api += 1;
    return API;
  }
  counts.wallet += 1;
  return walletApiReachable ? WALLET_API : UNREACHABLE;
}

function forwardedFor(req) {
  const previous = req.headers['x-forwarded-for'];
  const address = req.socket.remoteAddress ?? '';
  return previous ? `${previous}, ${address}` : address;
}

function badGateway(res) {
  counts.refused += 1;
  if (res.headersSent) return res.destroy();
  const body = '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>';
  res.writeHead(502, { 'content-type': 'text/html', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const upstream = upstreamFor(req.url);
  const proxied = http.request(
    {
      hostname: upstream.hostname,
      port: upstream.port || 80,
      agent: AGENT,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, 'x-forwarded-for': forwardedFor(req), 'x-forwarded-proto': 'http' },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
      answer.pipe(res);
    },
  );
  proxied.on('error', () => badGateway(res));
  req.pipe(proxied);
});

// WebSocket and other upgrades go through as raw TCP after the request head, so the tests container's socat
// forwarder in front of the gateway keeps carrying them as it did when it pointed at the API directly.
server.on('upgrade', (req, socket, head) => {
  const upstream = upstreamFor(req.url);
  const target = net.connect(Number(upstream.port || 80), upstream.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let index = 0; index < req.rawHeaders.length; index += 2) {
      lines.push(`${req.rawHeaders[index]}: ${req.rawHeaders[index + 1]}`);
    }
    target.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) target.write(head);
    target.pipe(socket);
    socket.pipe(target);
  });
  target.on('error', () => socket.destroy());
  socket.on('error', () => target.destroy());
});

server.listen(LISTEN_PORT, '0.0.0.0');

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
    const path = new URL(req.url ?? '/', 'http://gateway').pathname;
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
