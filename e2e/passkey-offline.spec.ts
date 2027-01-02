import { expect, test, type Page } from './visual/fixtures';
import { waitForGlassRest } from './helpers/passkey-spec';
import {
  answerSparkChallenge,
  BITCOIN_ONLY,
  installSparkSession,
  openDesk,
  registerThroughGuidance,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';

// Baselines of the offline view of the passkey wallet (switch walletOfflineView): the wallet loaded from wallet-api,
// then the browser goes offline, and the desk shows the last synced state read-only with "Last synchronized on <date
// time>" (PasskeyOfflineDesk of passkey-desk.tsx). Four variants: with the asset list of the portfolio (wallet-api
// feature portfolioHistory on), with the copy of an earlier app, which has no holdings, with a copy of a home that
// had no balance per asset and no total (`holdingsMissing`, Lightning on), and with a copy of such a home with its total
// (Lightning off); both have the portfolio switched off with the handbook flag of passkey-desk.tsx. The page clock
// is fixed, so the line shows the same date and time in every run. Every state is listed in
// e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do
// not prove the offline behaviour, which e2e-stack/specs/passkey-offline.spec.ts and passkey-reload.spec.ts test.

test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };
// The time of the sync the line names.
const SYNCED = new Date('2026-12-12T09:30:00.000Z');

const WITH_LIGHTNING: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  families: { bitcoin: true, evm: false, spark: true },
};

// `lightning`: with a running Lightning wallet; the home then shows a total only with the portfolio.
async function openOffline(page: Page, lightning?: WalletConfigFixture): Promise<void> {
  await page.clock.setFixedTime(SYNCED);
  await page.setViewportSize(MOBILE);
  if (lightning) {
    await installSparkSession(page);
    await openDesk(page, 'unlocked', true, { config: lightning, slotKey: true });
    await answerSparkChallenge(page);
  } else await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
  // The offline view shows what the desk showed last, and the total has an answer of its own: wait for it as well.
  if (!lightning) await expect(page.getByTestId('passkey-test-value')).toBeVisible();
  await page.context().setOffline(true);
  const notice = page.getByTestId('passkey-offline');
  await expect(notice).toBeVisible();
  await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
}

test.describe('Passkey wallet offline states', () => {
  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
  });

  test('shows the last synced state with the asset list read-only', async ({ page }) => {
    await openOffline(page);
    await expect(page.getByTestId('passkey-asset-row').first()).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-offline-assets.png', { fullPage: true });
  });

  // A copy an earlier app stored has its assets per network and no holdings: the total and the history stay, the list
  // says that it is not available, and no row per network shows. The copy is set through the non-production hooks.
  test('shows no asset rows from the copy of an earlier app', async ({ page }) => {
    await openOffline(page);
    await page.evaluate((syncedAt) => {
      const hooks = window as unknown as {
        __dfxGetOpenPasskey?: () => { token: string; accountId: string } | undefined;
        __dfxShowWalletDisplay?: (next: unknown) => void;
      };
      const open = hooks.__dfxGetOpenPasskey?.();
      if (!open || !hooks.__dfxShowWalletDisplay) throw new Error('the display hooks are missing');
      const row = { symbol: 'BTC', decimals: 8, balance: '150000', value: 90, state: 'synced' };
      hooks.__dfxShowWalletDisplay({
        token: open.token,
        display: {
          v: 2,
          accountId: open.accountId,
          syncedAt,
          currency: 'CHF',
          network: 'regtest',
          total: 180,
          assets: [
            { ...row, assetId: 'Bitcoin:BTC', name: 'Bitcoin', networkId: 'Bitcoin' },
            { ...row, assetId: 'Spark:BTC', name: 'Bitcoin', networkId: 'Spark' },
          ],
        },
      });
    }, SYNCED.getTime());
    await expect(page.getByText('Assets not available', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-offline-no-holdings.png', { fullPage: true });
  });

  // Lightning on and no portfolio: the home shows no amount of the Bitcoin account, which would be one network of the asset
  // alone, and the copy it stores says so (`holdingsMissing`).
  test('shows no amount from the copy of a home without a balance per asset', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
    await openOffline(page, WITH_LIGHTNING);
    await expect(page.getByText('Assets not available', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(0);
    // The one amount on the page is the one of the received transaction, no balance.
    await expect(page.getByTestId('passkey-history-amount')).toHaveText(/\d BTC/);
    await expect(page.getByText(/\d BTC/)).toHaveCount(1);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-offline-holdings-missing.png', { fullPage: true });
  });

  // Lightning off and no portfolio: the total is the one the home showed; no amount of the Bitcoin account stands in for
  // the asset list, and there is nothing to open.
  test('shows the total and no amount of the Bitcoin account without the portfolio', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
    await openOffline(page);
    await expect(page.getByText('Assets not available', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Total balance/ })).toContainText('CHF');
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    // The one amount on the page is the one of the received transaction, no balance.
    await expect(page.getByTestId('passkey-history-amount')).toHaveText(/\d BTC/);
    await expect(page.getByText(/\d BTC/)).toHaveCount(1);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-offline-bitcoin.png', { fullPage: true });
  });
});
