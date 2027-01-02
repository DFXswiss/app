// A local stand-in for the reproduction: the real build of the app as static files and stand-in answers of the API
// paths the app reads at its start (port API_PORT). Loopback only; nothing is passed on anywhere.
//   node stand-in.mjs <build directory>
// The app is served on APP_PORT (plain) and on APP_PORT + 2 (every answer to a request without the cookie sets one, as
// a content delivery network in front of a site does; the API does the same for requests of that origin).
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';

const LOOPBACK = '127.0.0.1';
const BUILD = fs.realpathSync(process.argv[2]);
const APP_PORT = Number(process.env.APP_PORT ?? 3901);
const COOKIE_APP_PORT = APP_PORT + 2;
const API_PORT = Number(process.env.API_PORT ?? 3900);
const MIN_MS = Number(process.env.MIN_MS ?? 12);
const MAX_MS = Number(process.env.MAX_MS ?? 40);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.txt': 'text/plain',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

// VARIANT changes how some requests are answered (variants.sh):
//   hold      /v1/asset, /v1/auth/invite/config and /v1/setting/infoBanner get no answer at all
//   slow      the same three are answered after SLOW_ANSWER_MS
//   chunk404  a lazy script file of the build is answered 404, at most once in REARM_MS
//   document  a document request whose path matches HOLD_DOCUMENT gets no answer at all
const VARIANT = process.env.VARIANT ?? '';
const SLOW_ANSWER_MS = Number(process.env.SLOW_ANSWER_MS ?? 10_000);
const REARM_MS = Number(process.env.REARM_MS ?? 3_000);
const HOLD_DOCUMENT = new RegExp(process.env.HOLD_DOCUMENT ?? '^/sepa/manual$');
const HELD_PATHS = ['/v1/asset', '/v1/auth/invite/config', '/v1/setting/infoBanner'];
const served = { held: 0, slow: 0, chunk404: 0, documents_held: 0 };
let lastChunk404 = 0;
setInterval(() => process.stdout.write(`served ${JSON.stringify(served)}\n`), 10_000).unref();

const delay = () => new Promise((r) => setTimeout(r, MIN_MS + Math.random() * (MAX_MS - MIN_MS)));
const files = new Map();
const read = (file) => {
  if (!files.has(file)) files.set(file, fs.readFileSync(file));
  return files.get(file);
};
const OUTSIDE = Symbol('outside the build');
/**
 * The file of the build at this path, links followed; undefined when there is none, OUTSIDE when the path or a link
 * leads out of the build directory (compared by path segments, so a directory beside it with a longer name is outside).
 */
const buildFile = (pathname) => {
  try {
    const wanted = path.join(BUILD, pathname);
    const inside = (file) => {
      const below = path.relative(BUILD, file);
      return !path.isAbsolute(below) && below.split(path.sep)[0] !== '..';
    };
    if (!inside(wanted)) return OUTSIDE;
    const file = fs.realpathSync(wanted);
    if (!inside(file)) return OUTSIDE;
    return fs.statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
};
const decoded = (pathname) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};
const COOKIE = '__cdn_bm';
const cookieOf = () =>
  `${COOKIE}=${randomBytes(48).toString('base64url')}; path=/; expires=${new Date(Date.now() + 30 * 60_000).toUTCString()}; HttpOnly; SameSite=Lax`;
const hasCookie = (request) => (request.headers.cookie ?? '').includes(`${COOKIE}=`);

