import {
  Blockchain,
  CryptoPaymentMethod,
  FiatPaymentMethod,
  TransactionState,
  TransactionType,
  type ClientPayment,
} from '@dfx.swiss/react';
import { aggregatePayments, paymentRange } from '../aggregate';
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
const evmCustomer = '0x1234567890abcdef1234567890abcdef12345678';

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
  return aggregatePayments(payments, { period: 30, granularity, currency, now });
}

describe('aggregatePayments', () => {
  it('creates UTC day, ISO-week and calendar-month buckets including empty and clipped buckets', () => {
    expect(paymentRange(now, 30)).toEqual({
      from: new Date('2026-01-31T00:00:00.000Z'),
      to: now,
    });

    const day = aggregatePayments([], { period: 30, granularity: 'day', currency: 'CHF', now });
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

    const week = aggregatePayments([], { period: 30, granularity: 'week', currency: 'CHF', now });
    expect(week.buckets).toHaveLength(5);
    expect(week.buckets[0].from).toBe('2026-01-31T00:00:00.000Z');
    expect(week.buckets[0].to).toBe('2026-02-01T23:59:59.999Z');
    expect(week.buckets[1].from).toBe('2026-02-02T00:00:00.000Z');

    const month = aggregatePayments([], { period: 30, granularity: 'month', currency: 'CHF', now });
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
      payment({ id: 1, inputAmount: 100, targetAccount: evmCustomer }),
      payment({
        id: 2,
        inputAmount: 200,
        inputAsset: 'EUR',
        inputPaymentMethod: FiatPaymentMethod.INSTANT,
        outputAsset: 'ETH',
        outputBlockchain: Blockchain.ETHEREUM,
        targetAccount: evmCustomer.toUpperCase().replace('0X', '0x'),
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
        sourceAccount: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT',
      }),
      payment({
        id: 4,
        type: TransactionType.SELL,
        inputAsset: 'SOL',
        inputBlockchain: Blockchain.SOLANA,
        outputAmount: 300,
        outputAsset: 'USD',
        outputPaymentMethod: syntheticPaymentMethod,
        sourceAccount: '4Nd1mYFQfV7x8zC2bA3eD5gH6jK9mPqR',
      }),
      payment({
        id: 5,
        type: TransactionType.SWAP,
        inputAsset: 'BTC',
        inputBlockchain: Blockchain.BITCOIN,
        sourceAccount: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT',
      }),
      payment({ id: 6, state: TransactionState.FAILED, inputAmount: 9999, targetAccount: 'ignored' }),
      payment({ id: 7, date: new Date('2026-01-01T00:00:00.000Z'), inputAmount: 9999, targetAccount: 'outside' }),
    ];

    const chf = aggregate(payments);
    expect(chf).toMatchObject({ volume: 150, transactions: 5, activeUsers: 3, averageVolume: 75 });
    expect(chf.buckets.at(-1)?.volume).toEqual({ buy: 100, sell: 50, total: 150 });
    expect(chf.buckets.at(-1)?.transactions).toEqual({ buy: 2, sell: 2, swap: 1, total: 5 });

    const eur = aggregate(payments, 'EUR');
    expect(eur).toMatchObject({ volume: 200, transactions: 5, activeUsers: 3, averageVolume: 200 });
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

  it('normalises only case-insensitive EVM and bech32 customer addresses', () => {
    const upperEvm = evmCustomer.toUpperCase().replace('0X', '0x');
    const base58 = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
    const caseChangedBase58 = '1boatSLRHtKNngkdXEeobR76b53LETtpyT';
    const lowercaseBase58WithSeparator = 'abcde1fghijkmnopqrstuvwxyz23456789';
    const bech32 = 'bc1qexamplecustmer000000000000000000000';
    const snapshot = aggregate([
      payment({ id: 1, targetAccount: evmCustomer }),
      payment({ id: 2, targetAccount: upperEvm }),
      payment({ id: 3, targetAccount: base58 }),
      payment({ id: 4, targetAccount: caseChangedBase58 }),
      payment({ id: 5, targetAccount: lowercaseBase58WithSeparator }),
      payment({ id: 6, targetAccount: lowercaseBase58WithSeparator.toUpperCase() }),
      payment({ id: 7, targetAccount: bech32 }),
      payment({ id: 8, targetAccount: bech32.toUpperCase() }),
    ]);

    expect(snapshot.activeUsers).toBe(6);
  });
});
