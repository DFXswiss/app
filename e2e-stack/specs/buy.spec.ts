/**
 * Buy flow E2E — owns the six App.tsx routes under /buy* and /buyCrypto/update.
 *
 * Runs against the full stack (real frontend, NestJS API, Postgres; external HTTP mocked).
 * UI writes are proven with waitForRow against Postgres where applicable.
 */

import type { Locator, Page, Request, Response } from '@playwright/test';
import {
  expect,
  gotoWithSession,
  ibanOf,
  loginAs,
  openScreen,
  queryOne,
  queryRows,
  required,
  test,
  waitForRow,
  withDb,
} from './fixtures';
import { apiGet, apiPut } from './fixtures/api-client';
import { startEmbedder } from './fixtures/embedder';
import { cleanupCreatedData, createBuy, createTransaction, createUser, trackRow } from './fixtures/factories';
import { followSwitch } from './fixtures/follow-switch';
import {
  expectQuoteFeeDisclosure,
  matchesQuoteRequest,
  type QuoteForFeeDisclosure,
  type QuoteRequestExpectation,
} from './fixtures/quote-fees';
import { staffPagesOn } from './fixtures/staff-pages';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

// ---------------------------------------------------------------------------
// Types & helpers
// ---------------------------------------------------------------------------

interface ApiAsset {
  id: number;
  name: string;
  buyable?: boolean;
  comingSoon?: boolean;
  blockchain?: string;
}

interface ApiFiat {
  id: number;
  name: string;
  sellable?: boolean;
}

interface PaymentInfoPayload extends QuoteForFeeDisclosure {
  id?: number;
  amount?: number;
  iban?: string;
  remittanceInfo?: string;
  isValid?: boolean;
  provisionalApproval?: boolean;
  error?: string;
}

const PROVISIONAL_ONBOARDING_ERRORS = [
  'EmailRequired',
  'RecommendationRequired',
  'KycRequired',
  'KycDataRequired',
  'LimitExceeded',
] as const;
const PROVISIONAL_NOTICE =
  'Your account is only provisionally approved. This allows you to make a deposit, ' +
  'but your crypto assets will only be delivered once your onboarding is complete.';

function normPath(p: string): string {
  return p !== '/' && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** Normalized IBAN for comparison (UI uses Utils.formatIban groups of 4). */
function stripIban(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/** Never more than one IBAN switch once Payment Information is visible. */
const IBAN_SWITCH_NAME = /Show (collection|personal|legacy Yapeal|Bank Frick) IBAN/;

async function expectAtMostOneIbanSwitch(page: Page): Promise<void> {
  const switches = page.getByRole('button', { name: IBAN_SWITCH_NAME });
  expect(await switches.count(), 'payment details must not render two IBAN switch buttons').toBeLessThanOrEqual(1);
}

/**
 * Read a StyledDataTableRow value: label is a <p> in a flex-none wrapper;
 * value is the following sibling <div>.
 */
function dataTableValue(page: Page, label: string | RegExp): Locator {
  return page.locator('p', { hasText: label }).first().locator('xpath=../following-sibling::div[1]');
}

/** Spend-side container (currency dropdown + amount). */
function spendSection(page: Page): Locator {
  return page.locator('h2', { hasText: 'You spend' }).locator('..');
}

/** Get-side container (asset dropdown + target amount). Heading is "You get" or "You get about". */
function getSection(page: Page): Locator {
  return page.locator('h2', { hasText: /You get/ }).locator('..');
}

/**
 * Close an open StyledDropdown / StyledSearchDropdown panel.
 * These components ignore Escape; they only close on mousedown outside trigger+panel.
 * The section heading is outside every trigger/panel ref on this screen.
 */
async function closeSectionDropdown(page: Page, section: ReturnType<typeof spendSection>): Promise<void> {
  await section.locator('h2').first().click();
  await page.waitForTimeout(150);
}

/** Open a button-style StyledDropdown under a section and return option labels (first line). */
async function readOpenDropdownOptions(page: Page, section: ReturnType<typeof spendSection>): Promise<string[]> {
  const trigger = section.locator('button#dropDownButton').first();
  await trigger.click();
  // Panel is the absolute sibling of the trigger button (StyledDropdown).
  const panel = trigger.locator('xpath=following-sibling::div[1]');
  await panel.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);

  const buttons = panel.locator('button');
  const count = await buttons.count();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const text = (await buttons.nth(i).innerText()).trim().split('\n')[0]?.trim();
    if (text) names.push(text);
  }

  await closeSectionDropdown(page, section);
  return names;
}

/**
 * Open the asset StyledSearchDropdown (trigger is <input type="text">, not button#dropDownButton)
 * and return option labels. Excludes the wallet-address StyledDropdown trigger via :not(#dropDownButton).
 */
async function readOpenSearchDropdownOptions(page: Page, section: ReturnType<typeof getSection>): Promise<string[]> {
  const trigger = section.locator('input[type="text"]').first();
  await trigger.click();
  // Panel option buttons have no id; the address control's always-present trigger is button#dropDownButton.
  const optionButtons = section.locator('button:not(#dropDownButton)');
  await optionButtons
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => undefined);

  const count = await optionButtons.count();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const text = (await optionButtons.nth(i).innerText()).trim().split('\n')[0]?.trim();
    if (text) names.push(text);
  }

  await closeSectionDropdown(page, section);
  return names;
}

async function chooseFromSectionDropdown(
  page: Page,
  section: ReturnType<typeof spendSection>,
  optionName: string,
): Promise<void> {
  const trigger = section.locator('button#dropDownButton').first();
  await trigger.click();
  // Panel is the absolute sibling of the trigger button (StyledDropdown).
  const panel = trigger.locator('xpath=following-sibling::div[1]');
  await panel.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);

  // Option buttons render label + description as separate lines (e.g. "CHF\nSwiss Franc");
  // match on the first line only — hasText: /^Name$/ never matches multi-line content.
  const optionButtons = panel.locator('button');
  const count = await optionButtons.count();
  for (let i = 0; i < count; i++) {
    const text = (await optionButtons.nth(i).innerText()).trim().split('\n')[0]?.trim();
    if (text === optionName) {
      await optionButtons.nth(i).click();
      return;
    }
  }

  // Fallback: same first-line comparison anywhere on the page (panel restructure).
  const pageButtons = page.locator('button');
  const pageCount = await pageButtons.count();
  for (let i = 0; i < pageCount; i++) {
    const text = (await pageButtons.nth(i).innerText()).trim().split('\n')[0]?.trim();
    if (text === optionName) {
      await pageButtons.nth(i).click();
      return;
    }
  }

  throw new Error(`chooseFromSectionDropdown: option "${optionName}" not found in dropdown panel`);
}

/** Pick an option from the asset StyledSearchDropdown (input trigger + panel buttons without #dropDownButton). */
async function chooseFromSectionSearchDropdown(
  page: Page,
  section: ReturnType<typeof getSection>,
  optionName: string,
): Promise<void> {
  const trigger = section.locator('input[type="text"]').first();
  await trigger.click();
  const optionButtons = section.locator('button:not(#dropDownButton)');
  await optionButtons
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => undefined);

  const count = await optionButtons.count();
  for (let i = 0; i < count; i++) {
    const text = (await optionButtons.nth(i).innerText()).trim().split('\n')[0]?.trim();
    if (text === optionName) {
      await optionButtons.nth(i).click();
      return;
    }
  }
  // Fallback: match by accessible/full text anywhere on the page.
  await page
    .locator('button', { hasText: new RegExp(`^${optionName}$`) })
    .last()
    .click();
}

function spendAmountInput(page: Page): Locator {
  return spendSection(page).locator('input[type="number"]').first();
}

function getAmountInput(page: Page): Locator {
  return getSection(page).locator('input[type="number"]').first();
}

async function setSpendAmount(page: Page, amount: string): Promise<void> {
  const input = spendAmountInput(page);
  await input.click();
  await input.fill('');
  await input.fill(amount);
  await input.blur();
}

async function clearNumberInput(input: Locator): Promise<void> {
  await input.click();
  await input.fill('');
  await input.blur();
}

/** Quote-capable /buy user: KYC 50 plus a deposit limit so LIMIT_EXCEEDED does not hide payment info. */
async function openQuoteCapableBuy(page: Page, tag: string) {
  const user = await createUser({ tag, kycLevel: 50, completePersonalData: true });
  await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
  await openScreen(page, '/buy', user.jwt);
  await expect(page.getByRole('heading', { name: 'You spend' })).toBeVisible();
  return user;
}

