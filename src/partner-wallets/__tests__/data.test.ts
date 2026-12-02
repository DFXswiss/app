import {
  barPercent,
  chfFactor,
  convertBuckets,
  convertValue,
  eurFactor,
  formatDate,
  formatMoney,
  formatNumber,
  hasDisplayData,
  usableRate,
} from '../data';
import type { PartnerSnapshot, ReferenceRate } from '../types';

const rate: ReferenceRate = { date: '2026-12-01', CHF: 0.8, USD: 1.2, source: 'ecb' };

function emptySnapshot(): PartnerSnapshot {
  return {
    from: '2026-11-03',
    to: '2026-12-02',
    volume: 0,
    transactions: 0,
    activeUsers: 0,
    averageVolume: 0,
    newUsers: 0,
    assets: [],
    fiat: [],
    blockchains: [],
    paymentMethods: [],
    referral: { volume: 0, earned: 0, paid: 0, open: 0 },
    buckets: [],
  };
}

describe('partner dashboard data helpers', () => {
  it('converts CHF-denominated values into every supported currency', () => {
    expect(usableRate(rate)).toBe(true);
    expect(usableRate(null)).toBe(false);
    expect(chfFactor('CHF', null)).toBe(1);
    expect(chfFactor('EUR', rate)).toBe(1.25);
    expect(chfFactor('USD', rate)).toBeCloseTo(1.5);
    expect(chfFactor('EUR', null)).toBeNull();
    expect(chfFactor('USD', { ...rate, USD: 0 })).toBeNull();
    expect(chfFactor('USD', { ...rate, CHF: Number.NaN })).toBeNull();
  });

  it('converts EUR-denominated referral values into every supported currency', () => {
    expect(eurFactor('EUR', null)).toBe(1);
    expect(eurFactor('CHF', rate)).toBe(0.8);
    expect(eurFactor('USD', rate)).toBe(1.2);
    expect(eurFactor('CHF', null)).toBeNull();
    expect(eurFactor('CHF', { ...rate, CHF: -1 })).toBeNull();
  });

  it('preserves withheld values and converts every bucket volume field', () => {
    expect(convertValue(null, 2)).toBeNull();
    expect(convertValue(5, null)).toBeNull();
    expect(convertValue(5, 2)).toBe(10);
    expect(
      convertBuckets(
        [
          {
            from: '2026-12-01',
            to: '2026-12-02',
            suppressed: true,
            volume: { buy: 1, sell: 2, swap: null, total: 3 },
            transactions: { buy: 4, sell: 5, swap: 6, total: 15 },
          },
          { from: '2026-12-02', to: '2026-12-03', volume: null, transactions: null },
        ],
        2,
      ),
    ).toEqual([
      {
        from: '2026-12-01',
        to: '2026-12-02',
        suppressed: true,
        volume: { buy: 2, sell: 4, swap: null, total: 6 },
        transactions: { buy: 4, sell: 5, swap: 6, total: 15 },
      },
      { from: '2026-12-02', to: '2026-12-03', volume: null, transactions: null },
    ]);
  });

  it('formats numbers, money and dates without hiding unavailable input', () => {
    expect(formatNumber(null, 'de-CH', 'Zurückgehalten')).toBe('Zurückgehalten');
    expect(formatNumber(1234.5, 'de-CH', '—', 2, 2)).toMatch(/^1[’']234\.50$/);
    expect(formatMoney(null, 'CHF', 'de-CH', 'Zurückgehalten', 0)).toBe('Zurückgehalten');
    expect(formatMoney(1234.5, 'CHF', 'de-CH', '—', 2)).toMatch(/^1[’']234\.50 CHF$/);
    expect(formatDate('2026-12-01', 'de-CH')).toBe('1.12.2026');
    expect(formatDate('not-a-date', 'de-CH')).toBe('not-a-date');
  });

  it('distinguishes empty, withheld and populated snapshots', () => {
    const empty = emptySnapshot();
    expect(hasDisplayData(empty)).toBe(false);
    expect(hasDisplayData({ ...empty, volume: null })).toBe(true);
    expect(hasDisplayData({ ...empty, assets: [{ key: 'BTC', volume: 0, transactions: 0 }] })).toBe(true);
    expect(hasDisplayData({ ...empty, volume: 1 })).toBe(true);
  });

  it('scales bars against the largest visible value', () => {
    expect(barPercent(null, [10])).toBe(0);
    expect(barPercent(-1, [10])).toBe(0);
    expect(barPercent(1, [null, 0])).toBe(0);
    expect(barPercent(5, [5, 10, null])).toBe(50);
    expect(barPercent(10, [5, 10])).toBe(100);
  });
});
