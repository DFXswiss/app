import { expect, type Locator, type Page } from '@playwright/test';

type Decimal = number | string;

interface QuoteFees {
  total?: Decimal;
  dfx?: Decimal;
  rate?: Decimal;
  min?: Decimal;
  bank?: Decimal;
  bankFixed?: Decimal;
  bankVariable?: Decimal;
  network?: Decimal;
  networkStart?: Decimal;
  platform?: Decimal;
}

export interface QuoteForFeeDisclosure {
  fees?: QuoteFees;
  feesTarget?: QuoteFees;
  currency?: { name?: string };
  asset?: { name?: string; blockchain?: string };
  sourceAsset?: { name?: string; blockchain?: string };
  targetAsset?: { name?: string; blockchain?: string };
}

interface AssetExpectation {
  name: string;
  blockchain?: string;
}

export interface QuoteRequestExpectation {
  amount: number;
  exactPrice?: boolean;
  iban?: string;
  currency?: string;
  asset?: AssetExpectation;
  sourceAsset?: AssetExpectation;
  targetAsset?: AssetExpectation;
}

type TradeMode = 'buy' | 'sell' | 'swap';

interface DecimalParts {
  digits: bigint;
  scale: number;
}

function decimalParts(value: Decimal): DecimalParts {
  const raw = String(value).trim();
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(raw);
  if (match === null) throw new Error(`quote fee is not a decimal: ${raw}`);

  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2];
  const fraction = match[3] ?? '';
  const exponent = Number(match[4] ?? 0);
  const scale = fraction.length - exponent;
  const unsigned = BigInt(`${whole}${fraction}`);

  return scale < 0
    ? { digits: sign * unsigned * 10n ** BigInt(-scale), scale: 0 }
    : { digits: sign * unsigned, scale };
}

function formatDecimal({ digits, scale }: DecimalParts): string {
  const negative = digits < 0n;
  const absolute = (negative ? -digits : digits).toString().padStart(scale + 1, '0');
  const integer = scale === 0 ? absolute : absolute.slice(0, -scale);
  const fraction = scale === 0 ? '' : absolute.slice(-scale).replace(/0+$/, '');
  const normalized = fraction ? `${integer}.${fraction}` : integer;
  return `${negative ? '-' : ''}${normalized.replace(/^0+(?=\d)/, '')}`;
}

function canonicalDecimal(value: Decimal): string {
  return formatDecimal(decimalParts(value));
}

function addDecimals(left: Decimal, right: Decimal): string {
  const a = decimalParts(left);
  const b = decimalParts(right);
  const scale = Math.max(a.scale, b.scale);
  return formatDecimal({
    digits: a.digits * 10n ** BigInt(scale - a.scale) + b.digits * 10n ** BigInt(scale - b.scale),
    scale,
  });
}

