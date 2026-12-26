// Stand-in for the price source of the wallet-api sync service (CoinGecko behind DFXswiss/pricing-proxy).
//
// The sync service asks two paths, the same ones it asks the price proxy on PRD (wallet-api
// docs/sync-service.md, "Prices"):
//   GET /coingecko/api/v3/simple/price?ids=bitcoin&vs_currencies=chf,eur,usd&include_last_updated_at=true
//   GET /coingecko/api/v3/coins/bitcoin/market_chart?vs_currency=<chf|eur|usd>&days=<n|max>
// Nothing else is served. The answers are fixed and deterministic, so a test can assert the fiat values the
// wallet shows. The control port (not the price port) switches the answer between every response form the
// sync service handles: a valid answer, a malformed one (it stores nothing), an HTTP error and a rate limit
// (CoinGecko's 429), for every request or only for the price series of some lengths. Requests carry no customer data; this server keeps only counters.
import http from 'node:http';

const PRICE_PORT = Number(process.env.PRICE_MOCK_PORT ?? 8080);
const CONTROL_PORT = Number(process.env.PRICE_MOCK_CONTROL_PORT ?? 8081);

// The BTC price per currency the wallet values its balance with. Placeholder values, not market data.
export const PRICES = Object.freeze({ chf: 72514.31, eur: 77810.2, usd: 90233.5 });

const MODES = ['ok', 'malformed', 'error', 'rate-limited'];
let mode = 'ok';
// The answer of `market_chart` per `days` value, where it differs from `mode`.
let historyModes = {};
const counts = { quote: 0, history: 0, other: 0 };

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function failByMode(res, mode) {
  if (mode === 'error') {
    json(res, 500, { error: 'internal error' });
    return true;
  }
  if (mode === 'rate-limited') {
    json(res, 429, { status: { error_code: 429, error_message: "You've exceeded the Rate Limit." } });
    return true;
  }
  return false;
}

function quote(url, res) {
  counts.quote += 1;
  if (failByMode(res, mode)) return;
  if (mode === 'malformed') return json(res, 200, { bitcoin: { chf: 'not a number' } });
  if (url.searchParams.get('ids') !== 'bitcoin') return json(res, 200, {});
  const currencies = (url.searchParams.get('vs_currencies') ?? '').split(',').filter((c) => c in PRICES);
  const bitcoin = Object.fromEntries(currencies.map((c) => [c, PRICES[c]]));
  if (url.searchParams.get('include_last_updated_at') === 'true') bitcoin.last_updated_at = Math.floor(Date.now() / 1000);
  json(res, 200, { bitcoin });
}

// A smooth series around the fixed price, newest point now: [[unix ms, price], ...], oldest first, with CoinGecko's
// spacing: 5 minutes for one day, an hour up to 90 days, a day beyond.
function series(currency, days) {
  const base = PRICES[currency];
  const now = Date.now();
  const length = days === 'max' ? 3650 : Math.max(Number(days), 1);
  const stepMs = length === 1 ? 300_000 : length <= 90 ? 3_600_000 : 86_400_000;
  const points = (length * 86_400_000) / stepMs + 1;
  const prices = [];
  for (let index = 0; index < points; index += 1) {
    const time = now - (points - 1 - index) * stepMs;
    const factor = index === points - 1 ? 1 : 1 + 0.02 * Math.sin(index / 5);
    prices.push([time, Math.round(base * factor * 100) / 100]);
  }
  return prices;
}

function history(url, res) {
  counts.history += 1;
  const currency = url.searchParams.get('vs_currency');
  const days = url.searchParams.get('days') ?? '';
  const historyMode = historyModes[days] ?? mode;
  if (failByMode(res, historyMode)) return;
  if (historyMode === 'malformed') return json(res, 200, { prices: [['x', 1]] });
  if (!(currency in PRICES) || !/^(?:max|[1-9][0-9]{0,4})$/.test(days)) {
    return json(res, 400, { error: 'invalid vs_currency or days' });
  }
  json(res, 200, { prices: series(currency, days), market_caps: [], total_volumes: [] });
}

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://price-mock');
    if (req.method === 'GET' && url.pathname === '/coingecko/api/v3/simple/price') return quote(url, res);
    if (req.method === 'GET' && url.pathname === '/coingecko/api/v3/coins/bitcoin/market_chart') return history(url, res);
    counts.other += 1;
    json(res, 404, { error: 'not found' });
  })
  .listen(PRICE_PORT, '0.0.0.0');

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

// Control: GET /health, GET /state, PUT /mode {"mode": "ok" | "malformed" | "error" | "rate-limited"},
// PUT /history-modes {"<days>": <mode>, ...} (replaces the earlier ones; {} removes them).
http
  .createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://price-mock');
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && url.pathname === '/state') return json(res, 200, { mode, historyModes, counts, prices: PRICES });
    if (req.method === 'PUT' && url.pathname === '/mode') {
      let next;
      try {
        next = JSON.parse(await readBody(req)).mode;
      } catch {
        return json(res, 400, { error: 'body must be JSON' });
      }
      if (!MODES.includes(next)) return json(res, 400, { error: `mode must be one of ${MODES.join(', ')}` });
      mode = next;
      return json(res, 200, { mode });
    }
    if (req.method === 'PUT' && url.pathname === '/history-modes') {
      let next;
      try {
        next = Object.entries(JSON.parse(await readBody(req)));
      } catch {
        return json(res, 400, { error: 'body must be a JSON object' });
      }
      if (!next.every(([, value]) => MODES.includes(value))) {
        return json(res, 400, { error: `mode must be one of ${MODES.join(', ')}` });
      }
      historyModes = Object.fromEntries(next);
      return json(res, 200, { historyModes });
    }
    json(res, 404, { error: 'not found' });
  })
  .listen(CONTROL_PORT, '0.0.0.0');
