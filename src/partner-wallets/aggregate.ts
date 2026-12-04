import type { ClientPayment, TransactionState, TransactionType } from '@dfx.swiss/react';
import type {
  AggregateOptions,
  BreakdownRow,
  Bucket,
  Granularity,
  PartnerSnapshot,
  Period,
  TransactionValues,
  VolumeValues,
} from './types';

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
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/iu;
const BECH32_ADDRESS = /^(?:bc|tb|bcrt|ltc|tltc)1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+$/iu;

interface MutableBreakdownRow {
  volume: number;
  transactions: number;
  currency?: string;
}

interface MutableBucket extends Bucket {
  anchor: number;
}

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

function emptyVolume(): VolumeValues {
  return { buy: 0, sell: 0, total: 0 };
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
  volume: number,
  currency?: string,
): void {
  if (!key) return;
  const current = rows.get(key) ?? { volume: 0, transactions: 0, currency };
  current.volume += volume;
  current.transactions += 1;
  rows.set(key, current);
}

function sortedRows(rows: Map<string, MutableBreakdownRow>): BreakdownRow[] {
  return [...rows.entries()]
    .map(([key, row]) => ({ key, ...row }))
    .sort(
      (left, right) =>
        right.volume - left.volume || right.transactions - left.transactions || left.key.localeCompare(right.key),
    );
}

function sortedFiatRows(rows: Map<string, MutableBreakdownRow>): BreakdownRow[] {
  return [...rows.entries()]
    .map(([key, row]) => ({ key, ...row }))
    .sort((left, right) => right.transactions - left.transactions || left.key.localeCompare(right.key));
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

function finiteAmount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function customerKey(value: string): string {
  const lower = value.toLowerCase();
  const hasUniformCase = value === lower || value === value.toUpperCase();
  return EVM_ADDRESS.test(value) || (hasUniformCase && BECH32_ADDRESS.test(value)) ? lower : value;
}

export function aggregatePayments(payments: ClientPayment[], options: AggregateOptions): PartnerSnapshot {
  const { currency, granularity, now, period } = options;
  const { from, to } = paymentRange(now, period);
  const fromTime = from.getTime();
  const toTime = to.getTime();
  const buckets = buildBuckets(from, to, granularity);
  const bucketsByAnchor = Object.fromEntries(buckets.map((bucket) => [bucket.anchor, bucket]));
  const users = new Set<string>();
  const assets = new Map<string, MutableBreakdownRow>();
  const fiat = new Map<string, MutableBreakdownRow>();
  const blockchains = new Map<string, MutableBreakdownRow>();
  const paymentMethods = new Map<string, MutableBreakdownRow>();
  let volume = 0;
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
    const customer = text(isBuy ? payment.targetAccount : isSell || isSwap ? payment.sourceAccount : undefined);
    if (customer) users.add(customerKey(customer));

    let money = 0;
    if (isBuy) {
      bucket.transactions.buy += 1;
      if (payment.inputAsset === currency) money = finiteAmount(payment.inputAmount);
    } else if (isSell) {
      bucket.transactions.sell += 1;
      if (payment.outputAsset === currency) money = finiteAmount(payment.outputAmount);
    } else if (isSwap) {
      bucket.transactions.swap += 1;
    }

    if (isBuy && payment.inputAsset === currency) {
      volume += money;
      moneyPayments += 1;
      bucket.volume.buy += money;
      bucket.volume.total += money;
    } else if (isSell && payment.outputAsset === currency) {
      volume += money;
      moneyPayments += 1;
      bucket.volume.sell += money;
      bucket.volume.total += money;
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
    const fiatAmount = finiteAmount(isBuy ? payment.inputAmount : isSell ? payment.outputAmount : undefined);
    if ((isBuy || isSell) && fiatAsset) {
      addBreakdown(fiat, fiatAsset, fiatAmount, fiatAsset);
    }
  }

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    volume,
    transactions,
    activeUsers: users.size,
    averageVolume: moneyPayments === 0 ? 0 : volume / moneyPayments,
    assets: sortedRows(assets),
    fiat: sortedFiatRows(fiat),
    blockchains: sortedRows(blockchains),
    paymentMethods: sortedRows(paymentMethods),
    buckets: buckets.map(({ anchor: _anchor, ...bucket }) => bucket),
  };
}