/** Capture the successful PUT /v1/buy/paymentInfos response for one exact request. */
function attachPaymentInfoCapture(
  page: Page,
  expected: QuoteRequestExpectation,
): { get: () => PaymentInfoPayload | undefined } {
  let matching: PaymentInfoPayload | undefined;
  let nextSequence = 0;
  let capturedSequence = -1;
  page.on('response', async (res) => {
    try {
      if (new URL(res.url()).pathname !== '/v1/buy/paymentInfos' || res.request().method() !== 'PUT') return;
      if (!res.ok()) return;
      if (!matchesQuoteRequest(res.request().postDataJSON(), expected)) return;
      const sequence = nextSequence++;
      const quote = (await res.json()) as PaymentInfoPayload;
      if (sequence > capturedSequence) {
        capturedSequence = sequence;
        matching = quote;
      }
    } catch {
      /* ignore parse errors */
    }
  });
  return { get: () => matching };
}

function chfEthQuoteRequest(amount: number, exactPrice?: boolean): QuoteRequestExpectation {
  return {
    amount,
    exactPrice,
    currency: 'CHF',
    asset: { name: 'ETH', blockchain: 'Ethereum' },
  };
}

type QuoteUiState = 'payment' | 'min-error' | 'error' | 'missing' | 'kyc' | 'limit' | 'pending';

async function readQuoteUiState(page: Page): Promise<QuoteUiState> {
  if (
    await page
      .getByRole('heading', { name: 'Payment Information' })
      .isVisible()
      .catch(() => false)
  ) {
    return 'payment';
  }
  if (
    await page
      .getByRole('button', { name: /Click here once you have issued the transfer/i })
      .isVisible()
      .catch(() => false)
  ) {
    return 'payment';
  }
  if (
    await page
      .getByText(/Entered amount is below minimum deposit of/i)
      .isVisible()
      .catch(() => false)
  ) {
    return 'min-error';
  }
  if (
    await page
      .getByText('Missing required information')
      .isVisible()
      .catch(() => false)
  ) {
    return 'missing';
  }
  if (
    await page
      .getByText('Something went wrong')
      .isVisible()
      .catch(() => false)
  ) {
    return 'error';
  }
  if (
    await page
      .getByText(
        'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
      )
      .isVisible()
      .catch(() => false)
  ) {
    return 'kyc';
  }
  // LIMIT_EXCEEDED (quote-error-hint) — {{limit}} makes the full string seed-dependent.
  if (
    await page
      .getByText(/This transaction exceeds your trading limit of/i)
      .isVisible()
      .catch(() => false)
  ) {
    return 'limit';
  }
  return 'pending';
}

async function waitForQuoteUi(page: Page, timeout = 45000): Promise<QuoteUiState> {
  let state: QuoteUiState = 'pending';
  await expect
    .poll(
      async () => {
        state = await readQuoteUiState(page);
        return state;
      },
      { timeout, message: 'buy quote UI should leave the pending/loading state' },
    )
    .not.toBe('pending');
  return state;
}

/**
 * POST /buy reuses an existing route for the same (user, asset, no deposit).
 * Prefer two buyable assets on the same blockchain (EVM test users can only buy
 * assets on blockchains they hold); if the seed only has one, create the second
 * route on another user for the same asset.
 *
 * GET /v1/asset returns DESC id order, so the first buyable item may be Cardano/
 * Bitcoin/etc. Anchor on an EVM-chain asset only (same set as global.setup EVM_BLOCKCHAINS).
 */
const EVM_BLOCKCHAINS = new Set(
  'Ethereum;Sepolia;BinanceSmartChain;Arbitrum;Optimism;Polygon;Base;Gnosis;Haqq'.split(';'),
);

