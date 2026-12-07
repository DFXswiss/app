import {
  Blockchain,
  CryptoPaymentMethod,
  FiatPaymentMethod,
  TransactionState,
  TransactionType,
  type ClientPayment,
} from '@dfx.swiss/react';
import { aggregatePayments, isSafeFiatSum, paymentRange } from '../aggregate';
import { formatNumber } from '../data';
import type { Currency, Granularity } from '../types';

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', CARDANO: 'Cardano', ETHEREUM: 'Ethereum', SOLANA: 'Solana' },
  CryptoPaymentMethod: { CRYPTO: 'Crypto' },
  FiatPaymentMethod: { BANK: 'Bank', CARD: 'Card', INSTANT: 'Instant' },
  TransactionState: { COMPLETED: 'Completed', FAILED: 'Failed' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
}));

// Deliberately exercises an API value unknown to the current payment-method enum.
const syntheticPaymentMethod = 'SyntheticMethod' as unknown as NonNullable<ClientPayment['outputPaymentMethod']>;
const syntheticPaymentType = 'SyntheticType' as unknown as ClientPayment['type'];

function payment(partial: Partial<ClientPayment>): ClientPayment {
  return {
    id: 1,
    dfxReference: 1,
    type: TransactionType.BUY,
    state: TransactionState.COMPLETED,
    date: new Date('2026-03-01T10:00:00.000Z'),
    inputAmount: 100,
    inputAsset: 'CHF',
    inputPaymentMethod: FiatPaymentMethod.BANK,
    outputAmount: 1,
    outputAsset: 'BTC',
    outputBlockchain: Blockchain.BITCOIN,
    outputPaymentMethod: CryptoPaymentMethod.CRYPTO,
    sourceAccount: 'synthetic-source',
    targetAccount: '0xCustomerA',
    ...partial,
  } as ClientPayment;
}

const now = new Date('2026-03-01T12:34:56.000Z');

function aggregate(payments: ClientPayment[], currency: Currency = 'CHF', granularity: Granularity = 'day') {
  const { from, to } = paymentRange(now, 30);
  return aggregatePayments(payments, { from, to, granularity, currency });
}