function requiredDecimal(value: Decimal | undefined, label: string): Decimal {
  if (value === undefined) throw new Error(`successful quote is missing ${label}`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesAsset(value: unknown, expected: AssetExpectation | undefined): boolean {
  if (expected === undefined) return true;
  if (!isRecord(value) || value.name !== expected.name) return false;
  return expected.blockchain === undefined || value.blockchain === expected.blockchain;
}

/** Bind a captured quote to the request that produced the currently asserted UI state. */
export function matchesQuoteRequest(body: unknown, expected: QuoteRequestExpectation): boolean {
  if (!isRecord(body) || Number(body.amount) !== expected.amount) return false;
  if (expected.exactPrice !== undefined && body.exactPrice !== expected.exactPrice) return false;
  if (expected.currency !== undefined) {
    if (!isRecord(body.currency) || body.currency.name !== expected.currency) return false;
  }
  if (!matchesAsset(body.asset, expected.asset)) return false;
  if (!matchesAsset(body.sourceAsset, expected.sourceAsset)) return false;
  if (!matchesAsset(body.targetAsset, expected.targetAsset)) return false;
  if (
    expected.iban !== undefined &&
    (typeof body.iban !== 'string' ||
      body.iban.replace(/\s+/g, '').toUpperCase() !== expected.iban.replace(/\s+/g, '').toUpperCase())
  )
    return false;
  return true;
}

function valueForLabel(rows: Locator, label: string): Locator {
  return rows
    .locator('.dfx-wallet-rate-fee-label')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::*[1]');
}

export async function expectQuoteFeeDisclosure(
  page: Page,
  quote: QuoteForFeeDisclosure,
  mode: TradeMode,
): Promise<void> {
  const feeField = mode === 'sell' ? 'feesTarget' : 'fees';
  const fees = quote[feeField];
  if (fees === undefined) throw new Error(`successful quote is missing ${feeField}`);

  const currency = mode === 'swap' ? quote.sourceAsset?.name : quote.currency?.name;
  if (currency === undefined) throw new Error(`successful quote is missing the ${feeField} display currency`);

  const details = page.locator('details.dfx-wallet-rate-details');
  await expect(details).toHaveCount(1, { timeout: 15000 });
  await expect(details).toBeVisible({ timeout: 15000 });
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();

  const rows = details.locator('.dfx-wallet-rate-fees');
  await expect(rows).toBeVisible({ timeout: 15000 });

  const expectedLabels = ['DFX fee'];
  const dfx = canonicalDecimal(requiredDecimal(fees.dfx, `${feeField}.dfx`));
  const rate = Number(requiredDecimal(fees.rate, `${feeField}.rate`)) * 100;
  const minimum = fees.min ? `, min. ${canonicalDecimal(fees.min)} ${currency}` : '';
  await expect(valueForLabel(rows, 'DFX fee')).toHaveText(`${dfx} ${currency} (${rate.toFixed(2)}%${minimum})`);

  if (fees.platform != null) {
    expectedLabels.push('Platform fee');
    await expect(valueForLabel(rows, 'Platform fee')).toHaveText(`${canonicalDecimal(fees.platform)} ${currency}`);
  }

  if (mode !== 'swap') {
    const hasBankFee = fees.bank != null || fees.bankFixed != null || fees.bankVariable != null;
    if (!hasBankFee) throw new Error(`successful ${mode} quote is missing bank fee fields`);
    expectedLabels.push('Bank fee');
    const bank = fees.bank ?? addDecimals(fees.bankFixed ?? 0, fees.bankVariable ?? 0);
    await expect(valueForLabel(rows, 'Bank fee')).toHaveText(`${canonicalDecimal(bank)} ${currency}`);
  }

  expectedLabels.push('Network fee');
  const network = addDecimals(requiredDecimal(fees.network, `${feeField}.network`), fees.networkStart ?? 0);
  await expect(valueForLabel(rows, 'Network fee')).toHaveText(`${network} ${currency}`);

  expectedLabels.push('Total fee');
  const total = canonicalDecimal(requiredDecimal(fees.total, `${feeField}.total`));
  await expect(valueForLabel(rows, 'Total fee')).toHaveText(`${total} ${currency}`);
  await expect(details.locator('summary').getByText('Exchange rate', { exact: true })).toBeVisible();
  await expect(details.locator('summary').getByText('Total fee', { exact: true })).toHaveCount(0);
  await expect(details.getByText('Total fee', { exact: true })).toHaveCount(1);

  expect(await rows.locator('.dfx-wallet-rate-fee-label').allTextContents()).toEqual(expectedLabels);
  await expect(rows.getByText('Bank fee (fixed)', { exact: true })).toHaveCount(0);
  await expect(rows.getByText('Bank fee (percent)', { exact: true })).toHaveCount(0);
  await expect(rows.getByText('Network start fee', { exact: true })).toHaveCount(0);

  const content = details.locator('.dfx-wallet-rate-content');
  await expect(content.locator('.dfx-wallet-rate-quote-block')).toHaveCount(0);
  for (const removedLabel of ['You spend', 'You get about', 'Base rate']) {
    await expect(content.getByText(removedLabel, { exact: true })).toHaveCount(0);
  }

  const disclaimerText =
    'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.';
  const disclaimer = content.getByText(disclaimerText, { exact: true });
  await expect(disclaimer).toBeVisible();

  const targetBlockchain = mode === 'swap' ? quote.targetAsset?.blockchain : quote.asset?.blockchain;
  const layerTwoReplacement =
    targetBlockchain === 'Bitcoin'
      ? 'Lightning'
      : targetBlockchain === 'Ethereum'
        ? 'Arbitrum / Optimism'
        : undefined;
  const firstAfterFees = rows.locator('xpath=following-sibling::*[1]');
  if (layerTwoReplacement !== undefined) {
    const layerTwoText = `Use ${layerTwoReplacement} as a Layer 2 solution to benefit from lower transaction fees`;
    await expect(content.getByText(layerTwoText, { exact: true })).toBeVisible();
    await expect(firstAfterFees).toContainText(layerTwoText);
    await expect(firstAfterFees.locator('xpath=following-sibling::*[1]')).toContainText(disclaimerText);
  } else if (targetBlockchain !== undefined) {
    await expect(content.getByText(/as a Layer 2 solution/)).toHaveCount(0);
    await expect(firstAfterFees).toContainText(disclaimerText);
  }
}
