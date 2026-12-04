import type { PartnerSnapshot, Value } from './types';

export function formatNumber(
  value: Value,
  locale: string,
  minimumFractionDigits = 0,
  maximumFractionDigits = minimumFractionDigits,
): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits, maximumFractionDigits }).format(value);
}

export function formatMoney(value: Value, currency: string, locale: string, digits: 0 | 2): string {
  return `${formatNumber(value, locale, digits, digits)} ${currency}`;
}

export function hasDisplayData(snapshot: PartnerSnapshot): boolean {
  return snapshot.transactions > 0;
}

export function barPercent(value: Value, values: Value[]): number {
  if (value <= 0) return 0;
  const maximum = Math.max(0, ...values.filter((entry) => entry > 0));
  return maximum === 0 ? 0 : (value / maximum) * 100;
}