// The headers of public/_headers for every path (the report-only policy left out: its reports are no part of this).
const SITE_HEADERS = {
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy': "object-src 'self' blob:; base-uri 'self'; upgrade-insecure-requests",
  'permissions-policy':
    'serial=(), bluetooth=(), midi=(), display-capture=(), browsing-topics=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

const appHandler = (cookies) => async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://x');
  let file = buildFile(decoded(url.pathname));
  const fallback = file === undefined;
  if (fallback) {
    // As public/_redirects: /wallet documents come from wallet.html, every other path from index.html.
    file = (/^\/wallet(\/|$)/.test(url.pathname) ? buildFile('wallet.html') : undefined) ?? buildFile('index.html');
  }
  if (file === undefined || file === OUTSIDE) {
    response.writeHead(404, { ...SITE_HEADERS, 'content-type': 'text/plain' });
    response.end('Not Found');
    return;
  }
  const body = read(file);
  await delay();
  const isStatic = url.pathname.startsWith('/static/');
  if (VARIANT === 'document' && !isStatic && fallback && HOLD_DOCUMENT.test(url.pathname)) {
    served.documents_held += 1;
    return; // no answer: the connection stays open until the client closes it
  }
  if (VARIANT === 'chunk404' && /\.chunk\.js$/.test(url.pathname) && Date.now() - lastChunk404 > REARM_MS) {
    lastChunk404 = Date.now();
    served.chunk404 += 1;
    response.writeHead(404, { ...SITE_HEADERS, 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    response.end('Not Found');
    return;
  }
  const headers = {
    ...SITE_HEADERS,
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': isStatic ? 'public, max-age=31536000' : 'no-cache, must-revalidate',
    etag: `"${body.length}"`,
    server: 'stand-in',
  };
  if (isStatic) headers['access-control-allow-origin'] = '*';
  if (cookies && !hasCookie(request)) headers['set-cookie'] = [cookieOf()];
  response.writeHead(isStatic && fallback ? 404 : 200, headers);
  response.end(request.method === 'HEAD' ? undefined : body);
};

const languages = ['DE', 'EN', 'FR', 'IT'].map((symbol, i) => ({
  id: i + 1,
  symbol,
  name: symbol,
  foreignName: symbol,
  enable: true,
}));
const countries = ['CH', 'DE', 'FR', 'IT', 'AT'].map((symbol, i) => ({
  id: i + 1,
  symbol,
  name: symbol,
  foreignName: symbol,
  locationAllowed: true,
  ibanAllowed: true,
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
  bankAllowed: true,
  cardAllowed: true,
  cryptoAllowed: true,
}));
const fiats = ['CHF', 'EUR', 'USD'].map((name, i) => ({
  id: i + 1,
  name,
  buyable: true,
  sellable: true,
  cardBuyable: true,
  cardSellable: true,
  instantBuyable: true,
  instantSellable: true,
}));
const assets = [
  { id: 1, name: 'BTC', uniqueName: 'Bitcoin/BTC', blockchain: 'Bitcoin' },
  { id: 2, name: 'ETH', uniqueName: 'Ethereum/ETH', blockchain: 'Ethereum' },
].map((asset) => ({
  ...asset,
  description: asset.name,
  type: 'Coin',
  category: 'Public',
  dexName: asset.name,
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: true,
  cardSellable: true,
  instantBuyable: true,
  instantSellable: true,
  sortOrder: asset.id,
}));

const api = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://x');
  const cors = {
    'access-control-allow-origin': request.headers.origin ?? '*',
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': request.headers['access-control-request-headers'] ?? '*',
    'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
    vary: 'Origin',
    server: 'stand-in',
  };
  if ((request.headers.origin ?? '').endsWith(`:${COOKIE_APP_PORT}`) && !hasCookie(request)) {
    cors['set-cookie'] = [cookieOf()];
  }
  await delay();
  if (request.method === 'OPTIONS') {
    response.writeHead(204, cors);
    response.end();
    return;
  }
  const json = (status, value) => {
    response.writeHead(status, { ...cors, 'content-type': 'application/json; charset=utf-8', 'x-front-api': 'hit' });
    response.end(JSON.stringify(value));
  };
  if (request.method !== 'GET') return json(405, { statusCode: 405, message: 'stand-in: reads only' });
  if (HELD_PATHS.includes(url.pathname)) {
    if (VARIANT === 'hold') {
      served.held += 1;
      return; // no answer: the connection stays open until the client closes it
    }
    if (VARIANT === 'slow') {
      served.slow += 1;
      await new Promise((resolve) => setTimeout(resolve, SLOW_ANSWER_MS));
    }
  }
  switch (url.pathname) {
    case '/v1/language':
      return json(200, languages);
    case '/v1/country':
      return json(200, countries);
    case '/v1/fiat':
      return json(200, fiats);
    case '/v1/asset':
      return json(200, assets);
    case '/v1/setting/infoBanner':
      response.writeHead(200, cors);
      response.end();
      return;
    case '/version':
      return json(200, { commit: '0123456789abcdef0123456789abcdef01234567', startedAt: new Date(0).toISOString() });
    default:
      return json(404, { statusCode: 404, message: 'Not Found', error: 'Not Found' });
  }
});

http.createServer(appHandler(false)).listen(APP_PORT, LOOPBACK, () => process.stdout.write(`app on ${APP_PORT}\n`));
http
  .createServer(appHandler(true))
  .listen(COOKIE_APP_PORT, LOOPBACK, () => process.stdout.write(`app with cookies on ${COOKIE_APP_PORT}\n`));
api.listen(API_PORT, LOOPBACK, () => process.stdout.write(`api on ${API_PORT}\n`));
