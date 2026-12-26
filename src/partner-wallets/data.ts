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

export function formatMoney(value: string, currency: string, locale: string): string {
  const match = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(value);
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
