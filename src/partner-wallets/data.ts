import type { Bucket, Currency, PartnerSnapshot, ReferenceRate, TradeValues, Value } from './types';

export function usableRate(rate: ReferenceRate | null): rate is ReferenceRate {
  return rate != null && [rate.CHF, rate.USD].every((value) => Number.isFinite(value) && value > 0);
}

export function chfFactor(currency: Currency, rate: ReferenceRate | null): number | null {
  if (currency === 'CHF') return 1;
  if (!usableRate(rate)) return null;
  return currency === 'EUR' ? 1 / rate.CHF : rate.USD / rate.CHF;
}

export function eurFactor(currency: Currency, rate: ReferenceRate | null): number | null {
  if (currency === 'EUR') return 1;
  if (!usableRate(rate)) return null;
  return currency === 'CHF' ? rate.CHF : rate.USD;
}

export function convertValue(value: Value, factor: number | null): Value {
  return value == null || factor == null ? null : value * factor;
}

function convertTradeValues(values: TradeValues | null, factor: number | null): TradeValues | null {
  if (values == null) return null;
  return {
    buy: convertValue(values.buy, factor),
    sell: convertValue(values.sell, factor),
    swap: convertValue(values.swap, factor),
    total: convertValue(values.total, factor),
  };
}

export function convertBuckets(buckets: Bucket[], factor: number | null): Bucket[] {
  return buckets.map((bucket) => ({
    ...bucket,
    volume: convertTradeValues(bucket.volume, factor),
  }));
}

export function formatNumber(
  value: Value,
  locale: string,
  withheld: string,
  minimumFractionDigits = 0,
  maximumFractionDigits = minimumFractionDigits,
): string {
  if (value == null) return withheld;
  return new Intl.NumberFormat(locale, { minimumFractionDigits, maximumFractionDigits }).format(value);
}

export function formatMoney(
  value: Value,
  currency: Currency,
  locale: string,
  withheld: string,
  digits: 0 | 2,
): string {
  if (value == null) return withheld;
  return `${formatNumber(value, locale, withheld, digits, digits)} ${currency}`;
}

export function formatDate(value: string, locale: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function hasDisplayData(snapshot: PartnerSnapshot): boolean {
  const values = [
    snapshot.volume,
    snapshot.transactions,
    snapshot.activeUsers,
    snapshot.averageVolume,
    snapshot.newUsers,
    snapshot.referral.volume,
    snapshot.referral.earned,
    snapshot.referral.paid,
    snapshot.referral.open,
  ];
  const rowCount =
    snapshot.assets.length +
    snapshot.fiat.length +
    snapshot.blockchains.length +
    snapshot.paymentMethods.length +
    snapshot.buckets.length;
  return rowCount > 0 || values.some((value) => value == null || value !== 0);
}

export function barPercent(value: Value, values: Value[]): number {
  if (value == null || value <= 0) return 0;
  const maximum = Math.max(0, ...values.filter((entry): entry is number => entry != null && entry > 0));
  return maximum === 0 ? 0 : (value / maximum) * 100;
}
