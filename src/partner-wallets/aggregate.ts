import type { ClientPayment, TransactionState, TransactionType } from '@dfx.swiss/react';
import type { AggregateOptions, BreakdownRow, Granularity, PartnerSnapshot, Period, TransactionValues } from './types';

const DAY = 86_400_000;
type PaymentMethod = `${NonNullable<ClientPayment['inputPaymentMethod'] | ClientPayment['outputPaymentMethod']>}`;

const PAYMENT_METHOD_LABELS = {
  Bank: 'bank-transfer',
  Instant: 'instant-transfer',
  Card: 'card',
  Crypto: 'on-chain',
} satisfies Partial<Record<PaymentMethod, string>>;
const PAYMENT_STATE = { completed: 'Completed' } satisfies Record<'completed', `${TransactionState}`>;
const PAYMENT_TYPE = {
  buy: 'Buy',
  sell: 'Sell',
  swap: 'Swap',
} satisfies Record<'buy' | 'sell' | 'swap', `${TransactionType}`>;

interface ExactAmount {
  units: bigint;
  scale: number;
}

interface MutableBreakdownRow {
  volume: ExactAmount;
  transactions: number;
  currency?: string;
}

interface MutableBucket {
  anchor: number;
  from: string;
  to: string;
  volume: {
    buy: ExactAmount;
    sell: ExactAmount;
    total: ExactAmount;
  };
  transactions: TransactionValues;
}

const ZERO_AMOUNT: ExactAmount = { units: BigInt(0), scale: 0 };
// Below 2^46 adjacent doubles are at most 2^-7 apart, so round-to-nearest keeps
// Number(cents) / 100 within 2^-8 (less than half a cent) and formats to the exact cent.
const MAX_SAFE_FIAT_SUM: ExactAmount = { units: BigInt(10) ** BigInt(15), scale: 2 };

export function paymentRange(now: Date, period: Period): { from: Date; to: Date } {
  const to = new Date(now);
  const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - (period - 1) * DAY);
  return { from, to };
}

function bucketAnchor(date: Date, granularity: Granularity): number {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (granularity === 'day') return day;
  if (granularity === 'month') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const weekday = new Date(day).getUTCDay();
  return day - ((weekday + 6) % 7) * DAY;
}

