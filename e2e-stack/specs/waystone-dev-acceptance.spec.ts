import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { expectDesk, installPrfAuthenticator, loginWallet, registerWallet } from './fixtures/passkey-wallet';

/**
 * Acceptance of the Waystone network of the passkey wallet (DFXswiss/app#2283) with two real wallets on the official
 * public test network of waystone.info, as DEV runs it: the deployed app on https://dev-app.dfx.swiss, wallet-api of DEV
 * in the shared mode (DFXswiss/wallet-api#224) and the stable Waystone wallet of @dfx.swiss/wallet
 * (DFXswiss/packages#387). Nothing is stubbed: the browser registers two new passkey wallets with real WebAuthn
 * ceremonies, wallet-api pays each its welcome grant on the chain, and the two wallets pay each other through the
 * wallet's own screens with the established payment confirmation.
 *
 * Why not the harness: the harness's DEV relying party (fixtures/hosted-wallet.ts) runs wallet-api of DEV against the
 * harness's own Bitcoin regtest chain, which is no Waystone node and has no operator reserve; the shared mode, the
 * welcome grant and a P2MR payment need the Waystone network itself. No fully isolated Waystone node path exists yet.
 *
 * Opt-in only. This file runs in no default run and in no CI job: playwright.config.ts adds its project `waystone-dev`
 * only while `E2E_WAYSTONE_DEV_ACCEPTANCE=1` is set, and the `chromium` project ignores it. Run it by hand, from a
 * machine that reaches the internet, after the app with this change is deployed to DEV:
 *
 *   cd e2e-stack && E2E_WAYSTONE_DEV_ACCEPTANCE=1 npx playwright test --project waystone-dev
 *
 * Tier guard: the target is fixed to the DEV host; no variable points it elsewhere, and the run stops before any
 * request when the page is not that host or when the wallet does not name the shared mode. It creates two fresh wallets
 * of its own and touches no other account. It writes no session, key, recovery word or address to a file or a log:
 * the passkeys live in the virtual authenticators of two browser contexts that are closed at the end, and the
 * assertions name amounts and states only.
 *
 * Until the deployment it is unexecuted; a green run of it is the acceptance, a skipped or absent run proves nothing.
 */

const DEV_ORIGIN = 'https://dev-app.dfx.swiss';
const DEV_HOST = 'dev-app.dfx.swiss';

/** Blocks on the public test network take minutes; the welcome grant waits for the operator's signer as well. */
const CHAIN_WAIT_MS = 30 * 60_000;

/** The welcome grant (DFXswiss/wallet-api#224, WELCOME_GRANT_SATS) and the fee of a payment (the package's check). */
const GRANT_SATS = 10_000;
const FEE_SATS = 1_000;

type Wallet = { context: BrowserContext; page: Page };

function optedIn(): void {
  if (process.env.E2E_WAYSTONE_DEV_ACCEPTANCE !== '1') {
    throw new Error('The Waystone DEV acceptance runs only with E2E_WAYSTONE_DEV_ACCEPTANCE=1 (see the head of this file).');
  }
}

function section(page: Page): Locator {
  return page.getByRole('region', { name: 'Waystone' });
}

/** The section in the shared mode: the official network's name, before anything else is asserted. */
async function expectShared(page: Page): Promise<void> {
  expect(new URL(page.url()).hostname, 'the run stays on the DEV host').toBe(DEV_HOST);
  await expect(section(page).getByTestId('waystone-network-name')).toHaveText(
    'Official public test network of waystone.info',
    { timeout: 120_000 },
  );
}

/** A new wallet on its own device (browser context and virtual authenticator with PRF), registered as a visitor does. */
async function newWallet(browser: Browser, name: string): Promise<Wallet> {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await installPrfAuthenticator(page);
  await page.goto(`${DEV_ORIGIN}/wallet?lang=en`);
  expect(new URL(page.url()).hostname).toBe(DEV_HOST);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
  await registerWallet(page, name);
  await expectShared(page);
  return { context, page };
}

async function confirmedBalance(page: Page, sats: number): Promise<void> {
  await expect(section(page).getByTestId('waystone-balance')).toHaveText(`${sats} sats`, { timeout: CHAIN_WAIT_MS });
  await expect(section(page).getByTestId('waystone-balance-unconfirmed')).toHaveCount(0);
}

