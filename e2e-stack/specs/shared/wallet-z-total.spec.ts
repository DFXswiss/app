/**
 * The total balance of the run's new DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the
 * environment's own services: Reload data (Settings › Help, a read) asks wallet-api again, and the test fails unless
 * GET /v1/wallet/portfolio answers a 2xx and the card then shows zero in the display currency. wallet-api answers 503
 * PricesNotSynced until its price source stored a price; after that answer the test listens for up to 30 s to the
 * app's own repeats, then fails naming it (wallet-api has no price). Only a desk that says it shows no total (no network on Mainnet, a test
 * chain) skips it. wallet-desk.spec.ts checks the state of the total on the desk (an amount, Syncing… or Not available
 * yet); this file checks the amount.
 *
 * The check depends on the price source of the environment's wallet-api, which none of the other tiles needs. A failed
 * test ends Playwright's worker and the run's wallet with it (the fixture skips every later test of the run's wallet),
 * so the file's name sorts after every other file of the run's wallet (`wallet-z-`, after wallet-unlock.spec.ts and
 * the sale): a red total takes no check of the other tiles with it.
 *
 * In the glass design (switch walletGlassDesign) an empty wallet shows its welcome view instead of a total, and only once
 * every source of its balance answered that it holds nothing, wallet-api's portfolio included; the test checks that
 * answer and then the welcome view. Where wallet-api syncs no Bitcoin chain, the desk keeps its total (newWalletDesk,
 * fixtures/run-wallet-desk.ts), and the test checks that it is zero, as in the other design.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route. What the test plants: nothing.
 */

import type { Page, Response } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { newWalletDesk } from '../fixtures/run-wallet-desk';

/** How long an answer 503 PricesNotSynced of wallet-api's portfolio is asked again. */
const PRICES_MS = 30_000;

test.describe('DFX Web Wallet: the total balance', () => {
  test(
    'the total balance of the new wallet is zero',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'Total balance of a new wallet is zero' },
      ],
    },
    async ({ runWallet, request }) => {
      const { page } = runWallet;
      const glass = featureSwitch('walletGlassDesign');
      const total = glass
        ? page.getByRole('button', { name: /^Total balance\b/ }).or(page.getByTestId('passkey-welcome'))
        : page.getByRole('button', { name: /^Total balance\b/ });
      await expect(total).toBeVisible({ timeout: 30_000 });
      // The two states of the desk in which the card never shows a total, each said on the page: Mainnet without a
      // network offered by wallet-api, and a hosted build on a test chain (passkey-desk.tsx, balanceShown).
      test.skip(
        (await page.getByTestId('passkey-no-network').count()) > 0,
        "this environment's wallet-api offers no network on Mainnet, so the desk shows no total",
      );
      test.skip(
        (await page.getByTestId('passkey-mainnet-unavailable').count()) > 0,
        'this build runs on a test chain under Mainnet, so the desk shows no total',
      );
      // The app asks wallet-api for the total only when the desk loads, so a wait on the screen proves nothing: Reload
      // data (a read) asks again, and the answer to GET /v1/wallet/portfolio decides. After a 503 PricesNotSynced the
      // app asks again by itself, with a growing pause; the test only listens to those answers for up to PRICES_MS
      // and clicks no second reload: each reload starts the app's repeats anew, and a dev trial with repeated reloads
      // ran into wallet-api's 429 PortfolioRateLimited. The reload may take up to 30 s (reloadPortfolio), so the test
      // may take longer than the 60 s of the run's other tests.
      test.setTimeout(90_000);
      const started = Date.now();
      let answer = await reloadPortfolio(page);
      if (answer.status === 503 && answer.code === 'PricesNotSynced') {
        answer = await laterPortfolioAnswer(page, answer, started + PRICES_MS);
      }
      if (answer.status < 200 || answer.status >= 300) {
        throw new Error(
          answer.code === 'PricesNotSynced'
            ? `GET /v1/wallet/portfolio still answered 503 PricesNotSynced after ${Date.now() - started} ms: this environment's wallet-api has no price, so the desk shows no total.`
            : `GET /v1/wallet/portfolio answered ${answer.status} ${String(answer.code)}: the desk got no total from wallet-api.`,
        );
      }
      if (glass && (await newWalletDesk(page, request)) === 'welcome') {
        await expect(page.getByRole('button', { name: /^Total balance\b/ })).toHaveCount(0);
        return;
      }
      // The amount with two decimals and the symbol of the display currency (CHF, € or $): zero for the new wallet.
      await expect(total).toHaveText(/^\s*Total balance\s+0\s*[.,]\s*00\s*(CHF|€|\$)/, { timeout: 30_000 });
    },
  );
});

/** The status and code of an answer of wallet-api's portfolio. */
async function portfolioAnswer(response: Response): Promise<{ status: number; code: unknown }> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return { status: response.status(), code: body?.code ?? null };
}

/**
 * The answers of GET /v1/wallet/portfolio the app sends by itself after a 503 PricesNotSynced, until one is no longer
 * that 503 or `until` (a time) passed: the last answer, or `last` where none came.
 */
async function laterPortfolioAnswer(
  page: Page,
  last: { status: number; code: unknown },
  until: number,
): Promise<{ status: number; code: unknown }> {
  let answer = last;
  while (answer.status === 503 && answer.code === 'PricesNotSynced' && Date.now() < until) {
    const response = await page
      .waitForResponse(
        (candidate) =>
          candidate.request().method() === 'GET' && new URL(candidate.url()).pathname.endsWith('/v1/wallet/portfolio'),
        { timeout: Math.max(1, until - Date.now()) },
      )
      .catch(() => null);
    if (response === null) break;
    answer = await portfolioAnswer(response);
  }
  return answer;
}

/**
 * Settings › Help › Reload data, then the sheet closed again: the status and code of wallet-api's last answer to
 * GET /v1/wallet/portfolio while the reload ran (status 0 where it sent none within 30 s or got no answer).
 */
async function reloadPortfolio(page: Page): Promise<{ status: number; code: unknown }> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  // Help opens in place where the switch walletSettingsGroups is on; otherwise it is open already.
  const help = sheet.getByRole('button', { name: 'Help', exact: true });
  if ((await help.count()) > 0 && (await help.getAttribute('aria-expanded')) !== 'true') await help.click();
  const isPortfolio = (response: Response): boolean =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/portfolio');
  // Every answer of the reload: the app asks the portfolio again by itself after a 503 while the reload runs, so the
  // last answer decides, not the first.
  const answers: Response[] = [];
  const onResponse = (response: Response): void => {
    if (isPortfolio(response)) answers.push(response);
  };
  page.on('response', onResponse);
  try {
    const first = page.waitForResponse(isPortfolio, { timeout: 30_000 }).catch(() => null);
    const reload = sheet.getByRole('button', { name: 'Reload data', exact: true });
    await reload.click();
    if ((await first) !== null) {
      // While the reload runs the sheet is busy (passkey-settings-sheet.tsx): its buttons are disabled and it keeps its
      // way back, so Escape does not close it. The button is enabled again once the reload ended.
      await expect(reload, 'Reload data did not end within 30 s').toBeEnabled({ timeout: 30_000 });
    }
  } finally {
    page.off('response', onResponse);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const [response] = answers.slice(-1);
  if (response === undefined) return { status: 0, code: 'no GET /v1/wallet/portfolio answered within 30 s' };
  return portfolioAnswer(response);
}