describe('aggregatePayments', () => {
  it('creates UTC day, ISO-week and calendar-month buckets including empty and clipped buckets', () => {
    expect(paymentRange(now, 30)).toEqual({
      from: new Date('2026-01-31T00:00:00.000Z'),
      to: now,
    });

    const range = paymentRange(now, 30);
    const day = aggregatePayments([], { ...range, granularity: 'day', currency: 'CHF' });
    expect(day.from).toBe('2026-01-31T00:00:00.000Z');
    expect(day.to).toBe(now.toISOString());
    expect(day.buckets).toHaveLength(30);
    expect(day.buckets.slice(0, 2).map(({ from }) => from)).toEqual([
      '2026-01-31T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
    ]);
    expect(day.buckets.at(-1)?.from).toBe('2026-03-01T00:00:00.000Z');
    expect(day.buckets.at(-1)?.to).toBe(now.toISOString());
    expect(day.buckets.every(({ transactions }) => transactions.total === 0)).toBe(true);

    const week = aggregatePayments([], { ...range, granularity: 'week', currency: 'CHF' });
    expect(week.buckets).toHaveLength(5);
    expect(week.buckets[0].from).toBe('2026-01-31T00:00:00.000Z');
    expect(week.buckets[0].to).toBe('2026-02-01T23:59:59.999Z');
    expect(week.buckets[1].from).toBe('2026-02-02T00:00:00.000Z');

    const month = aggregatePayments([], { ...range, granularity: 'month', currency: 'CHF' });
    expect(month.buckets).toHaveLength(3);
    expect(month.buckets[0]).toMatchObject({
      from: '2026-01-31T00:00:00.000Z',
      to: '2026-01-31T23:59:59.999Z',
    });
    expect(month.buckets[1].from).toBe('2026-02-01T00:00:00.000Z');
    expect(month.buckets[2].from).toBe('2026-03-01T00:00:00.000Z');
  });

  it('counts completed payments, selects exact Buy/Sell money and treats swaps as amount-free', () => {
    const payments = [
      payment({ id: 1, inputAmount: 100 }),
      payment({
        id: 2,
        inputAmount: 200,
        inputAsset: 'EUR',
        inputPaymentMethod: FiatPaymentMethod.INSTANT,
        outputAsset: 'ETH',
        outputBlockchain: Blockchain.ETHEREUM,
      }),
      payment({
        id: 3,
        type: TransactionType.SELL,
        inputAmount: 0.1,
        inputAsset: 'BTC',
        inputBlockchain: Blockchain.BITCOIN,
        inputPaymentMethod: CryptoPaymentMethod.CRYPTO,
        outputAmount: 50,
        outputAsset: 'CHF',
        outputPaymentMethod: FiatPaymentMethod.CARD,
      }),
      payment({
        id: 4,
        type: TransactionType.SELL,
        inputAsset: 'SOL',
        inputBlockchain: Blockchain.SOLANA,
        outputAmount: 300,
        outputAsset: 'USD',
        outputPaymentMethod: syntheticPaymentMethod,
      }),
      payment({
        id: 5,
        type: TransactionType.SWAP,
        inputAsset: 'BTC',
        inputBlockchain: Blockchain.BITCOIN,
      }),
      payment({ id: 6, state: TransactionState.FAILED, inputAmount: 9999 }),
      payment({ id: 7, date: new Date('2026-01-01T00:00:00.000Z'), inputAmount: 9999 }),
    ];

    const chf = aggregate(payments);
    expect(chf).toMatchObject({ volume: 150, transactions: 5, averageVolume: 75 });
    expect(chf.buckets.at(-1)?.volume).toEqual({ buy: 100, sell: 50, total: 150 });
    expect(chf.buckets.at(-1)?.transactions).toEqual({ buy: 2, sell: 2, swap: 1, total: 5 });

    const eur = aggregate(payments, 'EUR');
    expect(eur).toMatchObject({ volume: 200, transactions: 5, averageVolume: 200 });
    expect(eur.buckets.at(-1)?.volume).toEqual({ buy: 200, sell: 0, total: 200 });
  });

  it('builds and sorts every breakdown while keeping fiat money in its own currency', () => {
    const snapshot = aggregate([
      payment({ id: 1, inputAmount: 100, targetAccount: '' }),
      payment({
        id: 2,
        inputAmount: 200,
        inputAsset: 'EUR',
        inputPaymentMethod: FiatPaymentMethod.INSTANT,
        outputAsset: 'ETH',
        outputBlockchain: Blockchain.ETHEREUM,
      }),
      payment({
        id: 3,
        type: TransactionType.SELL,
        inputAsset: 'BTC',
        inputBlockchain: Blockchain.BITCOIN,
        outputAmount: 50,
        outputAsset: 'CHF',
        outputPaymentMethod: FiatPaymentMethod.CARD,
      }),
      payment({
        id: 4,
        type: TransactionType.SELL,
        inputAsset: 'SOL',
        inputBlockchain: Blockchain.SOLANA,
        outputAmount: 300,
        outputAsset: 'USD',
        outputPaymentMethod: syntheticPaymentMethod,
      }),
      payment({ id: 5, type: TransactionType.SWAP, inputAsset: 'BTC', inputBlockchain: Blockchain.BITCOIN }),
      payment({
        id: 6,
        inputAmount: 10,
        inputAsset: 'GBP',
        inputPaymentMethod: CryptoPaymentMethod.CRYPTO,
        outputAsset: 'ADA',
        outputBlockchain: Blockchain.CARDANO,
      }),
    ]);

    expect(snapshot.assets).toEqual([
      { key: 'BTC (Bitcoin)', volume: 150, transactions: 3 },
      { key: 'ADA (Cardano)', volume: 0, transactions: 1 },
      { key: 'ETH (Ethereum)', volume: 0, transactions: 1 },
      { key: 'SOL (Solana)', volume: 0, transactions: 1 },
    ]);
    expect(snapshot.blockchains).toEqual([
      { key: 'Bitcoin', volume: 150, transactions: 3 },
      { key: 'Cardano', volume: 0, transactions: 1 },
      { key: 'Ethereum', volume: 0, transactions: 1 },
      { key: 'Solana', volume: 0, transactions: 1 },
    ]);
    expect(snapshot.paymentMethods).toEqual([
      { key: 'bank-transfer', volume: 100, transactions: 1 },
      { key: 'card', volume: 50, transactions: 1 },
      { key: 'on-chain', volume: 0, transactions: 2 },
      { key: 'instant-transfer', volume: 0, transactions: 1 },
      { key: 'SyntheticMethod', volume: 0, transactions: 1 },
    ]);
    expect(snapshot.fiat).toEqual([
      { key: 'CHF', volume: 150, transactions: 2, currency: 'CHF' },
      { key: 'EUR', volume: 200, transactions: 1, currency: 'EUR' },
      { key: 'GBP', volume: 10, transactions: 1, currency: 'GBP' },
      { key: 'USD', volume: 300, transactions: 1, currency: 'USD' },
    ]);
  });

  it('uses zero average when no Buy or Sell contributes money and keeps unknown/missing labels safe', () => {
    const snapshot = aggregate([
      payment({ id: 1, type: TransactionType.SWAP, inputAsset: '', inputBlockchain: undefined }),
      payment({ id: 2, inputAsset: 'EUR', inputPaymentMethod: undefined, outputBlockchain: undefined }),
      payment({ id: 3, type: syntheticPaymentType, sourceAccount: 'ignored', targetAccount: 'ignored' }),
    ]);
    expect(snapshot.averageVolume).toBe(0);
    expect(snapshot.volume).toBe(0);
    expect(snapshot.transactions).toBe(3);
    expect(snapshot.assets).toEqual([{ key: 'BTC', volume: 0, transactions: 1 }]);
    expect(snapshot.paymentMethods).toEqual([{ key: 'on-chain', volume: 0, transactions: 1 }]);
  });

  it('adds decimal amounts and cent-sized payment sets exactly before converting the result to numbers', () => {
    const decimal = aggregate([payment({ id: 1, inputAmount: 0.1 }), payment({ id: 2, inputAmount: 0.2 })]);
    expect(decimal.volume).toBe(0.3);
    expect(decimal.averageVolume).toBe(0.15);
    expect(decimal.buckets.at(-1)?.volume.total).toBe(0.3);
    expect(decimal.assets[0].volume).toBe(0.3);
    expect(decimal.fiat[0].volume).toBe(0.3);
    expect(decimal.blockchains[0].volume).toBe(0.3);
    expect(decimal.paymentMethods[0].volume).toBe(0.3);

    const cents = aggregate(Array.from({ length: 1001 }, (_, index) => payment({ id: index + 1, inputAmount: 0.01 })));
    expect(cents.volume).toBe(10.01);
    expect(cents.buckets.at(-1)?.volume.total).toBe(10.01);

    expect(aggregate([payment({ inputAmount: 10_000_000_000_000 })]).volume).toBe(10_000_000_000_000);
    expect(aggregate([payment({ inputAmount: Number.POSITIVE_INFINITY })]).volume).toBe(0);
  });

  it('accepts and formats every cent through the safe fiat limit exactly', () => {
    const limitCents = BigInt(10) ** BigInt(15);
    const firstCents = limitCents - BigInt(1000);

    for (let cents = firstCents; cents <= limitCents; cents += BigInt(1)) {
      const value = Number(cents) / 100;
      const exactDecimal = `${(cents / BigInt(100)).toLocaleString('en-US')}.${(cents % BigInt(100))
        .toString()
        .padStart(2, '0')}`;

      expect(isSafeFiatSum([value])).toBe(true);
      expect(formatNumber(aggregate([payment({ inputAmount: value })]).volume, 'en-US', 2, 2)).toBe(exactDecimal);
    }

    expect(isSafeFiatSum([10_000_000_000_000])).toBe(true);
    expect(isSafeFiatSum([10_000_000_000_000.01])).toBe(false);
    expect(isSafeFiatSum([10_000_000_000_000, 0.01])).toBe(false);
  });

  it('rounds exact totals and averages to cents before converting them to numbers', () => {
    const roundedTotal = aggregate([payment({ id: 1, inputAmount: 0.005 }), payment({ id: 2, inputAmount: 0 })]);
    expect(roundedTotal.volume).toBe(0.01);
    expect(roundedTotal.averageVolume).toBe(0);
    expect(roundedTotal.buckets.at(-1)?.volume.total).toBe(0.01);

    const roundedAverage = aggregate([payment({ id: 1, inputAmount: 0.01 }), payment({ id: 2, inputAmount: 0.02 })]);
    expect(roundedAverage.volume).toBe(0.03);
    expect(roundedAverage.averageVolume).toBe(0.02);

    expect(aggregate([payment({ inputAmount: -0.005 })]).volume).toBe(-0.01);
  });
});
