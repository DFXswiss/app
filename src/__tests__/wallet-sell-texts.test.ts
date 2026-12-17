jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: { formatAmount: (value: number) => value.toFixed(2) },
}));

import { FeatureFlags } from '../config/feature-flags';
import { defaultBankAccount } from '../util/bank-account-choice';
import { walletSellFlowOn } from '../components/home/wallet-sell/wallet-sell-switch';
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
    expect(quote.totalFee).toBe('Total fee 1.47 CHF');
    expect(quote.rows.map((row) => row.label)).toEqual([
      'DFX fee',
      'Platform fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
    expect(quote.hint).toBe('Use Lightning as a Layer 2 solution to benefit from lower transaction fees');
  });
});

describe('a short IBAN', () => {
  it('keeps country, check digits and the last four characters', () => {
    expect(shortIban('CH93 0076 2011 6238 5295 7')).toBe('CH93 … 2957');
  });
});

describe('the switch walletSellFlow', () => {
  const original = FeatureFlags.walletSellFlow;
  afterEach(() => {
    FeatureFlags.walletSellFlow = original;
    delete window.__dfxWalletSellFlowOff;
  });

  it('follows the switch, and only a development or test build switches it off at runtime', () => {
    FeatureFlags.walletSellFlow = false;
    expect(walletSellFlowOn('development', 'dev')).toBe(false);
    FeatureFlags.walletSellFlow = true;
    expect(walletSellFlowOn('production', 'prd')).toBe(true);
    window.__dfxWalletSellFlowOff = true;
    expect(walletSellFlowOn('production', 'prd')).toBe(true);
    expect(walletSellFlowOn('production', 'test')).toBe(false);
    expect(walletSellFlowOn('development', 'dev')).toBe(false);
    expect(walletSellFlowOn()).toBe(false);
  });
});

describe('the bank account a payout form chooses', () => {
  const A = { id: 1, iban: 'CH01', default: false };
  const B = { id: 2, iban: 'CH02', default: true };
  const find = (list: { iban: string }[], iban: string) => list.find((item) => item.iban === iban);

  it("takes the link's own account, else the default, else the only one, else none", () => {
    expect(defaultBankAccount([A, B] as never[], 'CH01', find as never)).toBe(A);
    expect(defaultBankAccount([A, B] as never[], 'CH99', find as never)).toBe(B);
    expect(defaultBankAccount([A] as never[], undefined, find as never)).toBe(A);
    expect(defaultBankAccount([A, { ...A, id: 3 }] as never[], undefined, find as never)).toBeUndefined();
  });
});
