import type { PaymentSummary } from '@dfx.swiss/react';

interface DecimalFormatParts {
  decimal: string;
  formatter: Intl.NumberFormat;
}

const decimalFormatParts = new Map<string, DecimalFormatParts>();

function localeDecimalFormatParts(locale: string): DecimalFormatParts {
  const cached = decimalFormatParts.get(locale);
  if (cached) return cached;
  const formatter = new Intl.NumberFormat(locale);
  const result = {
    decimal: formatter
      .formatToParts(1.5)
      .filter(({ type }) => type === 'decimal')
      .map(({ value }) => value)
      .join(''),
    formatter,
  };
  decimalFormatParts.set(locale, result);
  return result;
}

export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

// A money value of the API is a plain decimal string ("1234.50"), kept as text for its exact precision.
const DECIMAL_MONEY = /^([+-]?)(\d+)(?:\.(\d*))?$/;

export function isDecimalMoney(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL_MONEY.test(value);
}

// Every money value the dashboard formats. A summary with one that is no plain decimal string is not shown (the page
// offers the error state with its retry instead), so formatMoney never meets such a value while rendering.
export function hasValidMoneyValues(summary: PaymentSummary): boolean {
  const rows = [summary.assets, summary.fiats, summary.blockchains, summary.paymentMethods];
  return (
    isDecimalMoney(summary.volume) &&
    isDecimalMoney(summary.averageVolume) &&
    rows.every((list) => Array.isArray(list) && list.every((row) => isDecimalMoney(row?.volume))) &&
    Array.isArray(summary.buckets) &&
    summary.buckets.every(
      (bucket) =>
        isDecimalMoney(bucket?.volume?.buy) &&
        isDecimalMoney(bucket?.volume?.sell) &&
        isDecimalMoney(bucket?.volume?.total),
    )
  );
}

export function formatMoney(value: string, currency: string, locale: string): string {
  const match = DECIMAL_MONEY.exec(value);
  if (!match) throw new Error(`Invalid decimal money value: ${value}`);
  const [, sign, rawInteger, rawFraction = ''] = match;
  const { decimal, formatter } = localeDecimalFormatParts(locale);
  const integer = rawInteger.replace(/^0+(?=\d)/, '');
  const integerValue = BigInt(integer);
  const formattedInteger = formatter.format(sign === '-' ? (integerValue === 0n ? -0 : -integerValue) : integerValue);
  let localizedInteger = formattedInteger;
  if (sign === '+') localizedInteger = `+${formattedInteger}`;
  return `${localizedInteger}${decimal}${rawFraction.padEnd(2, '0')} ${currency}`;
}

export function hasDisplayData(snapshot: PaymentSummary): boolean {
  return snapshot.transactions > 0;
}

export function barPercent(value: string, values: string[]): number {
  const numericValue = Number(value);
  if (numericValue <= 0) return 0;
  const maximum = Math.max(0, ...values.map(Number).filter((entry) => entry > 0));
  return maximum === 0 ? 0 : (numericValue / maximum) * 100;
}