/** The wallet's Waystone address from its Receive sheet, with the QR code and Copy checked. */
async function receiveAddress(page: Page): Promise<string> {
  await section(page).getByRole('button', { name: 'Receive', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Receive on Waystone' });
  const address = (await sheet.getByTestId('waystone-receive-address').innerText()).trim();
  expect(address).toMatch(/^bcrt1z[02-9ac-hj-np-z]+$/);
  await expect(sheet.getByTestId('waystone-receive-qr').locator('svg, canvas, img').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(sheet.getByTestId('waystone-receive-copy-status')).toHaveText('Address copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  return address;
}

/** Opens Send on Waystone and enters the destination by hand; returns the sheet at the amount step. */
async function sendTo(page: Page, destination: string): Promise<Locator> {
  await section(page).getByRole('button', { name: 'Send', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Send on Waystone' });
  await sheet.getByRole('button', { name: 'Enter', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Waystone address' }).fill(destination);
  await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(sheet.getByTestId('waystone-send-destination')).toHaveText(destination);
  return sheet;
}

/**
 * The amount step to the review of the payment the package checked, with its fee and total, and its change where the
 * coins leave no choice (wallet-api picks the coins; a wallet with one coin, or a payment of all its coins, has one
 * possible change).
 */
async function reviewOf(sheet: Locator, amountSats: number, changeSats?: number): Promise<Locator> {
  await sheet.getByLabel('Amount in sats (at least 1000)').fill(String(amountSats));
  await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
  const review = sheet.getByTestId('waystone-review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(sheet.getByTestId('waystone-review-fee')).toHaveText(`${FEE_SATS} sats`);
  await expect(review).toContainText(`${amountSats + FEE_SATS} sats`);
  if (changeSats !== undefined) await expect(review).toContainText(`${changeSats} sats`);
  return review;
}

/** A payment from `from` to `to`, confirmed with the wallet's passkey; resolves once it is pending. */
async function pay(from: Page, to: string, amountSats: number, changeSats?: number): Promise<void> {
  const sheet = await sendTo(from, to);
  await reviewOf(sheet, amountSats, changeSats);
  await sheet.getByTestId('waystone-confirm').click();
  await expect(sheet.getByRole('heading', { name: 'The payment is pending.' })).toBeVisible({ timeout: 120_000 });
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
}

test.describe.configure({ mode: 'serial' });

test.describe('Waystone on DEV: two wallets on the official public test network of waystone.info', () => {
  let a: Wallet;
  let b: Wallet;
  let addressA: string;
  let addressB: string;

  test.beforeAll(() => {
    optedIn();
  });

  test.afterAll(async () => {
    await a?.context.close();
    await b?.context.close();
  });

  test('two new wallets open /wallet in the shared mode and each gets its welcome grant once, on the chain', async ({
    browser,
  }) => {
    test.setTimeout(CHAIN_WAIT_MS + 10 * 60_000);
    const run = Date.now().toString(36);
    a = await newWallet(browser, `Waystone A ${run}`);
    b = await newWallet(browser, `Waystone B ${run}`);
    addressA = await receiveAddress(a.page);
    addressB = await receiveAddress(b.page);
    expect(addressA).not.toBe(addressB);

    for (const wallet of [a, b]) {
      // The grant is wallet-api's state; the balance counts its coin only once it is confirmed on the chain.
      const grant = section(wallet.page).getByTestId('waystone-grant');
      await expect(grant).toBeVisible();
      await expect(grant).toHaveAttribute('data-status', 'confirmed', { timeout: CHAIN_WAIT_MS });
      await confirmedBalance(wallet.page, GRANT_SATS);
      await expect(
        section(wallet.page).locator('[data-testid="waystone-incoming-row"][data-kind="welcomeGrant"]'),
      ).toHaveCount(1);
      await expect(section(wallet.page).getByTestId('waystone-coin')).toHaveCount(1);
      await expect(section(wallet.page).getByTestId('waystone-coin')).toContainText('confirmations');
    }
  });

  test('a reload keeps the stable address, the balance and the one grant', async () => {
    for (const [wallet, address] of [
      [a, addressA],
      [b, addressB],
    ] as const) {
      await wallet.page.reload();
      if (await wallet.page.getByText('Log in with your passkey').isVisible()) await loginWallet(wallet.page);
      await expectDesk(wallet.page);
      await expectShared(wallet.page);
      await confirmedBalance(wallet.page, GRANT_SATS);
      expect(await receiveAddress(wallet.page)).toBe(address);
      await expect(
        section(wallet.page).locator('[data-testid="waystone-incoming-row"][data-kind="welcomeGrant"]'),
      ).toHaveCount(1);
    }
  });

  test('A pays B 3000 sats with a fee of 1000, and B pays A 2000 back: 8000 and 10000 sats in the end', async () => {
    test.setTimeout(3 * CHAIN_WAIT_MS);
    await pay(a.page, addressB, 3_000, GRANT_SATS - 3_000 - FEE_SATS);
    await expect(section(a.page).locator('[data-testid="waystone-payment"]').first()).toBeVisible();
    await confirmedBalance(a.page, GRANT_SATS - 3_000 - FEE_SATS);
    await confirmedBalance(b.page, GRANT_SATS + 3_000);
    await expect(section(a.page).locator('[data-testid="waystone-payment"][data-status="confirmed"]')).toHaveCount(1, {
      timeout: CHAIN_WAIT_MS,
    });
    await expect(section(b.page).locator('[data-testid="waystone-incoming-row"][data-kind="received"]')).toHaveCount(1);

    // B holds two coins (10000 and 3000); wallet-api picks which pays 2000 and the fee, so the change is not fixed.
    await pay(b.page, addressA, 2_000);
    await confirmedBalance(b.page, 10_000);
    await confirmedBalance(a.page, 8_000);
    await expect(section(b.page).locator('[data-testid="waystone-payment"][data-status="confirmed"]')).toHaveCount(1, {
      timeout: CHAIN_WAIT_MS,
    });

    // History: what reached each address stays listed after it was spent.
    await expect(section(a.page).locator('[data-testid="waystone-incoming-row"][data-kind="received"]')).toHaveCount(1);
    await expect(section(a.page).locator('[data-testid="waystone-incoming-row"][data-kind="change"]')).toHaveCount(1);
    await expect(section(b.page).locator('[data-testid="waystone-incoming-row"][data-kind="welcomeGrant"]')).toHaveCount(
      1,
    );
    await expect(section(b.page).locator('[data-testid="waystone-incoming-row"][data-kind="received"]')).toHaveCount(1);
    for (const wallet of [a, b]) {
      const link = section(wallet.page).getByTestId('waystone-payment-link').first();
      await expect(link).toHaveAttribute('href', /^https:\/\/waystone\.info\/tx\/[0-9a-f]{64}$/);
    }
  });

  test('refuses an address of another network and an amount above the balance, and sends nothing', async () => {
    await section(a.page).getByRole('button', { name: 'Send', exact: true }).click();
    const sheet = a.page.getByRole('dialog', { name: 'Send on Waystone' });
    await sheet.getByRole('button', { name: 'Enter', exact: true }).click();
    await sheet.getByRole('textbox', { name: 'Waystone address' }).fill('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
    await expect(sheet.getByTestId('passkey-send-address-error')).toHaveText('This is no Waystone address (bcrt1z…).');
    await expect(sheet.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await a.page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    const amountStep = await sendTo(a.page, addressB);
    await amountStep.getByLabel('Amount in sats (at least 1000)').fill('50000');
    await amountStep.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(amountStep.getByRole('alert')).toHaveText('The balance is too low for this amount and the fee.', {
      timeout: 60_000,
    });
    await a.page.keyboard.press('Escape');
    await confirmedBalance(a.page, 8_000);
  });

  test('a cancelled review signs nothing and says how long its coins stay reserved', async () => {
    // 7000 and the fee are all of A's 8000: the payment needs both of A's coins (6000 and 2000), so the retry below
    // can only find them reserved and can never send.
    const sheet = await sendTo(a.page, addressB);
    await reviewOf(sheet, 7_000, 0);
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'The payment was not confirmed. Nothing was sent. Its coins stay reserved for up to 10 minutes.',
    );
    // The reserved coin: a new payment at once is refused with the same explanation, and nothing was sent.
    await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'Coins of this wallet are reserved for a prepared payment for up to 10 minutes. Nothing was sent. Please try again later.',
      { timeout: 60_000 },
    );
    await a.page.keyboard.press('Escape');
    await confirmedBalance(a.page, 8_000);
    await confirmedBalance(b.page, 10_000);
    await expect(section(a.page).locator('[data-testid="waystone-payment"]')).toHaveCount(1);
  });
});
