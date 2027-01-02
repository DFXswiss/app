import type { Page } from '@playwright/test';

// The answers of wallet-api for the details page of an asset (/wallet/asset/:asset), shaped as docs/asset-prices.md of
// DFXswiss/wallet-api describes them:
// GET wallet/assets/:asset/price, .../price/history and .../position, and the registry GET wallet/assets with the asset
// keys. Placeholder values, not real prices. They do not prove a real wallet-api answer;
// e2e-stack/specs/passkey-asset-details.spec.ts covers those.

// `known`: a market price, the chart and a position on two networks. `stale`: the same, not current any more, simulated
// and of a test coin. `unknown`: an asset without a price source, with an amount and no value. `syncing`: nothing is
// synchronized yet. `unserved`: a wallet-api that serves the price but not the position (404 of a missing route).
// `fail`: every read answers 500. `positionFails`: the position alone does. `signedOut`: every read answers 401, the
// wallet session has ended. `missing`: wallet-api does not list the asset. `hold` leaves every read open.
export type AssetFixture =
  'known' | 'stale' | 'unknown' | 'syncing' | 'unserved' | 'fail' | 'positionFails' | 'signedOut' | 'missing' | 'hold';

export const ASSET_SOURCE_TIME = '2026-11-28T08:30:00.000Z';

const PRICES: Record<string, number> = { chf: 80000, eur: 85000, usd: 95000 };

const BTC = {
  id: 'Bitcoin:BTC',
  asset: 'BTC',
  network: 'Bitcoin',
  family: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  decimals: 8,
  type: 'native',
  contractAddress: null,
  send: true,
  receive: true,
  sortOrder: 1,
};