function nextBucket(anchor: number, granularity: Granularity): number {
  if (granularity === 'day') return anchor + DAY;
  if (granularity === 'week') return anchor + 7 * DAY;
  const date = new Date(anchor);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

function exactAmount(value: unknown): ExactAmount {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ZERO_AMOUNT;
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const fractionLength = mantissa.split('.')[1]?.length ?? 0;
  const decimal = mantissa.replace('.', '');
  const rawScale = fractionLength - Number(exponent);
  if (rawScale < 0) {
    return { units: BigInt(decimal) * BigInt(10) ** BigInt(-rawScale), scale: 0 };
  }
  return { units: BigInt(decimal), scale: rawScale };
}

function addExact(left: ExactAmount, right: ExactAmount): ExactAmount {
  const scale = Math.max(left.scale, right.scale);
  return {
    units:
      left.units * BigInt(10) ** BigInt(scale - left.scale) + right.units * BigInt(10) ** BigInt(scale - right.scale),
    scale,
  };
}

function compareExact(left: ExactAmount, right: ExactAmount): number {
  const difference = addExact(left, { units: -right.units, scale: right.scale }).units;
  return Number(difference > BigInt(0)) - Number(difference < BigInt(0));
}

export function isSafeFiatSum(values: number[]): boolean {
  const sum = values.reduce((total, value) => addExact(total, exactAmount(value)), ZERO_AMOUNT);
  return compareExact(sum, MAX_SAFE_FIAT_SUM) <= 0;
}

function roundedCents(value: ExactAmount, count = 1): bigint {
  const numerator = value.units * BigInt(100);
  const denominator = BigInt(10) ** BigInt(value.scale) * BigInt(count);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const absoluteRemainder = remainder < BigInt(0) ? -remainder : remainder;
  if (absoluteRemainder * BigInt(2) < denominator) return quotient;
  return quotient + (numerator < BigInt(0) ? BigInt(-1) : BigInt(1));
}

function exactNumber(value: ExactAmount): number {
  return Number(roundedCents(value)) / 100;
}

function exactAverage(value: ExactAmount, count: number): number {
  return Number(roundedCents(value, count)) / 100;
}

function emptyVolume(): MutableBucket['volume'] {
  return { buy: ZERO_AMOUNT, sell: ZERO_AMOUNT, total: ZERO_AMOUNT };
}

function emptyTransactions(): TransactionValues {
  return { buy: 0, sell: 0, swap: 0, total: 0 };
}

function buildBuckets(from: Date, to: Date, granularity: Granularity): MutableBucket[] {
  const buckets: MutableBucket[] = [];
  const fromTime = from.getTime();
  const toTime = to.getTime();

  for (let anchor = bucketAnchor(from, granularity); anchor <= toTime; anchor = nextBucket(anchor, granularity)) {
    const next = nextBucket(anchor, granularity);
    buckets.push({
      anchor,
      from: new Date(Math.max(anchor, fromTime)).toISOString(),
      to: new Date(Math.min(next - 1, toTime)).toISOString(),
      volume: emptyVolume(),
      transactions: emptyTransactions(),
    });
  }

  return buckets;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function addBreakdown(
  rows: Map<string, MutableBreakdownRow>,
  key: string | undefined,
  volume: ExactAmount,
  currency?: string,
): void {
  if (!key) return;
  const current = rows.get(key) ?? { volume: ZERO_AMOUNT, transactions: 0, currency };
  current.volume = addExact(current.volume, volume);
  current.transactions += 1;
  rows.set(key, current);
}

function sortedRows(rows: Map<string, MutableBreakdownRow>): BreakdownRow[] {
  return [...rows.entries()]
    .sort(
      ([leftKey, left], [rightKey, right]) =>
        compareExact(right.volume, left.volume) ||
        right.transactions - left.transactions ||
        leftKey.localeCompare(rightKey),
    )
    .map(([key, row]) => ({ key, ...row, volume: exactNumber(row.volume) }));
}

function sortedFiatRows(rows: Map<string, MutableBreakdownRow>): BreakdownRow[] {
  return [...rows.entries()]
    .sort(
      ([leftKey, left], [rightKey, right]) => right.transactions - left.transactions || leftKey.localeCompare(rightKey),
    )
    .map(([key, row]) => ({ key, ...row, volume: exactNumber(row.volume) }));
}

function paymentMethod(
  value: ClientPayment['inputPaymentMethod'] | ClientPayment['outputPaymentMethod'],
): string | undefined {
  const method = text(value);
  if (!method) return undefined;
  return PAYMENT_METHOD_LABELS[method as PaymentMethod] ?? method;
}

function assetLabel(asset: unknown, blockchain: unknown): string | undefined {
  const name = text(asset);
  if (!name) return undefined;
  const chain = text(blockchain);
  return chain ? `${name} (${chain})` : name;
}

export function aggregatePayments(payments: ClientPayment[], options: AggregateOptions): PartnerSnapshot {
  const { currency, from, granularity, to } = options;
  const fromTime = from.getTime();
  const toTime = to.getTime();
  const buckets = buildBuckets(from, to, granularity);
  const bucketsByAnchor = Object.fromEntries(buckets.map((bucket) => [bucket.anchor, bucket]));
  const assets = new Map<string, MutableBreakdownRow>();
  const fiat = new Map<string, MutableBreakdownRow>();
  const blockchains = new Map<string, MutableBreakdownRow>();
  const paymentMethods = new Map<string, MutableBreakdownRow>();
  let volume = ZERO_AMOUNT;
  let transactions = 0;
  let moneyPayments = 0;

  for (const payment of payments) {
    const date = new Date(payment.date);
    const timestamp = date.getTime();
    if (payment.state !== PAYMENT_STATE.completed || timestamp < fromTime || timestamp > toTime) continue;

    const bucket = bucketsByAnchor[bucketAnchor(date, granularity)];
    transactions += 1;
    bucket.transactions.total += 1;

    const isBuy = payment.type === PAYMENT_TYPE.buy;
    const isSell = payment.type === PAYMENT_TYPE.sell;
    const isSwap = payment.type === PAYMENT_TYPE.swap;

    let money = ZERO_AMOUNT;
    if (isBuy) {
      bucket.transactions.buy += 1;
      if (payment.inputAsset === currency) money = exactAmount(payment.inputAmount);
    } else if (isSell) {
      bucket.transactions.sell += 1;
      if (payment.outputAsset === currency) money = exactAmount(payment.outputAmount);
    } else if (isSwap) {
      bucket.transactions.swap += 1;
    }

    if (isBuy && payment.inputAsset === currency) {
      volume = addExact(volume, money);
      moneyPayments += 1;
      bucket.volume.buy = addExact(bucket.volume.buy, money);
      bucket.volume.total = addExact(bucket.volume.total, money);
    } else if (isSell && payment.outputAsset === currency) {
      volume = addExact(volume, money);
      moneyPayments += 1;
      bucket.volume.sell = addExact(bucket.volume.sell, money);
      bucket.volume.total = addExact(bucket.volume.total, money);
    }

    const cryptoAsset = isBuy
      ? assetLabel(payment.outputAsset, payment.outputBlockchain)
      : isSell || isSwap
        ? assetLabel(payment.inputAsset, payment.inputBlockchain)
        : undefined;
    const blockchain = text(isBuy ? payment.outputBlockchain : isSell || isSwap ? payment.inputBlockchain : undefined);
    const method = isSwap
      ? 'on-chain'
      : paymentMethod(isBuy ? payment.inputPaymentMethod : isSell ? payment.outputPaymentMethod : undefined);
    addBreakdown(assets, cryptoAsset, money);
    addBreakdown(blockchains, blockchain, money);
    addBreakdown(paymentMethods, method, money);

    const fiatAsset = text(isBuy ? payment.inputAsset : isSell ? payment.outputAsset : undefined);
    const fiatAmount = exactAmount(isBuy ? payment.inputAmount : isSell ? payment.outputAmount : undefined);
    if ((isBuy || isSell) && fiatAsset) {
      addBreakdown(fiat, fiatAsset, fiatAmount, fiatAsset);
    }
  }

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    volume: exactNumber(volume),
    transactions,
    averageVolume: moneyPayments === 0 ? 0 : exactAverage(volume, moneyPayments),
    assets: sortedRows(assets),
    fiat: sortedFiatRows(fiat),
    blockchains: sortedRows(blockchains),
    paymentMethods: sortedRows(paymentMethods),
    buckets: buckets.map(({ anchor: _anchor, volume: bucketVolume, ...bucket }) => ({
      ...bucket,
      volume: {
        buy: exactNumber(bucketVolume.buy),
        sell: exactNumber(bucketVolume.sell),
        total: exactNumber(bucketVolume.total),
      },
    })),
  };
}
