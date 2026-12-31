jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: { formatAmount: (value: number) => value.toFixed(2) },
}));

import {
  amountInput,
  BTC_DECIMALS,
  quotableAmount,
  sellRate,
  sellRateQuote,
  shortIban,
} from '../components/home/wallet-sell/wallet-sell-texts';

const translate = (_key: string, text: string, values?: Record<string, string | number>) =>
  Object.entries(values ?? {}).reduce((out, [name, value]) => out.split(`{{${name}}}`).join(String(value)), text);

describe('the amount of a sale', () => {
  it.each([
    ['0.001', '0.001'],
    ['0,001', '0.001'],
    ['12', '12'],
    ['.5', '.5'],
    ['', ''],
    ['0.12345678', '0.12345678'],
  ])('takes %p as %p', (typed, shown) => {
    expect(amountInput('9', typed)).toBe(shown);
  });

  it.each(['-1', '+1', "1'000", '1 000', '1.000.000', '1,000.5', '0.123456789', 'abc', '1e5'])(
    'refuses %p and keeps what it had',
    (typed) => {
      expect(amountInput('0.002', typed)).toBe('0.002');
    },
  );

  it('takes no more decimals than the asset has, and never more than a quote carries', () => {
    expect(amountInput('1', '1.123456', 6)).toBe('1.123456');
    expect(amountInput('1', '1.1234567', 6)).toBe('1');
    expect(amountInput('1', '1,', 0)).toBe('1.');
    expect(amountInput('1', '0.123456789', 18)).toBe('1');
  });

  it('quotes only an amount above zero, with at most the decimals of bitcoin', () => {
    expect(BTC_DECIMALS).toBe(8);
    expect(quotableAmount('0.001')).toBe(0.001);
    expect(quotableAmount('1.')).toBe(1);
    expect(quotableAmount('')).toBeUndefined();
    expect(quotableAmount('.')).toBeUndefined();
    expect(quotableAmount('0')).toBeUndefined();
    expect(quotableAmount('0,1')).toBeUndefined();
    expect(quotableAmount('0.123456789')).toBeUndefined();
  });

  // A quote carries the amount as a JavaScript number: a text it would change never becomes another, larger sale.
  it('refuses an amount a number would round, and takes the longest one it carries', () => {
    expect(Number('999999999.99999999')).toBe(1000000000);
    for (const lossy of ['999999999.99999999', '9007199254740993', '9'.repeat(400)]) {
      expect(quotableAmount(lossy)).toBeUndefined();
      expect(amountInput('999999999', lossy)).toBe('999999999');
    }
    expect(amountInput('9', '9999999.99999999')).toBe('9999999.99999999');
    expect(quotableAmount('9999999.99999999')).toBe(9999999.99999999);
    expect(quotableAmount('.00000001')).toBe(1e-8);
    expect(amountInput('9', ',')).toBe('.');
  });
});

describe('the rate of a sale', () => {
  const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.86, bank: 0, network: 0.61, total: 1.47, platform: 0 };
  const order = {
    exchangeRate: 1 / 86420.5,
    feesTarget: FEES,
    currency: { name: 'CHF' },
    asset: { name: 'BTC', blockchain: 'Bitcoin' },
  };

  it('is one unit of the asset in the payout currency, with the fees in it', () => {
    expect(sellRate(order)).toBeCloseTo(86420.5, 6);
    const quote = sellRateQuote(order as never, translate);
    expect(quote.rate).toBe('1 BTC = 86420.50 CHF');
    // The fees and their total stand only in the details, in the payout currency.
    expect(quote.rows.map((row) => row.label)).toEqual([
      'DFX fee',
      'Platform fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
    expect(quote.rows.find((row) => row.total)).toMatchObject({ label: 'Total fee', value: '1.47 CHF' });
    // A sale pays out to a bank account: no Layer 2 hint.
    expect(quote.hint).toBeUndefined();
    expect(quote.disclaimer).toMatch(/^This exchange rate is not guaranteed\./);
    expect(quote.disclaimerShort).toBe('Rate not guaranteed, it applies on receipt at DFX.');
  });
});

describe('a short IBAN', () => {
  it('keeps country, check digits and the last four characters', () => {
    expect(shortIban('CH93 0076 2011 6238 5295 7')).toBe('CH93 … 2957');
  });
});