async function twoDistinctBuyRoutes(jwt: string, tag: string): Promise<{ buyId: number; newBuyId: number }> {
  const assets = await apiGet<ApiAsset[]>('asset');
  const buyable = assets.filter((a) => a.buyable && !a.comingSoon);
  expect(buyable.length, 'seed must include at least one buyable asset').toBeGreaterThanOrEqual(1);

  // Test users log in with an ethers.Wallet address → user.blockchains is EVM-only.
  // Picking raw buyable[0] can be Cardano/Bitcoin/etc. and yields HTTP 400.
  const evmBuyable = buyable.filter((a) => a.blockchain != null && EVM_BLOCKCHAINS.has(a.blockchain));
  expect(
    evmBuyable.length,
    'seed must include at least one buyable EVM-chain asset (Ethereum/Sepolia/…)',
  ).toBeGreaterThanOrEqual(1);

  const anchor = evmBuyable[0];
  const buy1 = await createBuy(jwt, { assetId: anchor.id });
  // Same blockchain only — user.blockchains is derived from the login wallet
  // (EVM here), so a non-matching asset yields HTTP 400 "Asset blockchain mismatch".
  const secondAsset = buyable.find((a) => a.id !== anchor.id && a.blockchain === anchor.blockchain);
  if (secondAsset) {
    const buy2 = await createBuy(jwt, { assetId: secondAsset.id });
    expect(buy2.buyId).not.toBe(buy1.buyId);
    return { buyId: buy1.buyId, newBuyId: buy2.buyId };
  }

  const otherUser = await createUser({ tag: `${tag}-buy2`, kycLevel: 30, completePersonalData: true });
  const buy2 = await createBuy(otherUser.jwt, { assetId: anchor.id });
  expect(buy2.buyId).not.toBe(buy1.buyId);
  return { buyId: buy1.buyId, newBuyId: buy2.buyId };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe.configure({ mode: 'serial' });

test.describe('Buy flow', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // =========================================================================
  // /buy
  // =========================================================================

  // /buy without a session: shared/buy-signed-out.spec.ts.

  test('/buy: authenticated user sees spend/get form and Buy title', async ({ page }) => {
    const user = await createUser({ tag: 'buy-render', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/buy', user.jwt);

    // Title is a <div> in navigation, not a heading.
    await expect(page.getByText('Buy', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'You spend' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /You get/ })).toBeVisible();
    await expect(spendSection(page).locator('input[type="number"]').first()).toBeVisible();
  });

  test('/buy: only sellable fiats and buyable assets are offered', async ({ page }) => {
    const user = await createUser({ tag: 'buy-select', kycLevel: 30, completePersonalData: true });

    const fiats = await apiGet<ApiFiat[]>('fiat');
    const assets = await apiGet<ApiAsset[]>('asset');
    const sellableFiatNames = new Set(fiats.filter((f) => f.sellable).map((f) => f.name));
    const buyableAssetNames = new Set(assets.filter((a) => a.buyable && !a.comingSoon).map((a) => a.name));

    expect(sellableFiatNames.size, 'seed must include sellable fiats').toBeGreaterThan(0);
    expect(buyableAssetNames.size, 'seed must include buyable assets').toBeGreaterThan(0);

    await openScreen(page, '/buy', user.jwt);
    await expect(page.getByRole('heading', { name: 'You spend' })).toBeVisible();
    // Wait until both dropdowns have hydrated with seed data.
    await expect
      .poll(async () => spendSection(page).locator('button#dropDownButton').count(), { timeout: 20000 })
      .toBeGreaterThan(0);

    const currencyNames = await readOpenDropdownOptions(page, spendSection(page));
    // When only one sellable fiat exists the dropdown is disabled and shows no open panel —
    // fall back to the closed button's visible name.
    if (currencyNames.length === 0) {
      const closed = (await spendSection(page).locator('button#dropDownButton').first().innerText())
        .trim()
        .split('\n')[0]
        ?.trim();
      if (closed && closed !== 'Select...') currencyNames.push(closed);
    }
    expect(currencyNames.length, 'currency dropdown should expose at least one name').toBeGreaterThan(0);
    for (const name of currencyNames) {
      expect(sellableFiatNames.has(name), `offered currency "${name}" must be sellable per GET /v1/fiat`).toBe(true);
    }

    const assetNames = await readOpenSearchDropdownOptions(page, getSection(page));
    if (assetNames.length === 0) {
      // Closed search control shows the selected asset name in the text input value.
      const closed = (await getSection(page).locator('input[type="text"]').first().inputValue()).trim();
      if (closed && closed !== 'Select...') assetNames.push(closed);
    }
    expect(assetNames.length, 'asset dropdown should expose at least one name').toBeGreaterThan(0);
    for (const name of assetNames) {
      // Frontend filters to available blockchains + PUBLIC category; every offered name must still be buyable.
      expect(buyableAssetNames.has(name), `offered asset "${name}" must be buyable per GET /v1/asset`).toBe(true);
    }
  });

  // AMOUNT_TOO_LOW needs transaction_specification.minVolume > 0 for Fiat/CHF In.
  test('/buy: amount below minimum surfaces error (not payment details)', async ({ page }) => {
    test.setTimeout(90000);

    // The transaction specification this check reads is seeded by scripts/up.sh before the API's
    // final start, because TransactionHelper caches it at boot and refreshes only every five
    // minutes — a row written from here would stay invisible for the whole run.
    const spec = await queryOne<{ minVolume: string | number }>(
      `SELECT "minVolume" FROM transaction_specification
       WHERE system = 'Fiat' AND asset = 'CHF' AND direction = 'In' LIMIT 1`,
    );
    expect(Number(spec?.minVolume ?? 0), 'up.sh must have seeded a CHF In minimum volume').toBeGreaterThan(0);

    const user = await createUser({ tag: 'buy-min', kycLevel: 50, completePersonalData: true });
    // null depositLimit at kycLevel 50 → availableTradingLimit 0 → LIMIT_EXCEEDED before min-amount.
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);

    // openScreen cannot take query strings (pathname vs full path comparison would throw).
    await openScreen(page, '/buy', user.jwt);
    await page.goto('/buy?asset-in=CHF&asset-out=ETH&amount-in=0.001&blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy');

    // amount-in=0.001 already set via URL; do not re-fill (would bump quote generation and race the
    // personal-IBAN attempt-and-fallback on PUT /buy/paymentInfos).
    await expect(spendSection(page).locator('input[type="number"]').first()).toHaveValue('0.001');
    const state = await waitForQuoteUi(page, 45000);

    expect(state, 'quote must resolve to an error path, not payment info').not.toBe('payment');
    expect(state).not.toBe('pending');
    await expect(page.getByText(/Entered amount is below minimum deposit of/i)).toBeVisible();
  });

  // Does not depend on live pricing — POST /buy creates the route without Kraken.
  test('/buy: full flow — POST /buy creates a real, active buy route', async () => {
    const user = await createUser({ tag: 'buy-full', kycLevel: 30, completePersonalData: true });

    const buy = await createBuy(user.jwt);
    const row = await waitForRow<{ id: number; active: boolean; userId: number }>(
      `SELECT id, active, "userId" AS "userId" FROM buy WHERE id = $1`,
      [buy.buyId],
    );
    expect(row.userId).toBe(user.userId);
    expect(row.active).toBe(true);
  });

  // Needs kycLevel 50: PUT /buy/paymentInfos requires it for BANK-method CHF quotes (buy.service
  // collectionAccountOrThrow / virtual-iban isUserEligible) so the quote can reach Payment Information.
  test('/buy: full flow — pick CHF/ETH, amount 100, payment info, prove buy row', async ({ page }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-full-ui', kycLevel: 50, completePersonalData: true });
    // See buy-min: null depositLimit at kycLevel 50 → availableTradingLimit 0 → LIMIT_EXCEEDED on any amount.
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100, true));

    await openScreen(page, '/buy', user.jwt);
    await expect(page.getByRole('heading', { name: 'You spend' })).toBeVisible();

    // Drive selection through the real UI.
    await chooseFromSectionDropdown(page, spendSection(page), 'CHF');
    await chooseFromSectionSearchDropdown(page, getSection(page), 'ETH');
    await setSpendAmount(page, '100');

    const state = await waitForQuoteUi(page, 45000);
    expect(state, 'full buy UI must reach Payment Information once pricing is available').toBe('payment');

    await expect(page.getByRole('heading', { name: 'Payment Information' })).toBeVisible();

    await expect.poll(() => capture.get(), { timeout: 15000 }).toBeDefined();
    const apiBuy = required(capture.get(), 'PUT /buy/paymentInfos should have returned a successful body');
    await expectQuoteFeeDisclosure(page, apiBuy, 'buy');

    // Displayed values must match the API response (not hardcoded seed IBANs).
    const ibanCell = dataTableValue(page, 'IBAN');
    await expect(ibanCell).toBeVisible();
    await expectAtMostOneIbanSwitch(page);
    const displayedIban = stripIban(await ibanCell.innerText());
    if (apiBuy.iban) {
      expect(displayedIban).toContain(stripIban(apiBuy.iban).slice(0, 8));
    }

    const amountLabel = apiBuy.currency?.name ? new RegExp(`^Amount in ${apiBuy.currency.name}$`) : /^Amount in /;
    const amountCell = dataTableValue(page, amountLabel);
    await expect(amountCell).toBeVisible();
    const amountText = (await amountCell.innerText()).replace(/[^\d.,-]/g, '');
    if (apiBuy.amount != null) {
      expect(Number(amountText.replace(',', ''))).toBeCloseTo(Number(apiBuy.amount), 2);
    }

    if (apiBuy.remittanceInfo) {
      const remCell = dataTableValue(page, 'Remittance info');
      await expect(remCell).toContainText(apiBuy.remittanceInfo);
    }

    // Prove buy route row exists for this user (created by paymentInfos).
    const buyRow = await waitForRow<{ id: number; active: boolean; userId: number }>(
      `SELECT id, active, "userId" AS "userId"
       FROM buy WHERE "userId" = $1 ORDER BY id DESC LIMIT 1`,
      [user.userId],
      30000,
    );
    expect(buyRow.active).toBe(true);
    expect(buyRow.userId).toBe(user.userId);

    // Confirm transfer → in-place completion (BuyCompletion with mail).
    const confirmBtn = page.getByRole('button', { name: /Click here once you have issued the transfer/i });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();
    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15000 });
    // The stack host is no test host of the app (util/test-network), so the completion offers no simulation.
    await expect(page.getByTestId('test-simulation')).toHaveCount(0);
  });

  // The mail form of the purchase completion (BuyCompletion -> MailEdit) sets the first mail of an account. An address
  // another account holds is answered 409 with ACCOUNT_MERGE_REQUESTED after the merge mail went out; the form then
  // shows the link hint instead of an error.
  test('/buy/success mail form with the address of an existing account shows the link hint', async ({ page }) => {
    test.setTimeout(120000);
    const existing = await createUser({
      tag: 'buy-mail-existing',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const user = await createUser({ tag: 'buy-mail-buyer', kycLevel: 30, completePersonalData: true, language: 'EN' });
    // Starting state: the buyer has no mail yet (createUser always sets one), so the completion offers the mail form.
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET mail = NULL WHERE id = $1`, [user.userDataId]);
      await client.query(
        `UPDATE kyc_step SET status = 'InProgress', result = NULL WHERE "userDataId" = $1 AND name = 'ContactData'`,
        [user.userDataId],
      );
    });

    // The completion a purchase returns to (/buy/success without a card payment id renders BuyCompletion).
    await gotoWithSession(page, '/buy/success', user.jwt);
    const mailInput = page.locator('input[name="email"]');
    await expect(mailInput).toBeVisible({ timeout: 25000 });
    await mailInput.fill(required(existing.mail, 'the existing account must have a mail'));
    await mailInput.blur();

    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByText('Is this email address correct?')).toBeVisible({ timeout: 10000 });
    const saved = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/user/mail'),
    );
    await page.getByRole('button', { name: 'Confirm' }).click();

    expect((await saved).status()).toBe(409);
    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('button', { name: 'OK' })).toBeVisible();

    await waitForRow(
      `SELECT id FROM account_merge
       WHERE ("masterId" = $1 AND "slaveId" = $2) OR ("masterId" = $2 AND "slaveId" = $1)
       ORDER BY id DESC LIMIT 1`,
      [existing.userDataId, user.userDataId],
      20000,
    );
    const mail = await queryOne<{ mail: string | null }>(`SELECT mail FROM user_data WHERE id = $1`, [user.userDataId]);
    expect(mail?.mail, 'the refused address is not set on the buyer').toBeNull();
  });

  // The simulation buttons show only on a DEV/STG/local page host; the page opens through the localhost forwarder.
  test('/buy on a test host: Simulate payment books the bank payment of the confirmed buy', async ({ page }) => {
    test.setTimeout(120000);
    const user = await createUser({ tag: 'buy-simulate', kycLevel: 50, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));
    await ensurePasskeyPage();

    await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/buy?lang=en`, user.jwt);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum&lang=en`);
    await page.waitForLoadState('networkidle');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, 'the buy must reach Payment Information').toBe('payment');
    const apiBuy = required(capture.get(), 'PUT /buy/paymentInfos body');

    await page.getByRole('button', { name: /Click here once you have issued the transfer/i }).click();
    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15000 });
    const simulation = page.getByTestId('test-simulation');
    await expect(simulation.getByText('Test environment only')).toBeVisible();

    const simulated = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && /\/buy\/\d+\/simulatePayment$/.test(new URL(response.url()).pathname),
      { timeout: 30000 },
    );
    await simulation.getByRole('button', { name: 'Simulate payment' }).click();
    expect((await simulated).ok()).toBe(true);
    await expect(
      simulation.getByText('Payment simulated. The purchase is now processed like a real bank transfer.'),
    ).toBeVisible({ timeout: 15000 });
    await expect(simulation.getByRole('button', { name: 'Simulate payment' })).toHaveCount(0);

    // The API booked the incoming transfer of this buy: one credit with its remittance, amount and currency.
    const route = required(
      await queryOne<{ id: number; bankUsage: string }>(
        `SELECT id, "bankUsage" AS "bankUsage" FROM buy WHERE "userId" = $1 ORDER BY id DESC LIMIT 1`,
        [user.userId],
      ),
      'buy route of the user',
    );
    const credits = await queryRows<{ id: number; amount: number; currency: string; creditDebitIndicator: string }>(
      `SELECT id, amount, currency, "creditDebitIndicator" AS "creditDebitIndicator"
       FROM bank_tx WHERE "remittanceInfo" = $1`,
      [route.bankUsage],
    );
    for (const credit of credits) trackRow('bank_tx', credit.id);
    expect(credits).toHaveLength(1);
    expect(Number(credits[0].amount)).toBeCloseTo(Number(apiBuy.amount), 2);
    expect(credits[0].currency).toBe('CHF');
    expect(credits[0].creditDebitIndicator).toBe('CRDT');
  });

  test('/buy and /buy/info: provisional approval exposes bank details without transfer confirmation', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const user = await createUser({
      tag: 'buy-provisional',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // The factory may leave a trade approval behind; the provisional case needs a customer without one.
    await withDb((client) =>
      client.query('UPDATE user_data SET "tradeApprovalDate" = NULL WHERE id = $1', [user.userDataId]),
    );
    const eligibility = await queryOne<{ status: string; tradeApprovalDate: Date | null }>(
      `SELECT status, "tradeApprovalDate" AS "tradeApprovalDate" FROM user_data WHERE id = $1`,
      [user.userDataId],
    );
    expect(['Active', 'NA']).toContain(eligibility?.status);
    expect(eligibility?.tradeApprovalDate).toBeNull();

    await openScreen(page, '/buy', user.jwt);
    const rejectedResponsePromise = page.waitForResponse(
      (response) => {
        if (response.request().method() !== 'PUT' || !response.url().includes('/buy/paymentInfos')) return false;
        if (response.url().includes('/confirm') || response.url().includes('/invoice')) return false;
        return Number(response.request().postDataJSON()?.amount) === 100;
      },
      { timeout: 45000 },
    );
    await page.goto('/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    const rejectedResponse = await rejectedResponsePromise;
    expect(rejectedResponse.status()).toBe(400);
    // Without the flag the API answers exactly as before: the trade-approval check (RecommendationRequired) or,
    // for a wallet with automatic trade approval, the KYC-50 gate of the collection account (KycRequired).
    const rejectedMessage = ((await rejectedResponse.json()) as { message?: string }).message;
    const rejectionHints: Record<string, string> = {
      RecommendationRequired: 'To trade, you need a recommendation from an existing DFX customer.',
      KycRequired:
        'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
    };
    expect(Object.keys(rejectionHints)).toContain(rejectedMessage);
    await expect(page.getByText(rejectionHints[rejectedMessage!])).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment Information' })).toHaveCount(0);

    const { jwt: supportJwt } = await loginAs('Support');
    const approval = await apiPut<{
      id: number;
      provisionalApprovalDate?: string;
      vipUserIds: number[];
    }>(`support/${user.userDataId}/provisionalApproval`, { enabled: true }, { jwt: supportJwt });
    expect(approval.id).toBe(user.userDataId);
    expect(approval.provisionalApprovalDate).toBeTruthy();

    const buyCapture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));
    await page.reload();
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    await expect
      .poll(() => buyCapture.get()?.provisionalApproval, {
        timeout: 10000,
        message: 'PUT /buy/paymentInfos must mark the quote as provisionally approved',
      })
      .toBe(true);
    const buyPaymentInfo = buyCapture.get();
    expect(buyPaymentInfo?.isValid).toBe(false);
    expect(PROVISIONAL_ONBOARDING_ERRORS).toContain(buyPaymentInfo?.error);
    expect(buyPaymentInfo?.iban).toBeTruthy();
    const buyIban = dataTableValue(page, 'IBAN');
    await expect(buyIban).toBeVisible();
    expect(stripIban(await buyIban.innerText())).toContain(stripIban(buyPaymentInfo!.iban!).slice(0, 8));
    await expect(page.getByText(PROVISIONAL_NOTICE, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Click here once you have issued the transfer/i })).toHaveCount(0);

    const infoCapture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));
    await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    await expect
      .poll(() => infoCapture.get()?.provisionalApproval, {
        timeout: 10000,
        message: 'PUT /buy/paymentInfos from /buy/info must mark the quote as provisionally approved',
      })
      .toBe(true);
    const infoPaymentInfo = infoCapture.get();
    expect(infoPaymentInfo?.isValid).toBe(false);
    expect(PROVISIONAL_ONBOARDING_ERRORS).toContain(infoPaymentInfo?.error);
    expect(infoPaymentInfo?.iban).toBeTruthy();
    const infoIban = dataTableValue(page, 'IBAN');
    await expect(infoIban).toBeVisible();
    expect(stripIban(await infoIban.innerText())).toContain(stripIban(infoPaymentInfo!.iban!).slice(0, 8));
    await expect(page.getByText(PROVISIONAL_NOTICE, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Click here once you have issued the transfer/i })).toHaveCount(0);
  });

  test('/buy: a KYC level 0 customer whose quote needs KYC follows "I am already verified with DFX" to /link and returns to /buy with the amount', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-link-kyc0', kycLevel: 0, language: 'EN' });
    await withDb((client) =>
      client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]),
    );

    const activeUserResponsePromise = page.waitForResponse(
      (response) => response.request().method() === 'GET' && /\/v[12]\/user$/.test(new URL(response.url()).pathname),
      { timeout: 20000 },
    );
    const rejectedResponsePromise = page.waitForResponse(
      (response) => {
        if (response.request().method() !== 'PUT') return false;
        if (new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
        return Number(response.request().postDataJSON()?.amount) === 100;
      },
      { timeout: 45000 },
    );

    await gotoWithSession(page, '/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum', user.jwt);
    const [activeUserResponse, rejectedResponse] = await Promise.all([
      activeUserResponsePromise,
      rejectedResponsePromise,
    ]);
    expect(activeUserResponse.ok(), `GET /v2/user returned ${activeUserResponse.status()}`).toBe(true);
    const activeUser = (await activeUserResponse.json()) as { kyc?: { level?: number } };
    expect(activeUser.kyc?.level).toBe(0);
    expect(rejectedResponse.status()).toBe(400);

    const rejectedMessage = ((await rejectedResponse.json()) as { message?: string }).message;
    expect(['KycRequired', 'KycDataRequired']).toContain(rejectedMessage);
    if (rejectedMessage === 'KycRequired') {
      await expect(
        page.getByText(
          'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
          { exact: true },
        ),
      ).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: 'Enter user data', exact: true })).toBeVisible();
    }

    const link = page.getByText('I am already verified with DFX', { exact: true });
    await expect(link).toBeVisible({ timeout: 15000 });
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport();
    await link.click();
    await page.waitForURL((url) => normPath(url.pathname) === '/link', { timeout: 15000 });

    // createUser always sets a mail, so ContactData is complete and /link reaches the no-match result.
    await expect(page.getByText('No matching account was found.', { exact: true })).toBeVisible({ timeout: 20000 });
    await page
      .getByRole('button', { name: 'Back', exact: true })
      .filter({ hasText: /^Back$/ })
      .click();

    await page.waitForURL((url) => normPath(url.pathname) === '/buy', { timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'You spend', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(spendAmountInput(page)).toHaveValue('100');
  });

  test('/buy: a KYC level 30 customer whose quote needs KYC sees no "I am already verified with DFX" link', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const user = await createUser({
      tag: 'buy-link-kyc30',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await withDb((client) =>
      client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]),
    );

    const activeUserResponsePromise = page.waitForResponse(
      (response) => response.request().method() === 'GET' && /\/v[12]\/user$/.test(new URL(response.url()).pathname),
      { timeout: 20000 },
    );
    const rejectedResponsePromise = page.waitForResponse(
      (response) => {
        if (response.request().method() !== 'PUT') return false;
        if (new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
        return Number(response.request().postDataJSON()?.amount) === 100;
      },
      { timeout: 45000 },
    );

    await gotoWithSession(page, '/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum', user.jwt);
    const [activeUserResponse, rejectedResponse] = await Promise.all([
      activeUserResponsePromise,
      rejectedResponsePromise,
    ]);
    expect(activeUserResponse.ok(), `GET /v2/user returned ${activeUserResponse.status()}`).toBe(true);
    const activeUser = (await activeUserResponse.json()) as { kyc?: { level?: number } };
    expect(activeUser.kyc?.level).toBe(30);
    expect(rejectedResponse.status()).toBe(400);

    const rejectedMessage = ((await rejectedResponse.json()) as { message?: string }).message;
    expect(rejectedMessage).toBe('KycRequired');
    await expect(
      page.getByText(
        'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('I am already verified with DFX', { exact: true })).toHaveCount(0);
  });

  // Follows buyPriceEstimate. While it is off, the page shows the notice alone: it asks no public quote and shows no rate
  // and no fee.
  test('/buy: a quote refused until verification still shows amount, rate and fees of the standard quote', async ({
    page,
  }) => {
    const estimateOn = followSwitch('buyPriceEstimate');
    test.setTimeout(90000);
    const user = await createUser({
      tag: 'buy-estimate-kyc30',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await withDb((client) =>
      client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]),
    );

    const rejectedResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/v1/buy/paymentInfos' &&
        Number(response.request().postDataJSON()?.amount) === 300,
      { timeout: 45000 },
    );
    const notice = page.getByText(
      'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
      { exact: true },
    );

    if (!estimateOn) {
      const publicQuotes: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/buy/quote') {
          publicQuotes.push(request.url());
        }
      });
      await gotoWithSession(page, '/buy?asset-in=CHF&asset-out=ETH&amount-in=300&blockchain=Ethereum', user.jwt);
      const refused = await rejectedResponsePromise;
      expect(refused.status()).toBe(400);
      expect(((await refused.json()) as { message?: string }).message).toBe('KycRequired');
      await expect(notice).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: 'Complete KYC', exact: true })).toBeVisible();
      // With the switch on, the page asks the public quote at the moment it shows the notice.
      await page.waitForLoadState('networkidle');
      expect(publicQuotes, 'public quotes asked while buyPriceEstimate is off').toEqual([]);
      await expect(page.locator('details.dfx-wallet-rate-details')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Payment Information' })).toHaveCount(0);
      return;
    }

    const estimateResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/v1/buy/quote' &&
        Number(response.request().postDataJSON()?.amount) === 300,
      { timeout: 45000 },
    );

    await gotoWithSession(page, '/buy?asset-in=CHF&asset-out=ETH&amount-in=300&blockchain=Ethereum', user.jwt);
    const [rejectedResponse, estimateResponse] = await Promise.all([rejectedResponsePromise, estimateResponsePromise]);

    // the account's quote stays refused
    expect(rejectedResponse.status()).toBe(400);
    expect(((await rejectedResponse.json()) as { message?: string }).message).toBe('KycRequired');

    // the price comes from the public quote, asked without the account's token: the standard fee
    expect(estimateResponse.ok(), `PUT /v1/buy/quote returned ${estimateResponse.status()}`).toBe(true);
    // `token: false` of the API client sends an empty Authorization header, never a bearer token
    expect(estimateResponse.request().headers()['authorization'] ?? '').toBe('');
    const estimate = (await estimateResponse.json()) as PaymentInfoPayload & { estimatedAmount: number };

    await expect(getAmountInput(page)).toHaveValue(String(estimate.estimatedAmount));
    await expect(page.getByRole('heading', { name: 'You get about', exact: true })).toBeVisible();
    await expectQuoteFeeDisclosure(page, { ...estimate, currency: { name: 'CHF' } }, 'buy');

    // the notice and its action stay, the purchase cannot start
    await expect(notice).toBeVisible();
    await expect(page.getByRole('button', { name: 'Complete KYC', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment Information' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Click here once you have issued the transfer/i })).toHaveCount(0);
  });

  test('/buy: confirm after already confirmed shows completion, not error', async ({ page }) => {
    test.setTimeout(90000);
    const user = await openQuoteCapableBuy(page, 'buy-409-replay');

    // Identify the exact-price PUT /buy/paymentInfos response by its own request payload
    // (exactPrice: true AND amount === 100) rather than by counting or ordering responses.
    // Pinning the amount too also rules out a still-settling default quote cycle from
    // openQuoteCapableBuy's bare /buy navigation (that cycle quotes the default amount 300,
    // not this test's 100 — see the sibling '/buy: default spend amount stays 300 after quote
    // settlement' test, which needs its own extra wait for exactly this reason).
    const exactPriceResponsePromise = page.waitForResponse(
      (r) => {
        if (r.request().method() !== 'PUT') return false;
        if (!r.url().includes('/buy/paymentInfos')) return false;
        if (r.url().includes('/confirm') || r.url().includes('/invoice')) return false;
        if (!r.ok()) return false;
        const body = r.request().postDataJSON();
        return body?.exactPrice === true && Number(body?.amount) === 100;
      },
      { timeout: 45000 },
    );

    await page.goto('/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, 'quote must reach Payment Information').toBe('payment');

    const exactPriceResponse = await exactPriceResponsePromise;
    const exactQuote = (await exactPriceResponse.json()) as PaymentInfoPayload;
    expect(exactQuote?.id, 'exact-price PUT /buy/paymentInfos should have returned an id').toBeTruthy();

    const confirmBtn = page.getByRole('button', { name: /Click here once you have issued the transfer/i });
    await expect(confirmBtn).toBeEnabled();

    // Confirm once directly against the API — moves the request server-side to WAITING_FOR_PAYMENT,
    // simulating a client that already confirmed but is about to retry (e.g. it missed the first
    // response).
    await apiPut(`buy/paymentInfos/${exactQuote!.id}/confirm`, undefined, { jwt: user.jwt });

    // The UI's own confirm click now hits the real, unmocked backend for the SAME id and must get a
    // genuine 409 ("already confirmed") — assert the response itself, not just the rendered outcome,
    // so this test cannot pass for a reason unrelated to the 409 branch under test.
    const confirmResponsePromise = page.waitForResponse(
      (r) => r.url().includes(`/buy/paymentInfos/${exactQuote!.id}/confirm`) && r.request().method() === 'PUT',
      { timeout: 15000 },
    );
    await confirmBtn.click();
    const confirmResponse = await confirmResponsePromise;
    expect(confirmResponse.status(), "the UI's own confirm call must receive the real 409").toBe(409);

    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15000 });
  });

  async function submitBuyForm(page: Page): Promise<void> {
    const form = page.locator('form').first();
    await expect(form).toBeVisible();
    await form.evaluate((el) => (el as HTMLFormElement).requestSubmit());
  }

  test('/buy: native form submit confirms a final quote', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-form-submit', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    // Payment Information can appear before the exact-price quote is final; confirm()
    // no-ops until then. The CTA is disabled until isQuoteFinal — wait for that, same
    // as the click path.
    const confirmBtn = page.getByRole('button', { name: /Click here once you have issued the transfer/i });
    await expect(confirmBtn).toBeEnabled();

    await submitBuyForm(page);
    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15000 });
  });

  test('/buy: native form submit does not confirm after spend is cleared', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-form-submit-cleared', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');

    await clearNumberInput(spendAmountInput(page));
    await expect.poll(async () => spendAmountInput(page).inputValue(), { timeout: 8000 }).toBe('');

    await submitBuyForm(page);
    await expect(page.getByText(/Nice! You are all set!/i)).toHaveCount(0);
    await expect(spendAmountInput(page)).toHaveValue('');
  });

  async function openChfEthAmountIn(page: Page, tag: string, amountIn: string) {
    await openQuoteCapableBuy(page, tag);
    await page.goto(`/buy?asset-in=CHF&asset-out=ETH&amount-in=${amountIn}&blockchain=Ethereum`);
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy');
    await expect(spendAmountInput(page)).toHaveValue(amountIn);
  }

  test('/buy: default spend amount stays 300 after quote settlement', async ({ page }) => {
    test.setTimeout(90000);
    await openQuoteCapableBuy(page, 'buy-default-300');

    await expect(spendAmountInput(page)).toHaveValue('300');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, 'default 300 must leave the loading spinner').not.toBe('pending');
    // Exact-price used to write 299.98 back into the spend field. The default side stays 300
    // even when the quote itself is limit/min (seed limits can reject 300).
    await expect(spendAmountInput(page)).toHaveValue('300');
  });

  test('/buy: clearing the spend amount keeps the field empty (no cross-side refill)', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-clear-spend', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    await expect(spendAmountInput(page)).toHaveValue('100');

    await clearNumberInput(spendAmountInput(page));

    await expect
      .poll(
        async () => {
          const value = await spendAmountInput(page).inputValue();
          const paymentVisible = await page
            .getByRole('heading', { name: 'Payment Information' })
            .isVisible()
            .catch(() => false);
          return { value, paymentVisible };
        },
        { timeout: 8000, message: 'cleared spend amount must stay empty and must not refill from the target side' },
      )
      .toEqual({ value: '', paymentVisible: false });
  });

  test('/buy: switching currency after clearing spend does not refill the field', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-clear-fx', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');

    await clearNumberInput(spendAmountInput(page));
    await expect.poll(async () => spendAmountInput(page).inputValue(), { timeout: 8000 }).toBe('');

    await chooseFromSectionDropdown(page, spendSection(page), 'EUR');

    await expect
      .poll(async () => spendAmountInput(page).inputValue(), {
        timeout: 8000,
        message: 'cleared spend amount must stay empty after a currency change',
      })
      .toBe('');
  });

  test('/buy: retyping a custom spend amount quotes exactly that amount', async ({ page }) => {
    test.setTimeout(90000);
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(150));
    await openChfEthAmountIn(page, 'buy-retype-150', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');

    await clearNumberInput(spendAmountInput(page));
    await expect.poll(async () => spendAmountInput(page).inputValue(), { timeout: 8000 }).toBe('');

    await setSpendAmount(page, '150');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, 'retyped 150 must reach Payment Information').toBe('payment');
    await expect(spendAmountInput(page)).toHaveValue('150');

    await expect
      .poll(() => capture.get()?.amount, {
        timeout: 10000,
        message: 'PUT /buy/paymentInfos must quote the retyped amount',
      })
      .toBeCloseTo(150, 2);
  });

  test('/buy: clearing the target amount keeps it empty', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-clear-target', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    await expect(getAmountInput(page)).not.toHaveValue('');

    await clearNumberInput(getAmountInput(page));

    await expect
      .poll(
        async () => {
          const value = await getAmountInput(page).inputValue();
          const paymentVisible = await page
            .getByRole('heading', { name: 'Payment Information' })
            .isVisible()
            .catch(() => false);
          return { value, paymentVisible };
        },
        { timeout: 8000, message: 'cleared target amount must stay empty and must not refill from the spend side' },
      )
      .toEqual({ value: '', paymentVisible: false });
  });

  test('/buy: amount-in deep link is used instead of default 300', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-amount-in', '100');
    const state = await waitForQuoteUi(page, 45000);
    expect(state).not.toBe('pending');
    await expect(spendAmountInput(page)).toHaveValue('100');
  });

  test('/buy: switching currency after a quote invalidates payment information', async ({ page }) => {
    test.setTimeout(90000);
    await openChfEthAmountIn(page, 'buy-fx-switch', '100');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    await expect(page.getByRole('heading', { name: 'Payment Information' })).toBeVisible();

    await chooseFromSectionDropdown(page, spendSection(page), 'EUR');

    await expect(page.getByRole('heading', { name: 'Payment Information' })).toHaveCount(0);
  });

  // SEC-074: a link that carries a session and hide-target-selection opened as a page of its own must show the
  // address that receives the asset; the flag is a setting of an embedding partner only and is never stored.
  test('/buy: a link with hide-target-selection opened as a page of its own still shows the receiving address', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const author = await createUser({ tag: 'buy-hide-target-link', kycLevel: 50, completePersonalData: true });
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));

    await page.goto(
      `/buy?session=${encodeURIComponent(author.jwt)}&hide-target-selection=true` +
        '&asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum&lang=en',
    );
    await page.waitForLoadState('networkidle');
    expect(await waitForQuoteUi(page, 45000)).toBe('payment');
    expect(capture.get()?.iban, 'PUT /buy/paymentInfos must have answered for the route of the link').toBeTruthy();

    // The address selection stays, showing the address of the session the link brought.
    const addressSelection = getSection(page).locator('button#dropDownButton');
    await expect(addressSelection).toBeVisible();
    await expect(addressSelection).toContainText(new RegExp(author.address.slice(0, 8), 'i'));
    await expect(page.getByTestId('receiving-address')).toHaveCount(0);

    // Nothing of the flag is kept for later visits, and the address bar no longer carries it.
    const stored = await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'));
    expect(stored ?? '').not.toContain('hideTargetSelection');
    expect(new URL(page.url()).searchParams.has('hide-target-selection')).toBe(false);

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(getSection(page).locator('button#dropDownButton')).toBeVisible({ timeout: 20000 });
  });

  test('/buy framed by a partner with hide-target-selection shows the receiving address read-only', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const frontend = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';
    const user = await createUser({ tag: 'buy-hide-target-frame', kycLevel: 50, completePersonalData: true });

    // The embedding partner: a page on another origin that frames the app (fixtures/embedder.ts).
    const embedder = await startEmbedder(page);
    const app = await embedder.frame(
      `${frontend}/buy?session=${encodeURIComponent(user.jwt)}&hide-target-selection=true` +
        '&asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum&lang=en',
    );

    await expect(app.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 45000 });

    // The partner hid the selection; the customer still reads the whole receiving address.
    const receivingAddress = app.getByTestId('receiving-address');
    await expect(receivingAddress).toBeVisible();
    await expect(receivingAddress).toContainText('Receiving address');
    await expect(receivingAddress).toContainText(new RegExp(user.address, 'i'));
    const appGetSection = app.locator('h2', { hasText: /You get/ }).locator('..');
    await expect(appGetSection.locator('button#dropDownButton')).toHaveCount(0);

    // The flag holds for this framed page only: it is not stored.
    const appFrame = required(page.frame({ url: (url) => url.origin === new URL(frontend).origin }), 'app frame');
    const stored = await appFrame.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'));
    expect(stored ?? '').not.toContain('hideTargetSelection');
  });

  // =========================================================================
  // /buy/info
  // =========================================================================

  // Ci only: the screen sets "Missing required information" on mount and shows it with ErrorHint, which reports every
  // error it shows to the API (POST /v1/log/clientError), a write. Only the guard's navigation, batched with that state
  // update, keeps the report from being sent; a shared test must not stay read-only by timing.
  test('/buy/info: a logged-out user is sent through the root according to rootLoginRedirect', async ({ page }) => {
    await page.goto('/buy/info');
    await page.waitForLoadState('networkidle');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'logged-out /buy/info must go through the root (useAddressGuard default /)',
        timeout: 15000,
      })
      .toBe(followSwitch('rootLoginRedirect') ? '/login' : '/');
  });

  test('/buy/info: missing required params shows exact error string', async ({ page }) => {
    const user = await createUser({ tag: 'buy-info-miss', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/buy/info', user.jwt);

    // Literal English string, not translated (setErrorMessage('Missing required information')).
    await expect(page.getByText('Missing required information')).toBeVisible();
  });

  test('/buy/info: with asset-in/asset-out/amount-in shows Payment Information or handled error', async ({ page }) => {
    test.setTimeout(90000);
    // kycLevel 50 required for PUT /buy/paymentInfos on BANK-method CHF (same as full buy UI flow).
    const user = await createUser({ tag: 'buy-info-ok', kycLevel: 50, completePersonalData: true });
    // See buy-min: null depositLimit at kycLevel 50 → availableTradingLimit 0 → LIMIT_EXCEEDED on any amount.
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));

    await openScreen(page, '/buy', user.jwt);
    // Session already in localStorage; openScreen cannot carry query params.
    await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy/info');

    const state = await waitForQuoteUi(page, 45000);
    expect(state, `expected Payment Information for CHF/ETH/100 with kycLevel 50 (got ${state})`).toBe('payment');

    const apiBuy = capture.get();
    const ibanCell = dataTableValue(page, 'IBAN');
    await expect(ibanCell).toBeVisible();
    await expectAtMostOneIbanSwitch(page);
    if (apiBuy?.iban) {
      expect(stripIban(await ibanCell.innerText())).toContain(stripIban(apiBuy.iban).slice(0, 8));
    }
    await expect(page.getByRole('button', { name: /Click here once you have issued the transfer/i })).toBeVisible();
  });

  // =========================================================================
  // Personal IBAN offer and collection account follow the API (GET /fiat personalIbanAvailable, /v2/user
  // capabilities.canRequestPersonalIban, quote collectionAccount and collectionPaymentRequest)
  // =========================================================================

  /**
   * Whether a request is a PUT /buy/paymentInfos for the named currency. /buy sends a quote of its own default currency
   * before the case opens /buy/info, so the cases look only at the quotes of their own currency.
   */
  function isQuoteRequestFor(request: Request, currency: string): boolean {
    if (new URL(request.url()).pathname !== '/v1/buy/paymentInfos' || request.method() !== 'PUT') return false;
    const body = request.postDataJSON() as { currency?: { name?: unknown } } | null;
    return body?.currency?.name === currency;
  }

  /** The PUT /buy/paymentInfos request bodies the page sends for the named currency. */
  function recordQuoteRequests(page: Page, currency: string): Record<string, unknown>[] {
    const requests: Record<string, unknown>[] = [];
    page.on('request', (request) => {
      if (isQuoteRequestFor(request, currency)) requests.push(request.postDataJSON() as Record<string, unknown>);
    });
    return requests;
  }

  /** The answer to the first PUT /buy/paymentInfos the page sends for the named currency. */
  function quoteResponseFor(page: Page, currency: string): Promise<Response> {
    return page.waitForResponse((response) => isQuoteRequestFor(response.request(), currency), { timeout: 45000 });
  }

  test('/buy/info: a personal IBAN is requested for a currency GET /fiat flags', async ({ page }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-piban-flagged', kycLevel: 50, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const fiats = await apiGet<(ApiFiat & { personalIbanAvailable?: unknown })[]>('fiat');
    const chf = required(
      fiats.find((fiat) => fiat.name === 'CHF'),
      'CHF in GET /fiat',
    );
    expect(chf.personalIbanAvailable, 'GET /fiat offers a personal IBAN for CHF').toBe(true);

    await openScreen(page, '/buy', user.jwt);
    const requests = recordQuoteRequests(page, 'CHF');
    const answer = quoteResponseFor(page, 'CHF');
    await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum&personal-iban=frick');
    await answer;

    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.personalIbanProvider).toBe('Frick');
  });

  test('/buy/info: no personal IBAN is requested for a currency GET /fiat flags without one', async ({ page }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-piban-unflagged', kycLevel: 50, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const fiats = await apiGet<(ApiFiat & { personalIbanAvailable?: unknown })[]>('fiat');
    // scripts/up.sh offers AED on the buy screen, a priced currency without a personal IBAN.
    const unflagged = required(
      fiats.find((fiat) => fiat.name === 'AED'),
      'AED in GET /fiat',
    );
    expect(unflagged.sellable, 'GET /fiat offers AED on the buy screen').toBe(true);
    expect(unflagged.personalIbanAvailable, 'GET /fiat offers no personal IBAN for AED').toBe(false);

    await openScreen(page, '/buy', user.jwt);
    const requests = recordQuoteRequests(page, 'AED');
    const answer = quoteResponseFor(page, 'AED');
    await page.goto(
      `/buy/info?asset-in=${unflagged.name}&asset-out=ETH&amount-in=100&blockchain=Ethereum&personal-iban=frick`,
    );
    const response = await answer;

    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request).not.toHaveProperty('personalIbanProvider');
    // The API names no account for a bank transfer in a currency without a personal IBAN, so the screen shows no
    // payment details at all rather than an account of another currency.
    expect(response.status()).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('PersonalIbanCurrencyNotSupported');
    await expect(page.getByText('PersonalIbanCurrencyNotSupported').first()).toBeVisible({ timeout: 45000 });
    await expect(page.getByText('IBAN', { exact: true })).toHaveCount(0);
  });

  /** An active personal IBAN of the account at the named bank for CHF, as the issuance would store it. */
  async function seedPersonalIban(userDataId: number, bankName: string, iban: string): Promise<void> {
    const bank = required(
      await queryOne<{ id: number }>(`SELECT id FROM bank WHERE name = $1 AND currency = 'CHF' ORDER BY id LIMIT 1`, [
        bankName,
      ]),
      `a ${bankName} CHF bank row in the seed`,
    );
    const chf = required(await queryOne<{ id: number }>(`SELECT id FROM fiat WHERE name = 'CHF'`), 'CHF in fiat');
    const row = required(
      await queryOne<{ id: number }>(
        `INSERT INTO virtual_iban (iban, "currencyId", active, status, "userDataId", "bankId", "activatedAt")
         VALUES ($1, $2, true, 'Active', $3, $4, now()) RETURNING id`,
        [iban, chf.id, userDataId, bank.id],
      ),
      'the seeded virtual_iban row',
    );
    trackRow('virtual_iban', row.id);
  }

  test('/buy/info: next to a personal IBAN DFX holds, the collection account and BIC shown are the ones the quote names', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-collection', kycLevel: 50, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    await seedPersonalIban(
      user.userDataId,
      'Bank Frick',
      ibanOf('LI', `088110${String(user.userDataId).padStart(11, '0')}`),
    );
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));

    await openScreen(page, '/buy', user.jwt);
    // No `personal-iban=frick` here: an explicit Frick selector makes the API ask Bank Frick's vIBAN service first,
    // which this stack does not run, so the quote falls back to the collection account alone. Without a selector the
    // quote serves the personal IBAN the account already holds.
    await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, `expected Payment Information for CHF/ETH/100 with kycLevel 50 (got ${state})`).toBe('payment');

    const quote = required(capture.get(), 'the PUT /buy/paymentInfos answer') as PaymentInfoPayload & {
      isPersonalIban?: boolean;
      collectionAccount?: { iban: string; bic: string };
    };
    expect(quote.isPersonalIban).toBe(true);
    const collectionAccount = required(quote.collectionAccount, 'the collection account of the quote');

    await page.getByRole('button', { name: 'Show collection IBAN' }).click();
    await expect
      .poll(async () => stripIban(await dataTableValue(page, 'IBAN').innerText()))
      .toBe(stripIban(collectionAccount.iban));
    await expect(dataTableValue(page, 'BIC')).toContainText(collectionAccount.bic);
  });

  test('/buy/info: the screen offers a collection account exactly when the quote names one', async ({ page }) => {
    test.setTimeout(90000);
    const user = await createUser({ tag: 'buy-collection-none', kycLevel: 50, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    const capture = attachPaymentInfoCapture(page, chfEthQuoteRequest(100));

    await openScreen(page, '/buy', user.jwt);
    await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
    const state = await waitForQuoteUi(page, 45000);
    expect(state, `expected Payment Information for CHF/ETH/100 with kycLevel 50 (got ${state})`).toBe('payment');

    const quote = required(capture.get(), 'the PUT /buy/paymentInfos answer') as PaymentInfoPayload & {
      isPersonalIban?: boolean;
      collectionAccount?: unknown;
    };
    // The API names a collection account only next to a personal IBAN.
    if (quote.isPersonalIban !== true) expect(quote.collectionAccount).toBeUndefined();
    await expect(page.getByRole('button', { name: 'Show collection IBAN' })).toHaveCount(
      quote.collectionAccount ? 1 : 0,
    );
  });

  test('/buy/info: the automatic Frick default for a legacy Yapeal holder follows canRequestPersonalIban', async ({
    page,
  }) => {
    test.setTimeout(120000);
    // Only the quotes of /buy/info opened below. /buy, opened first for the session, asks a quote of its own default
    // (300 in the account's currency, EUR) after a debounce of 500 ms: whether it leaves before /buy/info opens is a
    // matter of timing, and in EUR it rightly names no provider, because the Yapeal row is for CHF.
    const requests: Record<string, unknown>[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname !== '/v1/buy/paymentInfos' || request.method() !== 'PUT') return;
      const body = request.postDataJSON() as Record<string, unknown>;
      if (matchesQuoteRequest(body, chfEthQuoteRequest(100))) requests.push(body);
    });

    for (const kycLevel of [50, 30] as const) {
      const user = await createUser({ tag: `buy-piban-cap${kycLevel}`, kycLevel, completePersonalData: true });
      await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
      await seedPersonalIban(
        user.userDataId,
        'Yapeal',
        ibanOf('CH', `00762${String(user.userDataId).padStart(12, '0')}`),
      );
      const { capabilities } = await apiGet<{ capabilities?: { canRequestPersonalIban?: unknown } }>('user', {
        jwt: user.jwt,
        version: 'v2',
      });
      expect(capabilities?.canRequestPersonalIban, `level ${kycLevel}`).toBe(kycLevel >= 50);

      requests.length = 0;
      await openScreen(page, '/buy', user.jwt);
      await page.goto('/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
      await expect.poll(() => requests.length, { timeout: 45000 }).toBeGreaterThan(0);

      if (capabilities?.canRequestPersonalIban === true) {
        expect(requests[0].personalIbanProvider).toBe('Frick');
      } else {
        // The page has shown the answer to the quote before nothing is asserted.
        await waitForQuoteUi(page, 45000);
        for (const request of requests) expect(request).not.toHaveProperty('personalIbanProvider');
        await expect(page.getByRole('button', { name: 'Show Bank Frick IBAN' })).toHaveCount(0);
      }
    }
  });

  // =========================================================================
  // /buy/success
  // =========================================================================

  // /buy/success without a session: shared/buy-payment-result.spec.ts.

  test('/buy/success: user with mail sees Done! completion copy', async ({ page }) => {
    // createUser sets a mail by default → hasMail branch of BuyCompletion.
    const user = await createUser({ tag: 'buy-success', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/buy/success', user.jwt);

    await expect(page.getByText('Done!', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Nice! You are all set! Give us a minute to handle your transaction.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
  });

  // =========================================================================
  // /buy/failure
  // =========================================================================

  // /buy/failure without a session, with Retry: shared/buy-payment-result.spec.ts.

  test('/buy/failure: also renders when authenticated', async ({ page }) => {
    const { jwt } = await loginAs('User');
    await openScreen(page, '/buy/failure', jwt);
    await expect(page.getByText('Your payment has failed. Please try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  // =========================================================================
  // /buy/personal-iban
  // =========================================================================

  // Ci only: without `currency` the screen sets its missing-currency message on mount and shows it with ErrorHint, which
  // reports every error it shows to the API (POST /v1/log/clientError), a write. Only the guard's navigation keeps the
  // report from being sent; a shared test must not stay read-only by timing.
  test('/buy/personal-iban: logged-out user is redirected to /login', async ({ page }) => {
    await page.goto('/buy/personal-iban');
    await page.waitForLoadState('networkidle');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'logged-out /buy/personal-iban must redirect to /login',
        timeout: 15000,
      })
      .toBe('/login');
  });

  test('/buy/personal-iban: without currency shows missing-currency error', async ({ page }) => {
    const user = await createUser({ tag: 'piban-nocur', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/buy/personal-iban', user.jwt);

    await expect(page.getByText('Personal IBAN', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Generate Personal IBAN' })).toBeVisible();
    await expect(page.getByText('No currency specified. Please go back and select a currency.')).toBeVisible();
  });

  test('/buy/personal-iban: kycLevel < 50 with currency=CHF asks to complete verification', async ({ page }) => {
    const user = await createUser({ tag: 'piban-low', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/buy', user.jwt);
    await page.goto('/buy/personal-iban?currency=CHF');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy/personal-iban');

    await expect(
      page.getByText(
        'To generate a personal IBAN, we need some additional information from you. Please complete the verification process.',
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Complete verification' })).toBeVisible();
  });

  test('/buy/personal-iban: kycLevel >= 50 with currency=CHF — observe success or error', async ({ page }) => {
    const user = await createUser({ tag: 'piban-high', kycLevel: 50, completePersonalData: true });

    await openScreen(page, '/buy', user.jwt);
    await page.goto('/buy/personal-iban?currency=CHF');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy/personal-iban');

    // Downstream personal-IBAN issuance may be mocked; assert whatever the real page shows.
    // Assertion keeps the full union; TS CFA would otherwise keep 'pending' (poll mutates in a nested closure).
    let outcome = 'pending' as 'success' | 'error' | 'kyc' | 'loading' | 'pending';
    await expect
      .poll(
        async () => {
          if (
            await page
              .getByText(/Your personal IBAN for CHF/i)
              .isVisible()
              .catch(() => false)
          ) {
            outcome = 'success';
            return outcome;
          }
          if (
            await page
              .getByText('Something went wrong')
              .isVisible()
              .catch(() => false)
          ) {
            outcome = 'error';
            return outcome;
          }
          if (
            await page
              .getByText(/complete the verification process/i)
              .isVisible()
              .catch(() => false)
          ) {
            outcome = 'kyc';
            return outcome;
          }
          if (
            await page
              .getByText('Generating your personal IBAN')
              .isVisible()
              .catch(() => false)
          ) {
            outcome = 'loading';
            return outcome;
          }
          return 'pending';
        },
        { timeout: 30000 },
      )
      .not.toBe('pending');

    // One named outcome, not a set. Accepting success, any ErrorHint and the KYC gate alike meant
    // a regression anywhere in this flow still passed. Measured against this stack, no provider is
    // seeded for CHF, and the API reports that as the QuoteError code `PersonalIbanIssuanceFailed`,
    // which the page renders below the generic ErrorHint. That code is what this asserts: a different
    // error, or a silent success, now fails the test.
    // Seed a personal-IBAN provider and this becomes an assertion on the generated IBAN instead.
    expect(outcome, `personal-IBAN request must reach an outcome (got ${outcome})`).toBe('error');
    await expect(page.getByText('PersonalIbanIssuanceFailed')).toBeVisible();
  });

  // =========================================================================
  // /buyCrypto/update
  // =========================================================================

  test('/buyCrypto/update: non-Admin is redirected away', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Admin', '/buyCrypto/update'))) return;
    const { jwt } = await loginAs('User');
    await gotoWithSession(page, '/buyCrypto/update', jwt);
    await page.waitForLoadState('networkidle');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'User must be redirected away from /buyCrypto/update (useAdminGuard)',
        timeout: 15000,
      })
      .not.toBe('/buyCrypto/update');
  });

  test('/buyCrypto/update: Admin can open form with BuyCrypto ID and New Buy ID fields', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Admin', '/buyCrypto/update'))) return;
    const { jwt } = await loginAs('Admin');

    await openScreen(page, '/buyCrypto/update', jwt);

    await expect(page.getByText('Update Buy Route', { exact: true }).first()).toBeVisible();
    // StyledInput labels are not htmlFor-linked; placeholders are the stable anchors.
    await expect(page.getByText('BuyCrypto ID', { exact: true })).toBeVisible();
    await expect(page.getByText('New Buy ID', { exact: true })).toBeVisible();
    await expect(page.getByPlaceholder('Transaction ID')).toBeVisible();
    await expect(page.getByPlaceholder('Buy Route ID')).toBeVisible();

    const save = page.getByRole('button', { name: 'Save' });
    await expect(save).toBeVisible();
    await expect(save).toBeDisabled();
  });

  test('/buyCrypto/update: Admin save updates buyId and shows Saved', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Admin', '/buyCrypto/update'))) return;
    test.setTimeout(90000);
    const { jwt: adminJwt } = await loginAs('Admin');

    const user = await createUser({ tag: 'bc-upd', kycLevel: 30, completePersonalData: true });
    const { buyId: buy1Id, newBuyId } = await twoDistinctBuyRoutes(user.jwt, 'bc-upd');

    const tx = await createTransaction({
      tag: 'bc-upd',
      state: 'pending_buy',
      userId: user.userId,
      userDataId: user.userDataId,
      jwt: user.jwt,
      buyId: buy1Id,
    });
    expect(tx.buyCryptoId).toBeTruthy();

    const before = await queryOne<{ buyId: number }>(`SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1`, [
      tx.buyCryptoId,
    ]);
    expect(before?.buyId).toBe(buy1Id);

    await openScreen(page, '/buyCrypto/update', adminJwt);

    await page.getByPlaceholder('Transaction ID').fill(String(tx.buyCryptoId));
    await page.getByPlaceholder('Buy Route ID').fill(String(newBuyId));

    const save = page.getByRole('button', { name: 'Save' });
    await expect(save).toBeEnabled();
    await save.click();

    // staffKycClearance is seeded in global.setup for harness Admin; save should succeed.
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15000 });
    const updated = await waitForRow<{ buyId: number }>(
      `SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1 AND "buyId" = $2`,
      [tx.buyCryptoId, newBuyId],
      15000,
    );
    expect(updated.buyId).toBe(newBuyId);
  });
});
