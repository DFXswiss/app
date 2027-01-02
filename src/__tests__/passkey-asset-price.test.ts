import type { WalletAssetPrice, WalletAssetRegistry } from '@dfx.swiss/react';
import {
  assetNames,
  assetReadFailure,
  formatChange,
  formatPercent,
  formatPointDate,
  formatPrice,
  priceIn,
  PRICE_NOT_IN_CURRENCY,
  priceReason,
} from '../components/home/wallet/passkey-asset-price';

const price: WalletAssetPrice = {
  asset: 'BTC',
  state: 'known',
  reason: null,
  source: 'market',
  chf: 72514.31,
  eur: 77810.2,
  usd: null,
  contractPrice: null,
  sourceTime: '2026-12-29T10:00:00.000Z',
  syncedAt: '2026-12-29T10:01:00.000Z',
  simulated: false,
  testValue: false,
};

describe('passkey asset price', () => {
  it('reads the price of the display currency and keeps an unknown one null', () => {
    expect(priceIn(price, 'CHF')).toBe(72514.31);
    expect(priceIn(price, 'EUR')).toBe(77810.2);
    expect(priceIn(price, 'USD')).toBeNull();
  });

  it('tells an unknown asset, a missing or switched-off route, an ended session and any other failure apart', () => {
    expect(assetReadFailure({ statusCode: 404, code: 'AssetNotFound' })).toBe('unknown-asset');
    expect(assetReadFailure({ statusCode: 404, message: 'Cannot GET /v1/wallet/assets/BTC/position' })).toBe(
      'unavailable',
    );
    expect(assetReadFailure({ statusCode: 403, code: 'WalletFeatureDisabled' })).toBe('unavailable');
    expect(assetReadFailure({ statusCode: 401, code: 'SessionRequired' })).toBe('session');
    expect(assetReadFailure({ statusCode: 401 })).toBe('session');
    expect(assetReadFailure({ statusCode: 403 })).toBe('error');
    expect(assetReadFailure({ statusCode: 500 })).toBe('error');
    expect(assetReadFailure(new TypeError('Failed to fetch'))).toBe('error');
    expect(assetReadFailure(undefined)).toBe('error');
  });

  it('gives every reason its own sentence, and an unknown one the sentence of the currency', () => {
    const reasons = ['no_source', 'not_synced', 'outdated', 'quote_unknown', 'simulated'] as const;
    const texts = reasons.map((reason) => priceReason({ ...price, state: 'unknown', reason }));
    expect(new Set(texts).size).toBe(reasons.length);
    expect(texts).not.toContain(PRICE_NOT_IN_CURRENCY);
    expect(priceReason(price)).toBe(PRICE_NOT_IN_CURRENCY);
    expect(priceReason({ ...price, reason: 'of_tomorrow' as never })).toBe(PRICE_NOT_IN_CURRENCY);
  });

  it('formats a price with two decimals, and one below a unit by its significant digits', () => {
    expect(formatPrice(72514.31, 'CHF', 'en-US')).toBe('CHF 72,514.31');
    expect(formatPrice(1, 'EUR', 'en-US')).toBe('€ 1.00');
    expect(formatPrice(0.5, 'USD', 'en-US')).toBe('$ 0.50');
    expect(formatPrice(0.00001234, 'CHF', 'en-US')).toBe('CHF 0.00001234');
    expect(formatPrice(0, 'CHF', 'en-US')).toBe('CHF 0.00');
  });

  it('formats the change of the price with its sign', () => {
    expect(formatPercent(12.345, 'en-US')).toBe('12.35 %');
    expect(formatChange({ absolute: 70.2, percent: 3.04 }, 'CHF', 'en-US')).toBe('+CHF 70.20 (+3.04 %)');
    expect(formatChange({ absolute: -70.2, percent: -3.04 }, 'CHF', 'en-US')).toBe('−CHF 70.20 (−3.04 %)');
    expect(formatChange({ absolute: 0, percent: 0 }, 'CHF', 'en-US')).toBe('CHF 0.00 (0.00 %)');
  });

  it('formats the day of a chart point from its Unix seconds', () => {
    const noon = new Date(2026, 11, 8, 12);
    expect(formatPointDate(noon.getTime() / 1000, 'en-US')).toBe('Dec 8, 2026');
  });

  it('names the asset and its networks from the registry, else by their keys', () => {
    const registry = {
      networks: [{ id: 'bitcoin', name: 'Bitcoin' }],
      assets: [{ id: 'bitcoin:BTC', asset: 'BTC', name: 'Bitcoin', symbol: 'BTC' }],
    } as unknown as WalletAssetRegistry;
    const names = assetNames('BTC', registry);
    expect([names.name, names.symbol, names.network('bitcoin'), names.network('new')]).toEqual([
      'Bitcoin',
      'BTC',
      'Bitcoin',
      'new',
    ]);
    // The key is case-sensitive; a registry without the key (an older wallet-api) names nothing.
    expect(assetNames('btc', registry).name).toBe('btc');
    const unread = assetNames('test:BTC');
    expect([unread.name, unread.symbol, unread.network('bitcoin')]).toEqual(['test:BTC', 'test:BTC', 'bitcoin']);
  });
});
