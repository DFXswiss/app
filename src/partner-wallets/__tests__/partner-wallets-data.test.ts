import type { PaymentSummary } from '@dfx.swiss/react';
import { LOCALES } from '../copy';
import { barPercent, formatMoney, formatNumber, hasDisplayData } from '../data';

function summary(transactions = 0): PaymentSummary {
  return {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-12-02T00:00:00.000Z',
    currency: 'CHF',
    granularity: 'day',
    volume: '0.00',
    transactions,
    averageVolume: '0.00',
    incompleteAmounts: 0,
    assets: [],
    fiats: [],
    blockchains: [],
    paymentMethods: [],
    buckets: [],
  };
}

describe('Partner Wallets dashboard data helpers', () => {
  it('formats API decimal strings only for display', () => {
    expect(formatNumber(1234, LOCALES.de)).toMatch(/^1[’']234$/);
    const deExpectations = [
      ['90071992547409.93', /^90([’'])071\1(?:992)\1(?:547)\1(?:409)\.93 CHF$/],
      ['1234.00', /^1[’']234\.00 CHF$/],
      ['1.239', /^1\.239 CHF$/],
      ['-0.50', /^-0\.50 CHF$/],
      ['-1234.5', /^-1[’']234\.50 CHF$/],
      ['0', /^0\.00 CHF$/],
    ] as const;
    const expectations = [
      [
        LOCALES.en,
        [
          ['90071992547409.93', '90,071,992,547,409.93 CHF'],
          ['1234.00', '1,234.00 CHF'],
          ['1.239', '1.239 CHF'],
          ['-0.50', '-0.50 CHF'],
          ['-1234.5', '-1,234.50 CHF'],
          ['0', '0.00 CHF'],
        ],
      ],
      [
        LOCALES.fr,
        [
          ['90071992547409.93', '90\u202f071\u202f992\u202f547\u202f409,93 CHF'],
          ['1234.00', '1\u202f234,00 CHF'],
          ['1.239', '1,239 CHF'],
          ['-0.50', '-0,50 CHF'],
          ['-1234.5', '-1\u202f234,50 CHF'],
          ['0', '0,00 CHF'],
        ],
      ],
      [
        LOCALES.it,
        [
          ['90071992547409.93', '90.071.992.547.409,93 CHF'],
          ['1234.00', '1234,00 CHF'],
          ['1.239', '1,239 CHF'],
          ['-0.50', '-0,50 CHF'],
          ['-1234.5', '-1234,50 CHF'],
          ['0', '0,00 CHF'],
        ],
      ],
    ] as const;
    for (const [value, expected] of deExpectations) {
      expect(formatMoney(value, 'CHF', LOCALES.de)).toMatch(expected);
    }
    for (const [locale, cases] of expectations) {
      for (const [value, expected] of cases) expect(formatMoney(value, 'CHF', locale)).toBe(expected);
    }
    const decimalSeparators = [
      [LOCALES.de, '.'],
      [LOCALES.en, '.'],
      [LOCALES.fr, ','],
      [LOCALES.it, ','],
    ] as const;
    for (const [locale, decimalSeparator] of decimalSeparators) {
      const smallMoney = formatMoney('1234.00', 'CHF', locale);
      const largeMoney = formatMoney('90071992547409.93', 'CHF', locale);
      expect([
        smallMoney.slice(0, smallMoney.indexOf(decimalSeparator)),
        largeMoney.slice(0, largeMoney.indexOf(decimalSeparator)),
      ]).toEqual([formatNumber(1234, locale), formatNumber(90071992547409, locale)]);
    }
    expect(formatMoney('+0001.239', 'CHF', LOCALES.en)).toBe('+1.239 CHF');
    expect(() => formatMoney('not-a-decimal', 'CHF', LOCALES.en)).toThrow('Invalid decimal money value');
  });

  it('uses the API transaction count to distinguish empty periods', () => {
    expect(hasDisplayData(summary())).toBe(false);
    expect(hasDisplayData(summary(1))).toBe(true);
  });

  it('converts decimal strings only to size rendering bars', () => {
    expect(barPercent('-1.00', ['10.00'])).toBe(0);
    expect(barPercent('1.00', ['0.00'])).toBe(0);
    expect(barPercent('5.00', ['5.00', '10.00', '0.00'])).toBe(50);
    expect(barPercent('10.00', ['5.00', '10.00'])).toBe(100);
  });
});
