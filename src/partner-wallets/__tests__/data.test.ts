import { barPercent, formatMoney, formatNumber, hasDisplayData } from '../data';
import type { PartnerSnapshot } from '../types';

function snapshot(transactions = 0): PartnerSnapshot {
  return {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-12-02T00:00:00.000Z',
    volume: 0,
    transactions,
    activeUsers: 0,
    averageVolume: 0,
    assets: [],
    fiat: [],
    blockchains: [],
    paymentMethods: [],
    buckets: [],
  };
}

describe('partner dashboard data helpers', () => {
  it('formats numbers and exact currency values', () => {
    expect(formatNumber(1234.5, 'de-CH', 2, 2)).toMatch(/^1[’']234\.50$/);
    expect(formatMoney(1234.5, 'CHF', 'de-CH', 2)).toMatch(/^1[’']234\.50 CHF$/);
    expect(formatMoney(0, 'EUR', 'en-US', 0)).toBe('0 EUR');
  });

  it('uses the completed transaction count to distinguish empty periods', () => {
    expect(hasDisplayData(snapshot())).toBe(false);
    expect(hasDisplayData(snapshot(1))).toBe(true);
  });

  it('scales bars against the largest positive value', () => {
    expect(barPercent(-1, [10])).toBe(0);
    expect(barPercent(1, [0])).toBe(0);
    expect(barPercent(5, [5, 10, 0])).toBe(50);
    expect(barPercent(10, [5, 10])).toBe(100);
  });
});