const REGISTRY = {
  networks: [
    { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
    { id: 'Spark', name: 'Spark', family: 'spark', testnet: false },
  ],
  assets: [BTC, { ...BTC, id: 'Spark:BTC', network: 'Spark', family: 'spark', sortOrder: 2 }],
  updatedAt: '2026-11-28T00:00:00.000Z',
};

const STATE = {
  known: 'known',
  unserved: 'known',
  positionFails: 'known',
  stale: 'stale',
  unknown: 'unknown',
  syncing: 'unknown',
} as const;
const REASON = { unknown: 'no_source', syncing: 'not_synced' } as const;

type Answered = keyof typeof STATE;

function marks(fixture: Answered) {
  return { simulated: fixture === 'stale', testValue: fixture === 'stale' };
}

function priceState(fixture: Answered) {
  const known = STATE[fixture] !== 'unknown';
  return {
    state: STATE[fixture],
    reason: fixture in REASON ? REASON[fixture as keyof typeof REASON] : null,
    // Only an asset without a price source has none: a price that is not synchronized yet names where it will come from.
    source: fixture === 'unknown' ? null : 'market',
    sourceTime: known ? ASSET_SOURCE_TIME : null,
  };
}

function priceAnswer(asset: string, fixture: Answered) {
  const known = STATE[fixture] !== 'unknown';
  return {
    asset,
    ...priceState(fixture),
    chf: known ? PRICES.chf : null,
    eur: known ? PRICES.eur : null,
    usd: known ? PRICES.usd : null,
    contractPrice: null,
    syncedAt: known ? ASSET_SOURCE_TIME : null,
    ...marks(fixture),
  };
}

function historyAnswer(asset: string, url: URL, fixture: Answered) {
  const currency = url.searchParams.get('currency') ?? 'chf';
  const period = url.searchParams.get('period') ?? '1w';
  const { state, reason, source } = priceState(fixture);
  const points =
    state === 'unknown'
      ? []
      : [0.94, 0.96, 0.93, 0.97, 0.985, 1].map((factor, index) => ({
          time: 1764288000 - (5 - index) * 86400,
          price: Math.round(PRICES[currency] * factor * 100) / 100,
        }));
  // The points reach back six days: over a month and a year wallet-api marks the change as one over a part of the
  // period. `all` is the whole history, however short, so its change is always one over the whole period.
  const change =
    points.length === 0
      ? null
      : {
          absolute: 0.06 * PRICES[currency],
          percent: 6.38,
          from: points[0].time,
          to: points[5].time,
          wholePeriod: !['1m', '1y'].includes(period),
        };
  return { asset, currency, period, state, reason, source, points, change, ...marks(fixture) };
}

function positionAnswer(asset: string, url: URL, fixture: Answered) {
  const currency = url.searchParams.get('currency') ?? 'chf';
  const unit = PRICES[currency];
  const amounts = fixture !== 'syncing';
  const values = STATE[fixture] !== 'unknown';
  const state = fixture === 'syncing' ? 'syncing' : fixture === 'stale' ? 'stale' : 'synced';
  const part = (network: string, amount: string, value: number, share: number) => ({
    network,
    amount: amounts ? amount : null,
    decimals: 8,
    value: values ? value : null,
    share: amounts ? share : null,
    state,
  });
  return {
    asset,
    currency,
    state,
    decimals: 8,
    amount: amounts ? '2000000' : null,
    value: values ? unit * 0.02 : null,
    networks: [part('Bitcoin', '1500000', unit * 0.015, 75), part('Spark', '500000', unit * 0.005, 25)],
    price: { ...priceState(fixture), price: values ? unit : null, change: null },
    syncedAt: amounts ? ASSET_SOURCE_TIME : null,
    ...marks(fixture),
  };
}

function answer(asset: string, call: string, url: URL, fixture: Exclude<AssetFixture, 'hold'>) {
  if (fixture === 'fail' || (fixture === 'positionFails' && call === 'position')) {
    return { status: 500, body: { statusCode: 500, message: 'Internal server error' } };
  }
  if (fixture === 'signedOut') {
    return { status: 401, body: { statusCode: 401, code: 'SessionRequired', message: 'SessionRequired' } };
  }
  if (fixture === 'missing') {
    return { status: 404, body: { statusCode: 404, code: 'AssetNotFound', message: 'AssetNotFound' } };
  }
  if (call === 'price') return { status: 200, body: priceAnswer(asset, fixture) };
  if (call === 'price/history') return { status: 200, body: historyAnswer(asset, url, fixture) };
  if (fixture === 'unserved') {
    return { status: 404, body: { statusCode: 404, message: `Cannot GET ${url.pathname}`, error: 'Not Found' } };
  }
  return { status: 200, body: positionAnswer(asset, url, fixture) };
}

// From now on, answers the routes of an asset with `fixture` (a later route wins over the desk routes).
export async function installAssetRoutes(page: Page, fixture: AssetFixture): Promise<void> {
  await page.route(/\/v1\/wallet\/assets(\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const [, asset, call] = /\/wallet\/assets\/([^/]+)\/(price|price\/history|position)$/.exec(url.pathname) ?? [];
    if (route.request().method() !== 'GET') return route.fallback();
    if (!asset) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(REGISTRY) });
    }
    if (fixture === 'hold') return;
    const { status, body } = answer(decodeURIComponent(asset), call, url, fixture);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

// From now on, answers the reloads of the prices and of the balances (POST and GET wallet/prices/reload and
// wallet/balances/reload), which the desk routes leave unserved (404: the page then says nothing about a comparison).
// `running`: both comparisons are accepted and have not ended. `fail`: neither could be asked for (500).
export async function installReloadRoutes(page: Page, reloads: 'running' | 'fail'): Promise<void> {
  await page.route(/\/v1\/wallet\/(prices|balances)\/reload$/, async (route) => {
    const [status, body] =
      reloads === 'fail'
        ? [500, { statusCode: 500, message: 'Internal server error' }]
        : [route.request().method() === 'POST' ? 202 : 200, { requestedAt: ASSET_SOURCE_TIME, doneAt: null }];
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
}
