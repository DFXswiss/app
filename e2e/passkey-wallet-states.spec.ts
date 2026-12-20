import { expect, imagesLoaded, test, type Locator, type Page, type Route } from './visual/fixtures';
import {
  DESK_CONFIG,
  DESK_RECEIVED,
  DESK_SENT,
  DESK_UNCONFIRMED,
  SEND_AMOUNT,
  SEND_DESTINATION,
  SEND_FIAT_VALUE,
  SEND_PREPARE_FIAT,
  deskOutgoing,
  fulfillJson,
  installDeskRoutes,
  installLoginRoutes,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
  waitForPlatform,
  type DeskHistoryRow,
  type DeskRouteOptions,
  deskSpeedUpPaymentTxid,
} from './helpers/passkey-wallet';
import { BTC, CHF, EUR } from './helpers/handbook-api-fixtures';
import { installPortfolioRoutes } from './helpers/passkey-portfolio';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// Baselines of the passkey wallet states that passkey-login.spec.ts, passkey-wallet.spec.ts and wallet-entry.spec.ts do
// not show: the entry states of another host, a copied link, a seed mismatch and a framing page; the chart, address and
// history states of the home card; the home while an invitation link signs in and after that failed; the receive page
// with several families and the reused-address hint; sending without Bitcoin and without fee estimates; a payment that
// wallet-api prepares as a real PSBT the SDK verifies and signs (preparing, review, sent, already submitted); the sheet
// states while an action runs or after it failed; and the transaction page. Every state is listed in
// e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do
// not prove a signature, a wallet-api answer or a broadcast. The rename states of a watch-only wallet need the switch
// walletDataCentral, on in test.json, which this gate builds with.

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the
// CI shards instead of running one after another in one worker (a render shard timed out on them).
test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };

type DeskWindow = { __deskGetMode?: 'hold' | 'fail' };

async function shot(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

async function openWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, options);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

// The wallet with its Bitcoin account answered: the history shows the fixture's received payment.
async function openLoadedWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await openWallet(page, options);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
}

// "Show wallet" opens the card: the chart and the wallet details appear only then.
async function expandWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Show wallet' }).first().click();
  await expect(page.getByRole('button', { name: 'Hide wallet' }).first()).toBeVisible();
}

// With the asset list, an asset row expands to the address of its network.
async function expandAsset(page: Page, name: string): Promise<void> {
  const toggle = page
    .getByTestId('passkey-asset-row')
    .filter({ hasText: name })
    .first()
    .getByRole('button', { name: new RegExp(`^${name}`) });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

function region(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

// Send opens the camera page; "Enter" takes the address, Continue opens the amount.
async function openSendAmount(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await region(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(SEND_DESTINATION);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  return amount;
}

// SEND_AMOUNT in BTC, as the fiat case types it.
const SEND_AMOUNT_BTC = '0.0005';

// The amount of the fixture payment in sats (the unit button of walletBtcAmount, on in test.json, switches from the
// default BTC), then Continue: the app asks wallet-api to prepare it.
async function preparePayment(page: Page): Promise<void> {
  const amount = await openSendAmount(page);
  await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await amount.getByLabel('Amount (sats)').fill(String(SEND_AMOUNT));
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
}

// An in-app navigation, as a click on a link inside the app makes it: the wallet stays unlocked.
async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

// From now on, answers the Bitcoin account request with `answer` (undefined keeps it open).
async function overrideAccount(page: Page, answer?: (route: Route) => Promise<void>): Promise<void> {
  await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', async (route) => {
    if (answer) await answer(route);
  });
}

const failAccount = (route: Route) =>
  fulfillJson(
    route,
    {
      // wallet-api's refusal as it answers it: the code as message, the sentence for the user, the retry hint.
      statusCode: 429,
      code: 'AccountRateLimited',
      message: 'AccountRateLimited',
      userMessage: 'Your wallet was refreshed too often. Please try again in a minute.',
      retryable: true,
    },
    429,
  );

function historyRows(count: number): DeskHistoryRow[] {
  return Array.from({ length: count }, (_, index) => ({
    ...DESK_RECEIVED,
    txid: String(index + 1).padStart(64, 'a'),
    time: DESK_RECEIVED.time === undefined ? undefined : DESK_RECEIVED.time - index * 86400,
    netAmount: 10000 * (index + 1),
  }));
}

async function setGetMode(page: Page, mode: 'hold' | 'fail' | undefined): Promise<void> {
  await page.evaluate((next) => {
    (window as unknown as DeskWindow).__deskGetMode = next;
  }, mode);
}

test.describe('Passkey entry states', () => {
  test('shows the other-host sentence', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await installLoginRoutes(page);
    // 127.0.0.1 is not the passkey host of the local wallet (localhost).
    await page.goto('http://127.0.0.1:3001/wallet?lang=en');
    await expect(page.getByText('The wallet is not available on this host.', { exact: true })).toBeVisible();
    // Nothing of the wallet follows here: its way back at the top left leads to the start of DFX.
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await shot(page, 'passkey-entry-wrong-host.png');
  });

  test('shows the copied link of the in-app browser card', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installDeskAuthenticator(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
    });
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    await shot(page, 'passkey-entry-inapp-copied.png');
  });

  test('shows that the link of the in-app browser card could not be copied', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByTestId('passkey-copy-link-status')).toHaveText('Clipboard is not available.');
    await shot(page, 'passkey-entry-inapp-no-clipboard.png');
  });

  test('shows the seed mismatch of a passkey whose account holds another seed', async ({ page }) => {
    await openDesk(page, 'unlocked', false, { foreignAddress: true });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
    await shot(page, 'passkey-entry-seed-mismatch.png');
  });

  test('shows the frame note when the wallet is framed by another page', async ({ page }) => {
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.setContent(
      '<iframe title="wallet" src="http://localhost:3001/wallet?lang=en" style="width:800px;height:400px;border:0"></iframe>',
    );
    const frame = page.frameLocator('iframe[title="wallet"]');
    await expect(frame.getByText('Open in its own tab', { exact: true })).toBeVisible();
    await shot(page, 'passkey-entry-framed.png');
  });
});

test.describe('Passkey wallet home states', () => {
  // wallet-api's feature portfolioHistory is on in the mocked config: the card shows the pre-computed portfolio chart
  // at once, and the asset list follows the actions.
  test('shows the card, the chart and the assets while they load', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await installPortfolioRoutes(page, 'hold');
    await registerThroughGuidance(page);
    await expect(page.getByTestId('passkey-portfolio-skeleton')).toBeVisible();
    await expect(page.getByTestId('passkey-assets-skeleton')).toBeVisible();
    await shot(page, 'passkey-home-loading.png');
  });

  test('shows the zero balance of an empty wallet', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByText('0 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-empty-price.png');
  });

  test('shows no history and no assets for an account without a wallet', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'none' });
    await expect(page.getByTestId('passkey-portfolio-empty')).toBeVisible();
    await expect(page.getByText('No assets yet', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-portfolio-none.png');
  });

  test('shows the portfolio chart also when Bitcoin is off', async ({ page }) => {
    // Bitcoin off with another family on (EVM). Not Spark: with Spark on, the desk's address sync proves the Spark
    // identity, which needs the session's wallet account id and wallet-api's identity challenge. These fixtures answer
    // neither (DESK_SESSION has no accountId), so the sync failed with `spark-account-missing` and its toast covered
    // History whenever it came before the shot (the baseline of run 50620334006 of DFXswiss/app#2314).
    await openWallet(page, { config: { families: { bitcoin: false, evm: true, spark: false } } });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    // No toast of a failed load or sync covers the home in this state.
    await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toHaveCount(0);
    await shot(page, 'passkey-home-no-bitcoin.png');
  });

  test('shows another chart period', async ({ page }) => {
    await openLoadedWallet(page);
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-portfolio-chart')).toHaveAccessibleName(/over 1M/);
    await shot(page, 'passkey-home-period.png');
  });

  test('says syncing instead of a zero while a wallet syncs', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'syncing' });
    await expect(page.getByTestId('passkey-portfolio-syncing')).toBeVisible();
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText('Syncing…');
    await expect(page.getByTestId('passkey-asset-row')).toHaveAttribute('data-state', 'syncing');
    await shot(page, 'passkey-home-syncing.png');
  });

  test('keeps the values of a stale portfolio and says since when they are not current', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'stale' });
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    await expect(page.getByTestId('passkey-portfolio-chart')).toHaveAttribute('data-state', 'stale');
    await expect(page.getByTestId('passkey-portfolio-note')).toContainText('Not current: last synchronized');
    await shot(page, 'passkey-home-stale.png');
  });

  test('says chart and assets are not available when wallet-api cannot answer the portfolio', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'fail' });
    await expect(page.getByTestId('passkey-portfolio-error')).toBeVisible();
    await expect(page.getByTestId('passkey-assets-error')).toBeVisible();
    await shot(page, 'passkey-home-portfolio-failed.png');
  });

  test('lists only the registry assets with their balances and values', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'assets' });
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(3);
    await expect(page.getByText('0.25 ETH', { exact: true })).toBeVisible();
    await expect(page.getByText('0.0005 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-assets.png');
  });

  test('lists the EUR and CHF balances of the linked DFX account after the registry assets', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'fiat' });
    const rows = page.getByTestId('passkey-asset-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toHaveAttribute('data-source', 'fiat');
    await expect(rows.nth(1)).toContainText('Euro');
    await expect(rows.nth(2)).toContainText('Swiss franc');
    await expect(rows.nth(2)).toContainText('Cash balance');
    await shot(page, 'passkey-home-fiat.png');
  });

  test('leaves gaps in the chart and draws a lone value as a short level line', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'gaps' });
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    // Three runs of values: the first two points, the lone fourth point and the last point.
    await expect(page.getByTestId('passkey-portfolio-chart').locator('path').nth(1)).toHaveAttribute(
      'd',
      /^M[^M]+M[^M]+M[^M]+$/,
    );
    await shot(page, 'passkey-home-chart-gaps.png');
  });

  test('keeps the wallet rows and shows no asset list while wallet-api has the registry off', async ({ page }) => {
    await openWallet(page, { portfolio: 'registryOff' });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your assets' })).toHaveCount(0);
    await expandWallet(page);
    await expect(page.getByText('0.0015 BTC', { exact: true }).first()).toBeVisible();
    await shot(page, 'passkey-home-registry-off.png');
  });

  test('shows the reused-address hint when every address is used', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await expandAsset(page, 'Bitcoin');
    await expect(page.getByTestId('passkey-address-reuse')).toBeVisible();
    await shot(page, 'passkey-home-address-reuse.png');
  });

  test('keeps the address inside the collapsed asset row and shows it once the row is expanded', async ({ page }) => {
    await openLoadedWallet(page);
    const row = page.getByTestId('passkey-asset-row').filter({ hasText: 'Bitcoin' });
    // No address section of its own, and the row starts collapsed.
    await expect(page.getByRole('heading', { name: 'Your wallet' })).toHaveCount(0);
    await expect(page.getByText('Addresses', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^Bitcoin/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('passkey-asset-address')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Copy address/ })).toHaveCount(0);

    await expandAsset(page, 'Bitcoin');
    // The icon of the asset stands in for the network label over the address and carries it as its name.
    await expect(row.getByTestId('passkey-asset-address').getByRole('img', { name: 'Bitcoin Regtest' })).toBeVisible();
    // The expanded row is the state of the shots passkey-home-address-reuse and passkey-home-address-copied.
    await expect(row.getByRole('button', { name: 'Copy address Bitcoin Regtest' })).toBeVisible();
  });

  test('shows the copied-address toast', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await expandAsset(page, 'Bitcoin');
    await page.getByRole('button', { name: /^Copy address/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Address copied' })).toBeVisible();
    await shot(page, 'passkey-home-address-copied.png');
  });

  test('shows the capped history with an unconfirmed row', async ({ page }) => {
    await openWallet(page, {
      account: { history: [DESK_UNCONFIRMED, DESK_SENT, ...historyRows(5)], historyComplete: false },
    });
    await expect(page.getByText('Unconfirmed').first()).toBeVisible();
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(page.getByText('Only your most recent transactions are shown.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-history-capped.png');
  });
});

// The balance chart of a wallet-api with its feature portfolioHistory off. The mocked config has the feature
// on, so these shots switch the portfolio off with the handbook flag of
// passkey-desk.tsx, which exists only outside production builds and can only switch off.
test.describe('Passkey wallet home states with the portfolio off', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  test('shows the card and the balance chart skeleton while the account loads', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await registerThroughGuidance(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart-skeleton')).toBeVisible();
    await shot(page, 'passkey-home-balance-loading.png');
  });

  test('shows the Bitcoin price chart of an empty wallet', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart')).toHaveAttribute('data-kind', 'price');
    await shot(page, 'passkey-home-balance-price.png');
  });

  test('shows another balance chart period', async ({ page }) => {
    await openLoadedWallet(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await shot(page, 'passkey-home-balance-period.png');
  });

  test('says the balance chart is not available when the account fails', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page, failAccount);
    await registerThroughGuidance(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart-error')).toBeVisible();
    await page.getByRole('status').click();
    await expect(page.getByRole('status')).toHaveCount(0);
    await shot(page, 'passkey-home-balance-offline.png');
  });
});

// An invitation link (?invite=<wallet name>) makes the open wallet sign in to DFX at once. With pending invites
// on (installLoginRoutes answers GET /v1/auth/invite/config with both switches on) the DFX API keeps the invite and the
// device only its key: the key is in place and the API reports its invite pending (installLoginRoutes). The home keeps its actions disabled while that sign-in runs and shows a toast when it fails.
// Like the password shots of passkey-login.spec.ts, these shots switch the portfolio off with the handbook flag, so
// they keep the balance-chart home of their baselines.
test.describe('Passkey invitation states', () => {
  test('shows the home while the invitation signs in and the toast when that sign-in fails', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
      if (!localStorage.getItem('dfx.srv.inviteKey')) {
        localStorage.setItem('dfx.srv.inviteKey', 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q');
      }
    });
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    let release: (() => Promise<void>) | undefined;
    await page.route('**/v1/auth/signMessage*', (route) => {
      release = () =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 503, message: 'Service Unavailable' }),
        });
    });
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeDisabled();
    await expect.poll(() => release !== undefined).toBe(true);
    await shot(page, 'passkey-home-invitation-signing.png');

    await release?.();
    await expect(page.getByRole('status')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeEnabled();
    await shot(page, 'passkey-home-invitation-failed.png');
  });
});

// A DFX session of another account is live on this device (a mail sign-in): the token of wallet-entry.spec.ts, an
// account claim without the wallet's login address, so the session is not the wallet's own. jwt-decode reads it, its
// expiry is in the future and its signature is not checked.
const OTHER_ACCOUNT_TOKEN =
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJleHAiOjQxMDI0NDQ4MDAsImJsb2NrY2hhaW5zIjpbXSwiYWNjb3VudCI6N30.x';

// Before the wallet's DFX sign-in replaces that session it asks (passkey-replace-session-sheet.tsx): Bank purchase on
// Receive opens the question over the page, on a phone and on a desktop. Nothing is signed in until Continue.
test.describe('Passkey question before replacing another DFX login', () => {
  for (const [name, size] of [
    ['passkey-replace-session.png', MOBILE],
    ['passkey-replace-session-desktop.png', { width: 1280, height: 720 }],
  ] as const) {
    test(`asks before Bank purchase signs in over another account (${name})`, async ({ page }) => {
      await page.addInitScript((token) => {
        window.localStorage.setItem('dfx.authenticationToken', token);
      }, OTHER_ACCOUNT_TOKEN);
      await page.setViewportSize(size);
      await installDeskAuthenticator(page, true, true);
      await installLoginRoutes(page);
      await installDeskRoutes(page);
      // the other account's session stays signed in: its user loads, and no sign-in may reach the DFX API
      const signIns: string[] = [];
      await page.route('**/v1/auth/signMessage*', (route) => {
        signIns.push(route.request().url());
        return route.abort();
      });
      await page.route('**/v2/**', (route) =>
        fulfillJson(
          route,
          new URL(route.request().url()).pathname === '/v2/user'
            ? {
                mail: 'user@example.com',
                language: { id: 2, name: 'English', symbol: 'EN' },
                kyc: { hash: '' },
                addresses: [],
              }
            : [],
        ),
      );
      await page.goto('/wallet?lang=en');
      await waitForPlatform(page);
      await registerThroughGuidance(page);
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await region(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click();

      const dialog = page.getByRole('dialog', { name: 'Switch your DFX login?' });
      await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
      await expect(dialog.getByText('If you cancel, you stay signed in as before.')).toBeVisible();
      await shot(page, name);
      expect(signIns).toEqual([]);
    });
  }
});

// The wallet's own buy and sell pages (switch walletTradePages, on in test.json): the page frame while the wallet
// signs in to DFX and after that sign-in failed, with its Try again. The forms inside are the app's buy and sell
// screens and have their baselines there.
test.describe('Passkey trade page states', () => {
  test('shows the buy page while the wallet signs in to DFX', async ({ page }) => {
    await openWallet(page);
    await page.route('**/v1/auth/signMessage*', () => undefined);
    await navigateInApp(page, '/wallet/buy');
    const buy = region(page, 'Buy');
    await expect(buy.getByTestId('passkey-trade-pending')).toBeVisible();
    await expect(buy.getByRole('button', { name: 'Back' })).toBeDisabled();
    await shot(page, 'passkey-trade-buy-connecting.png');
  });

  test('shows the sell page after the DFX sign-in failed', async ({ page }) => {
    await openWallet(page);
    await page.route('**/v1/auth/signMessage*', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503),
    );
    await navigateInApp(page, '/wallet/sell');
    const sell = region(page, 'Sell');
    await expect(sell.getByTestId('passkey-trade-dfx')).toBeVisible();
    const retry = sell.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeEnabled();
    await shot(page, 'passkey-trade-sell-dfx-error.png');
    // Enabled, Try again has the wallet accent (src/wallet-design.css).
    await expect(retry).toHaveCSS('background-color', 'rgb(30, 110, 247)');
    await expect(retry).toHaveCSS('color', 'rgb(255, 255, 255)');
    // Disabled while the desk is busy or a payment is being submitted (passkey-desk.tsx), a state no fixture holds
    // still: the button set disabled as React does, after the shot. It takes its own disabled grey and a dark text,
    // never white on grey.
    await retry.evaluate((node) => {
      (node as HTMLButtonElement).disabled = true;
    });
    await expect(retry).toBeDisabled();
    await expect(retry).toHaveCSS('background-color', 'rgb(214, 219, 226)');
    await expect(retry).toHaveCSS('color', 'rgb(101, 114, 138)');
  });
});

test.describe('Passkey receive and send states', () => {
  test('shows the receive page with several families before and after a choice', async ({ page }) => {
    await openWallet(page, { config: { families: { bitcoin: true, evm: true, spark: false } } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    const receive = region(page, 'Receive');
    await expect(receive.getByRole('button', { name: 'EVM', exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
    await shot(page, 'passkey-receive-choose.png');
    await receive.getByRole('button', { name: 'EVM', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^0x[0-9a-fA-F]{40}$/);
    await shot(page, 'passkey-receive-evm.png');
  });

  test('shows no address on the receive page before wallet-api named a receive index', async ({ page }) => {
    await openWallet(page, { account: { noReceiveIndex: true } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(
      page.getByText('The receive address is not known yet. Please try again in a few seconds.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
    await shot(page, 'passkey-receive-pending.png');
  });

  test('shows the reused-address hint on the receive page', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-reuse')).toBeVisible();
    await shot(page, 'passkey-receive-reuse.png');
  });

  test('shows the copied receive address', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openWallet(page);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-copy-status')).toHaveText('Address copied');
    await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await shot(page, 'passkey-receive-copied.png');
  });

  test('shows that the receive address could not be copied', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-copy-status')).toHaveText('Clipboard is not available.');
    await expect(page.getByRole('button', { name: 'Not copied', exact: true })).toBeVisible();
    await shot(page, 'passkey-receive-no-clipboard.png');
  });

  test('shows that sending is not available without Bitcoin', async ({ page }) => {
    await openWallet(page, { config: { families: { bitcoin: false, evm: true, spark: false } } });
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Sending is not available for this wallet yet.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-unavailable.png');
  });

  test('shows the amount without fee estimates', async ({ page }) => {
    await openLoadedWallet(page, { feesFail: true });
    const amount = await openSendAmount(page);
    await expect(amount.getByText('Fee estimates are not available.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-fees-failed.png');
  });

  test('shows the payment while wallet-api prepares it', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/prepare', () => undefined);
    await preparePayment(page);
    const amount = page.getByTestId('passkey-send-amount');
    await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toHaveAttribute('aria-busy', 'true');
    await expect(amount.getByRole('button', { name: 'Send everything' })).toBeDisabled();
    await shot(page, 'passkey-send-preparing.png');
  });

  test('shows the review of a prepared PSBT and the sent payment', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    const review = page.getByTestId('passkey-send-review');
    await expect(review).toBeVisible();
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await shot(page, 'passkey-send-review.png');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('Payment sent', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-done.png');
  });

  test('shows the copied transaction id of the sent payment', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByTestId('passkey-send-copy-status')).toHaveText('Transaction ID copied');
    await shot(page, 'passkey-send-done-copied.png');
  });

  test('shows that the transaction id of the sent payment could not be copied', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByTestId('passkey-send-copy-status')).toHaveText('Clipboard is not available.');
    await shot(page, 'passkey-send-done-no-clipboard.png');
  });

  // Switch walletFiatValues (test.json) with wallet-api's feature fiatValues on: the value of the typed amount in
  // the display currency (CHF) below the field, and the values of the prepare answer on the review and the sent payment.
  test('shows the fiat values of the amount, the review and the sent payment', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok', fiat: true });
    const amount = await openSendAmount(page);
    // walletBtcAmount (test.json): the amount is typed in BTC, and the value is asked for its whole sats.
    await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
    // A regtest wallet: wallet-api marks the values as test values, shown with the hint of the wallet card.
    const hint = 'Test value at the Bitcoin price';
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toHaveText(`≈ CHF ${SEND_FIAT_VALUE}${hint}`);
    await shot(page, 'passkey-send-amount-fiat.png');
    // The same sats in the other unit have the same value.
    await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await expect(amount.getByLabel('Amount (sats)')).toHaveValue(String(SEND_AMOUNT));
    await expect(amountFiat).toHaveText(`≈ CHF ${SEND_FIAT_VALUE}${hint}`);
    // walletFiatAmount (test.json): with a price the chip offers the display currency and the others before BTC; the
    // way back gives the same sats.
    for (const name of ['sats, switch to CHF', 'CHF, switch to EUR', 'EUR, switch to USD', 'USD, switch to BTC']) {
      await amount.getByRole('button', { name }).click();
    }
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue(SEND_AMOUNT_BTC);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review.getByText(`${SEND_AMOUNT_BTC} BTC`, { exact: true })).toBeVisible();
    await expect(review.getByTestId('passkey-review-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}`);
    await expect(review.getByTestId('passkey-review-fee-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.fee}`);
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await shot(page, 'passkey-send-review-fiat.png');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-send-done-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}`);
    await shot(page, 'passkey-send-done-fiat.png');
  });

  test('shows a payment that was already submitted', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'already' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('This payment was already submitted.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-already.png');
  });

  // The passkey confirmation of every transaction (wallet-api transactionPasskeyConfirmation, on in BITCOIN_ONLY): after
  // "Confirm and send" the passkey confirms exactly this payment before it is signed. A ceremony the person cancels, one
  // that could not start, and a confirmation wallet-api refused at submit: nothing was sent, and the page says so. A PRF
  // wallet and a password wallet show the same screens (both confirm with the passkey alone), so each has one baseline.
  for (const [name, options, text] of [
    ['passkey-send-not-confirmed.png', { cancelPasskey: true }, 'Not confirmed with your passkey. Nothing was sent.'],
    [
      'passkey-send-confirmation-failed.png',
      { confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' } },
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
    ],
    [
      'passkey-send-confirmation-refused.png',
      { submit: 'confirmation-invalid' },
      'The confirmation of this payment is not valid. Nothing was sent.',
    ],
    // The tab read the feature as off (the config answers no switch) while wallet-api has it on: no ceremony ran, and
    // wallet-api refuses the signed submit without a confirmation with its sentence.
    [
      'passkey-send-confirmation-required.png',
      { config: { families: { bitcoin: true, evm: false, spark: false } }, submit: 'confirmation-required' },
      'Please confirm this payment. Nothing was sent.',
    ],
  ] as const) {
    test(`shows a payment whose passkey confirmation ended as ${name}`, async ({ page }) => {
      const { cancelPasskey, ...routes } = { cancelPasskey: false, submit: 'ok' as const, ...options };
      await openLoadedWallet(page, { prepare: true, ...routes });
      await preparePayment(page);
      if (cancelPasskey) await cancelNextPasskey(page);
      await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
      await expect(page.getByText(text)).toBeVisible();
      await expect(page.getByText('Payment sent', { exact: true })).toHaveCount(0);
      await shot(page, name);
    });
  }
});

// The next passkey ceremony is cancelled, as when the person closes the browser's passkey prompt.
async function cancelNextPasskey(page: Page): Promise<void> {
  await page.evaluate(() => {
    const credentials = navigator.credentials;
    const get = credentials.get;
    credentials.get = (() => {
      credentials.get = get;
      return Promise.reject(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'));
    }) as CredentialsContainer['get'];
  });
}

// DFX Ultra (switch `ultra`, on in test.json, which this gate builds with): Settings → DFX Ultra.
test.describe('DFX Ultra states', () => {
  async function openUltra(page: Page): Promise<Locator> {
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'DFX Ultra' }).click();
    const ultra = region(page, 'DFX Ultra');
    await expect(ultra.getByRole('button', { name: 'Choose your setup' })).toBeVisible();
    return ultra;
  }

  test('shows the explanation, the setup choice and the summary of each setup', async ({ page }) => {
    const ultra = await openUltra(page);
    await shot(page, 'passkey-ultra-intro.png');

    await ultra.getByRole('button', { name: 'Choose your setup' }).click();
    const continueButton = ultra.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueButton).toBeDisabled();
    await shot(page, 'passkey-ultra-setup.png');

    const setups = ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button');
    await setups.nth(0).click();
    await continueButton.click();
    await expect(ultra.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();
    await shot(page, 'passkey-ultra-summary.png');

    await ultra.getByRole('button', { name: 'Change setup' }).click();
    await setups.nth(1).click();
    await expect(setups.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await shot(page, 'passkey-ultra-setup-alternative.png');

    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(ultra.getByRole('note')).toBeVisible();
    await shot(page, 'passkey-ultra-summary-alternative.png');
  });
});

test.describe('Passkey sheet states', () => {
  test('shows a failed reload in the settings', async ({ page }) => {
    await openLoadedWallet(page);
    await overrideAccount(page, failAccount);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    // wallet-api's sentence, never its code.
    const alert = page.getByRole('dialog', { name: 'Settings' }).getByRole('alert');
    await expect(alert).toHaveText('Your wallet was refreshed too often. Please try again in a minute.');
    // The sentence sits at the top of the sheet, far above Reload data: the visitor must see it, also on a phone.
    await expect(alert).toBeInViewport();
    await shot(page, 'passkey-settings-error.png');
  });

  test('shows the settings while an action runs', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/**/credentials', () => undefined);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeDisabled();
    await shot(page, 'passkey-settings-busy.png');
  });

  async function confirmWords(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    const boxes = page.getByRole('dialog', { name: 'Export recovery phrase' }).getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let index = 0; index < 6; index++) await boxes.nth(index).check();
  }

  test('shows the recovery words sheet while the passkey is asked', async ({ page }) => {
    await openLoadedWallet(page);
    await confirmWords(page);
    await setGetMode(page, 'hold');
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
    await shot(page, 'passkey-words-busy.png');
  });

  test('shows the recovery words sheet after the passkey was dismissed', async ({ page }) => {
    await openLoadedWallet(page);
    await confirmWords(page);
    await setGetMode(page, 'fail');
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByRole('dialog', { name: 'Export recovery phrase' }).getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-words-error.png');
  });

  test('shows the block sheet confirmed and while it runs', async ({ page }) => {
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await page.getByLabel('I understand that this cannot be undone.').check();
    await expect(page.getByRole('button', { name: 'Block', exact: true })).toBeEnabled();
    await shot(page, 'passkey-revoke-confirmed.png');
    await setGetMode(page, 'hold');
    await page.route('**/v1/wallet/**/revoke/finish', () => undefined);
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-revoke-busy.png');
  });
});

test.describe('Passkey transaction page', () => {
  test('shows a received transaction and the copied transaction id', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await page.getByRole('button', { name: /Received Bitcoin/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible();
    await shot(page, 'passkey-tx-received.png');
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByText('Transaction ID copied', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-copied.png');
  });

  test('shows that the clipboard is not available', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await openLoadedWallet(page);
    await page.getByRole('button', { name: /Received Bitcoin/ }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByText('Clipboard is not available.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-no-clipboard.png');
  });

  test('shows a sent transaction with its fee', async ({ page }) => {
    await openWallet(page, { account: { history: [DESK_SENT, DESK_RECEIVED] } });
    await page.getByRole('button', { name: /Sent Bitcoin/ }).click();
    await expect(page.getByText('Network fee', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-sent.png');
  });

  test('shows an unconfirmed transaction', async ({ page }) => {
    await openWallet(page, { account: { history: [DESK_UNCONFIRMED, DESK_RECEIVED] } });
    await page
      .getByRole('button', { name: /Unconfirmed/ })
      .first()
      .click();
    await expect(page.getByText('Not yet in a block', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-unconfirmed.png');
  });

  test('shows the loading and the failed transaction page', async ({ page }) => {
    await openLoadedWallet(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await overrideAccount(page, async (route) => {
      await held;
      await failAccount(route);
    });
    await navigateInApp(page, `/wallet/tx/${DESK_RECEIVED.txid}?feature=Passkey`);
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-loading.png');
    release();
    await expect(page.getByText('Could not load the transaction.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-error.png');
  });

  test('shows a transaction that is not in this wallet', async ({ page }) => {
    await openLoadedWallet(page);
    await navigateInApp(page, `/wallet/tx/${'0'.repeat(64)}?feature=Passkey`);
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-tx-missing.png');
  });

  test('shows a transaction that is not in the loaded history', async ({ page }) => {
    await openLoadedWallet(page, { account: { historyComplete: false } });
    await navigateInApp(page, `/wallet/tx/${'0'.repeat(64)}?feature=Passkey`);
    await expect(page.getByText(/not in the loaded history/)).toBeVisible();
    await shot(page, 'passkey-tx-missing-capped.png');
  });

  test('shows a payment wallet-api still sends on its transaction page', async ({ page }) => {
    const queued = deskOutgoing('9'.repeat(64), 'queued');
    await openLoadedWallet(page, { account: { unresolvedPayment: queued, outgoing: [queued] } });
    await navigateInApp(page, `/wallet/tx/${'9'.repeat(64)}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Being sent' })).toBeVisible();
    await shot(page, 'passkey-tx-sending.png');
  });
});

test.describe('Passkey payments in the history', () => {
  test('shows the payments wallet-api still sends or could not send as rows of the history', async ({ page }) => {
    const queued = deskOutgoing('9'.repeat(64), 'queued');
    await openLoadedWallet(page, {
      account: { unresolvedPayment: queued, outgoing: [queued, deskOutgoing('8'.repeat(64), 'rejected')] },
    });
    // There is no list of its own: each payment is a row of the history with wallet-api's status.
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    await expect(history.getByRole('button', { name: /Being sent/ })).toBeVisible();
    await expect(history.getByRole('button', { name: /Refused by the Bitcoin network/ })).toBeVisible();
    await shot(page, 'passkey-home-outgoing.png');
    // A tap on the row opens the payment's transaction page.
    await history.getByRole('button', { name: /Being sent/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Being sent' })).toBeVisible();
  });
});

type FiatState = 'ok' | 'stale' | 'notLinked' | 'notSynced';

// GET /v1/wallet/fiat as wallet-api answers it (amounts as decimal strings with two places). The fixture shows a
// reservation in EUR and pending sale proceeds in CHF; notLinked and notSynced come with syncedAt null and no balances.
function fiatBalances(state: FiatState): Record<string, unknown> {
  if (state === 'notLinked' || state === 'notSynced') return { state, syncedAt: null, balances: [] };
  const syncedAt = '2026-12-08T08:00:00.000Z';
  return {
    state,
    syncedAt,
    balances: [
      {
        currency: 'EUR',
        available: '1250.00',
        reserved: '200.00',
        pending: '0.00',
        total: '1450.00',
        state,
        syncedAt,
      },
      {
        currency: 'CHF',
        available: '80.50',
        reserved: '0.00',
        pending: '120.00',
        total: '80.50',
        state,
        syncedAt,
      },
    ],
  };
}

const FIAT_NOTES: { state: Exclude<FiatState, 'ok'>; text: string; name: string }[] = [
  { state: 'stale', text: 'These balances may not be up to date.', name: 'passkey-fiat-stale.png' },
  {
    state: 'notLinked',
    text: 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.',
    name: 'passkey-fiat-not-linked.png',
  },
  { state: 'notSynced', text: 'Your balances are being loaded.', name: 'passkey-fiat-not-synced.png' },
];

test.describe('Passkey fiat balances', () => {
  test('shows the EUR and CHF balances with their actions', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    const section = region(page, 'Cash balances');
    await expect(section.getByTestId('passkey-fiat-available-CHF')).toHaveText('CHF 80.50');
    const payOut = section.getByRole('button', { name: 'Pay out CHF' });
    await expect(payOut).toBeVisible();
    // The page scrolls inside its container: both rows and their actions are in the picture only once the last action
    // of the section is scrolled into view.
    await payOut.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-fiat-balances.png');
  });

  for (const note of FIAT_NOTES) {
    test(`explains the state ${note.state}`, async ({ page }) => {
      await openLoadedWallet(page, { fiatBalances: fiatBalances(note.state) });
      const section = region(page, 'Cash balances');
      await expect(section.getByTestId('passkey-fiat-state')).toHaveText(note.text);
      const payOut = section.getByRole('button', { name: 'Pay out CHF' });
      await expect(payOut).toBeVisible();
      // The note, both rows and their actions in the picture.
      await payOut.scrollIntoViewIfNeeded();
      await shot(page, note.name);
    });
  }

  test('shows the section while wallet-api has not answered', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: 'hold' });
    await expect(region(page, 'Cash balances').getByText('Loading balances…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-fiat-loading.png');
  });

  test('shows balances that wallet-api could not answer', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: 'fail' });
    await expect(region(page, 'Cash balances').getByRole('alert')).toHaveText('Balances are not available right now.');
    await shot(page, 'passkey-fiat-failed.png');
  });

  // The DFX sign-in of an action: the DFX API (every /v1 route outside /v1/wallet/, and /v2) never answers, so the
  // clicked action stays in its pending state.
  test('shows the action whose DFX sign-in runs', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise<void>(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise<void>(() => undefined));
    const section = region(page, 'Cash balances');
    const deposit = section.getByRole('button', { name: 'Deposit EUR', exact: true });
    await deposit.click();
    await expect(deposit).toHaveText('Opening…');
    await expect(deposit).toHaveAttribute('aria-busy', 'true');
    await expect(section.getByRole('button', { name: 'Buy EUR', exact: true })).toBeDisabled();
    await shot(page, 'passkey-fiat-opening.png');
  });

  // The DFX API refuses the sign-in: the section says so, the wallet stays as it is, the actions can try again.
  test('shows a failed DFX sign-in in the section', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    const refused = { statusCode: 400, code: 'PasskeyInvalid', message: 'DFX sign-in failed.' };
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await fulfillJson(route, refused, 400);
    });
    await page.route('**/v2/**', (route) => fulfillJson(route, refused, 400));
    const section = region(page, 'Cash balances');
    // The desk stays on the address it was opened at; no order page opens.
    const deskUrl = page.url();
    await section.getByRole('button', { name: 'Deposit EUR', exact: true }).click();
    const notice = section.getByTestId('passkey-fiat-dfx');
    await expect(notice).toContainText('DFX could not be reached');
    await expect(notice).toContainText('Your wallet is fine. Try again in a moment.');
    await expect(section.getByRole('button', { name: 'Deposit EUR', exact: true })).toBeEnabled();
    await expect(page).toHaveURL(deskUrl);
    await shot(page, 'passkey-fiat-dfx-error.png');
  });

  // #2149: the wallet's buy page signs in to DFX and links the DFX account to the wallet (POST /v1/historyGrant, PUT
  // wallet/dfx-link); back on the home, without a reload, the section reads the balances once more. The fixture answers
  // that read as an account wallet-api already reports as synced (`ok`). In production the read right after a new link
  // usually answers `notSynced` (wallet-api's sync service has not run yet), so the section shows "Your balances are being
  // loaded." until a reload, as the shot of `fiat-not-synced` shows. The DFX sign-in, the grant, the link and the balances
  // are fixtures; the shot proves no answer of the DFX API or wallet-api.
  test('shows the balances of an already synced account after the DFX link without a reload', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('notLinked') });
    const section = region(page, 'Cash balances');
    await expect(section.getByTestId('passkey-fiat-state')).toHaveText(FIAT_NOTES[1].text);
    const unexpected = await installDfxLink(page);
    await navigateInApp(page, '/wallet/buy');
    await expect(
      region(page, 'Buy').getByTestId('wallet-trade-unavailable'),
      `DFX API calls without a fixture: ${unexpected.join(', ')}`,
    ).toBeVisible({ timeout: 30_000 });
    await navigateInApp(page, '/wallet');
    await expect(section.getByTestId('passkey-fiat-available-CHF')).toHaveText('CHF 80.50');
    await expect(section.getByTestId('passkey-fiat-state')).toHaveCount(0);
    const payOut = section.getByRole('button', { name: 'Pay out CHF' });
    await payOut.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-fiat-after-link.png');
    expect(unexpected).toEqual([]);
  });
});

// The DFX login text of the local API (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general`
// template), as wallet-trade-unavailable.spec.ts answers it.
const DFX_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

function unsignedDfxToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'User',
    blockchains: ['BitcoinRegtest'],
    exp: 4102444800,
  })}.visual`;
}

// The DFX user of that sign-in, a synthetic fixture as in wallet-trade-unavailable.spec.ts.
function dfxUser(address: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: 'passkey-fiat-after-link@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 30, status: 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// The DFX sign-in of the wallet's trade page and the link of the DFX account it makes: the DFX API answers the login,
// the user and the history grant (every other DFX API call 404, the buy form is not the subject); wallet-api answers
// the link as none until the credential is stored, its merged history empty, and the balances as not linked until the
// link, then as synced. Registered after the wallet's own routes, so these answer first.
// The DFX sign-in itself starts a load of the desk that reads the balances once more, before the link is stored, as
// wallet-api then answers not linked. The link is stored only after that read was answered (or after 10 s without it),
// so that read never sees the link by the timing of the run, and only a read after the link shows the balances.
async function installDfxLink(page: Page): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  let signedIn = false;
  let readAfterSignIn = false;
  let linked = false;
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) {
      if (path.endsWith('/wallet/dfx-link')) {
        if (method === 'PUT') {
          await expect
            .poll(() => readAfterSignIn, { timeout: 10_000 })
            .toBe(true)
            .catch(() => undefined);
          linked = true;
        }
        return fulfillJson(route, {
          state: linked ? 'active' : 'none',
          linkedAt: null,
          lastSyncAt: null,
          lastError: null,
        });
      }
      if (method === 'GET' && path.endsWith('/wallet/history'))
        return fulfillJson(route, { entries: [], nextCursor: null });
      if (method === 'GET' && path.endsWith('/wallet/fiat')) {
        await fulfillJson(route, fiatBalances(linked ? 'ok' : 'notLinked'));
        if (signedIn) readAfterSignIn = true;
        return;
      }
      return route.fallback();
    }
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      signedIn = true;
      return fulfillJson(route, { accessToken: unsignedDfxToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address));
    // The buy page is not the subject: the wallet chain's asset is not buyable, so the page asks for nothing more.
    if (method === 'GET' && path === '/v1/asset') {
      return fulfillJson(route, [
        { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest', buyable: false },
      ]);
    }
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/buy/personalIban') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/historyGrant') {
      return fulfillJson(route, { id: 1, token: `dfxh_${'C'.repeat(43)}`, created: '2026-12-08T08:00:00.000Z' }, 201);
    }
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

// The merged business history (switch walletBusinessHistory, on in test.json) through useWalletApi of @dfx.swiss/react:
// page.route answers wallet-api's routes (GET wallet/dfx-link, wallet/history, history/:id, its receipt and the
// CoinTracking export). `business.mode` per call: 'hold' keeps the request open, 'fail' answers 502, any other mode
// refuses it with that wallet-api code (TransactionDropped, PricesNotSynced, ReceiptRateLimited); an unknown entry
// answers HistoryEntryNotFound. `business.history` picks the answered history: 'linked' (the default, the DFX account
// is linked), 'chain-only' (never linked: only the wallet's own chain transactions), 'revoking', 'revoked' and 'refused'
// (the link is being removed, was removed or was refused by DFX: the same transactions) or 'empty'. These shots prove no
// wallet-api answer.
type BusinessCall = 'getDfxLink' | 'getHistory' | 'getHistoryEntry' | 'getHistoryReceipt' | 'getCoinTrackingExport';
type BusinessState = {
  mode: Partial<Record<BusinessCall, string>>;
  history: 'linked' | 'chain-only' | 'revoking' | 'revoked' | 'refused' | 'empty';
};

const LINK_STATES: Record<BusinessState['history'], string> = {
  linked: 'active',
  'chain-only': 'none',
  revoking: 'revoking',
  revoked: 'revoked',
  refused: 'refused',
  empty: 'active',
};

// The removed hints about the link of the DFX account above the history (none in any link state).
const LINK_HINT = /DFX account is (not )?linked|link to your DFX account/i;

const REFUSAL_STATUS: Record<string, number> = {
  TransactionDropped: 409,
  PricesNotSynced: 503,
  ReceiptRateLimited: 429,
  HistoryEntryNotFound: 404,
};

// The wallet-api call of a request of the merged history, or undefined for every other route.
function businessCall(method: string, path: string): { call: BusinessCall; id?: string } | undefined {
  if (method !== 'GET') return undefined;
  if (path.endsWith('/wallet/dfx-link')) return { call: 'getDfxLink' };
  if (path.endsWith('/wallet/history')) return { call: 'getHistory' };
  if (path.endsWith('/wallet/history/export/cointracking')) return { call: 'getCoinTrackingExport' };
  const receipt = /\/wallet\/history\/([^/]+)\/receipt$/.exec(path);
  if (receipt) return { call: 'getHistoryReceipt', id: decodeURIComponent(receipt[1]) };
  const entry = /\/wallet\/history\/([^/]+)$/.exec(path);
  return entry ? { call: 'getHistoryEntry', id: decodeURIComponent(entry[1]) } : undefined;
}

async function installBusinessHistory(
  page: Page,
  history: BusinessState['history'] = 'linked',
): Promise<BusinessState> {
  const state: BusinessState = { mode: {}, history };
  {
    const time = '2026-11-28T09:15:00.000Z';
    const entries = [
      {
        id: 'h-swap',
        kind: 'swap',
        state: 'completed',
        time,
        legs: [
          { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
          { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
        ],
        fiatLegs: [],
        chainTxIds: [],
        dfxReference: null,
      },
      {
        id: 'h-buy',
        kind: 'buy',
        state: 'pending',
        time: '2026-11-27T16:40:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.0125', direction: 'in' }],
        fiatLegs: [{ currency: 'CHF', amount: '1000.00', direction: 'out' }],
        chainTxIds: [],
        dfxReference: 'B-48213',
      },
      {
        // A sell that ended without success: its state in red, not as pending. wallet-api answers a failed sell with
        // the BTC paid only: no fiat proceeds, and a leg of what came back only once the BTC is returned (`returned`).
        id: 'h-sell',
        kind: 'sell',
        state: 'failed',
        time: '2026-11-26T14:20:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.002', direction: 'out' }],
        fiatLegs: [],
        chainTxIds: [],
        dfxReference: 'S-30117',
      },
      {
        // A bank payout from the fiat balance that came back (wallet-api#120): what was paid out and what came back.
        id: 'f-cGF5b3V0LTc3MzE',
        kind: 'payout',
        state: 'returned',
        time: '2026-11-26T11:00:00.000Z',
        legs: [],
        fiatLegs: [
          { currency: 'EUR', amount: '300.00', direction: 'out' },
          { currency: 'EUR', amount: '300.00', direction: 'in' },
        ],
        chainTxIds: [],
        dfxReference: '7731',
      },
      {
        id: 'h-deposit',
        kind: 'deposit',
        state: 'unassigned',
        time: '2026-11-26T08:05:00.000Z',
        legs: [],
        fiatLegs: [{ currency: 'EUR', amount: '250.00', direction: 'in' }],
        chainTxIds: [],
        dfxReference: null,
      },
      {
        // A returned bank deposit: wallet-api keeps the deposit `in` and the amount sent back to the sender `out`;
        // the app shows both legs as they are, never as what came back to the user.
        id: 'd-T48C2A19F3B',
        kind: 'deposit',
        state: 'returned',
        time: '2026-11-25T16:30:00.000Z',
        legs: [],
        fiatLegs: [
          { currency: 'EUR', amount: '100.00', direction: 'in' },
          { currency: 'EUR', amount: '99.00', direction: 'out' },
        ],
        chainTxIds: [],
        dfxReference: 'T48C2A19F3B',
      },
      {
        // A chain transaction of the wallet itself, the only kind a history without the DFX account holds.
        id: `c-bitcoin-${'b'.repeat(64)}`,
        kind: 'receive',
        state: 'completed',
        time: '2026-11-25T12:00:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.0004', direction: 'in' }],
        fiatLegs: [],
        chainTxIds: [{ networkId: 'bitcoin', txId: 'b'.repeat(64) }],
        dfxReference: null,
      },
    ];
    const details: Record<string, unknown> = {
      'h-swap': {
        ...entries[0],
        fees: [
          { kind: 'dfx', currency: 'CHF', amount: '199.00' },
          { kind: 'network', assetId: 'bitcoin:BTC', amount: '0.00002' },
        ],
        // Units of `from` per unit of `to` (WalletHistoryRate): one ETH cost 1/22.05 BTC; the page shows "1 ETH = 0.04535 BTC".
        rates: [{ from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '0.04535', kind: 'exchange' }],
        paymentMethod: 'crypto',
        times: { created: time, updated: '2026-11-28T09:40:00.000Z', completed: '2026-11-28T09:41:00.000Z' },
        chainTransactions: [
          {
            networkId: 'bitcoin',
            txId: 'a'.repeat(64),
            direction: 'out',
            amount: '1',
            assetId: 'bitcoin:BTC',
            blockTime: '2026-11-28T09:30:00.000Z',
          },
          {
            networkId: 'ethereum',
            txId: `0x${'c'.repeat(64)}`,
            direction: 'in',
            amount: '22',
            assetId: 'ethereum:ETH',
            blockTime: '2026-11-28T09:41:00.000Z',
          },
        ],
      },
      'h-buy': {
        ...entries[1],
        fees: [{ kind: 'dfx', currency: 'CHF', amount: '9.90' }],
        // 1000 CHF for 0.0125 BTC: 80000 CHF per BTC; the page shows "1 BTC = 80000 CHF".
        rates: [{ from: 'CHF', to: 'bitcoin:BTC', rate: '80000', kind: 'exchange' }],
        paymentMethod: 'bank',
        times: { created: entries[1].time, updated: entries[1].time },
        chainTransactions: [],
        dfx: { uid: 'B-48213', state: 'KycRequired', reason: 'KycDataNeeded' },
      },
      'f-cGF5b3V0LTc3MzE': {
        ...entries[3],
        fees: [],
        rates: [],
        // wallet-api answers every payout of the fiat balance as a bank payment, and an ended one with the time of its
        // last movement as completed.
        paymentMethod: 'bank',
        times: {
          created: entries[3].time,
          updated: '2026-11-27T10:00:00.000Z',
          completed: '2026-11-27T10:00:00.000Z',
        },
        chainTransactions: [],
        dfx: null,
        fiatMovements: [
          {
            id: 'm-1',
            type: 'PayoutReserved',
            currency: 'EUR',
            amount: '300.00',
            direction: 'out',
            time: entries[3].time,
          },
          {
            id: 'm-2',
            type: 'PayoutSent',
            currency: 'EUR',
            amount: '300.00',
            direction: 'out',
            time: '2026-11-26T15:00:00.000Z',
          },
          {
            id: 'm-3',
            type: 'PayoutReturned',
            currency: 'EUR',
            amount: '300.00',
            direction: 'in',
            time: '2026-11-27T10:00:00.000Z',
          },
        ],
      },
      'd-T48C2A19F3B': {
        ...entries[5],
        fees: [{ kind: 'bank', currency: 'EUR', amount: '1.00' }],
        rates: [],
        paymentMethod: 'bank',
        times: {
          created: entries[5].time,
          updated: '2026-11-26T09:00:00.000Z',
          completed: '2026-11-26T09:00:00.000Z',
        },
        chainTransactions: [],
        dfx: { uid: 'T48C2A19F3B', state: 'Returned', reason: 'AccountHolderMismatch' },
      },
      // A sale the wallet paid that DFX has not processed yet (wallet-api README "Sales"): the proceeds DFX quoted,
      // marked estimated, and the payout account. Opened by its id only, so the history list above stays as it is.
      'h-sale-open': {
        id: 'h-sale-open',
        kind: 'sell',
        state: 'processing',
        time: '2026-11-28T08:00:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.00026', direction: 'out' }],
        fiatLegs: [{ currency: 'EUR', amount: '10.53', direction: 'in', estimated: true }],
        chainTxIds: [{ networkId: 'bitcoin', txId: 'c'.repeat(64) }],
        dfxReference: null,
        fees: [{ kind: 'network', assetId: 'bitcoin:BTC', amount: '0.00000043' }],
        rates: [],
        paymentMethod: 'bank',
        times: { created: '2026-11-28T08:00:00.000Z', updated: '2026-11-28T08:20:00.000Z', completed: null },
        chainTransactions: [
          {
            networkId: 'bitcoin',
            txId: 'c'.repeat(64),
            direction: 'out',
            assetId: 'bitcoin:BTC',
            amount: '0.00026',
            synced: true,
            confirmed: true,
            blockTime: '2026-11-28T08:20:00.000Z',
          },
        ],
        dfx: null,
        payoutAccount: 'CH…2957',
      },
    };
    const refuse = (route: Route, code: string) =>
      fulfillJson(route, { statusCode: REFUSAL_STATUS[code] ?? 400, code, message: code }, REFUSAL_STATUS[code] ?? 400);
    const file = (route: Route, contentType: string, name: string, body: string) =>
      route.fulfill({
        status: 200,
        contentType,
        headers: { 'content-disposition': `attachment; filename="${name}"` },
        body,
      });
    // Registered after openDesk's wallet-api routes, so it answers first; every other route falls back to them.
    await page.route('**/v1/wallet/**', async (route) => {
      const request = route.request();
      const target = businessCall(request.method(), new URL(request.url()).pathname);
      if (!target) return route.fallback();
      const mode = state.mode[target.call];
      if (mode === 'hold') return;
      if (mode === 'fail') return fulfillJson(route, { statusCode: 502, message: 'wallet-api did not answer' }, 502);
      if (mode) return refuse(route, mode);
      switch (target.call) {
        case 'getDfxLink': {
          const linked = LINK_STATES[state.history] === 'active';
          return fulfillJson(route, {
            state: LINK_STATES[state.history],
            linkedAt: linked ? time : null,
            lastSyncAt: linked ? time : null,
            lastError: null,
          });
        }
        case 'getHistory':
          return fulfillJson(route, {
            entries:
              state.history === 'empty'
                ? []
                : LINK_STATES[state.history] !== 'active'
                  ? entries.filter((entry) => entry.id.startsWith('c-'))
                  : entries,
            nextCursor: null,
            matchedAt: time,
          });
        case 'getHistoryEntry':
          return details[target.id as string]
            ? fulfillJson(route, details[target.id as string])
            : refuse(route, 'HistoryEntryNotFound');
        case 'getHistoryReceipt':
          return file(route, 'application/pdf', `dfx-receipt-${target.id}.pdf`, '%PDF-1.7');
        default:
          return file(route, 'text/csv', 'dfx-wallet-cointracking.csv', 'csv');
      }
    });
  }
  return state;
}

// openWallet with the business routes: installed after openDesk's wallet-api routes, so they answer first, and before
// the login, whose desk loads the history.
async function openWithBusinessHistory(
  page: Page,
  history: BusinessState['history'] = 'linked',
  mode: BusinessState['mode'] = {},
): Promise<BusinessState> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true);
  const state = await installBusinessHistory(page, history);
  state.mode = mode;
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  return state;
}

async function openBusinessWallet(page: Page): Promise<BusinessState> {
  const state = await openWithBusinessHistory(page);
  await expect(page.getByText('Swapped', { exact: true })).toBeVisible();
  return state;
}

async function openBusinessEntry(page: Page, name: RegExp, heading: string): Promise<BusinessState> {
  const state = await openBusinessWallet(page);
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  return state;
}

test.describe('Passkey business history', () => {
  // The business history shots are about the history, the exports and the entry pages, not the
  // portfolio above them: they keep the balance-chart desk of the portfolio off (switched
  // off with the handbook flag of passkey-desk.tsx, which exists only outside production builds and can only switch
  // off), so the history stays inside the 844 px of the phone shot.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  test('shows the merged history with a swap as one entry, a pending buy and an unassigned deposit', async ({
    page,
  }) => {
    await openBusinessWallet(page);
    await expect(page.getByText('Unassigned bank deposit', { exact: true })).toBeVisible();
    await expect(page.getByText('Failed', { exact: true })).toBeVisible();
    // The CoinTracking exports are in the wallet settings, not under the list.
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await shot(page, 'passkey-business-history.png');
  });

  test('shows the chain transactions only while the DFX account was never linked, without a hint about the link', async ({
    page,
  }) => {
    await openWithBusinessHistory(page, 'chain-only');
    await expect(page.getByText('Received', { exact: true })).toBeVisible();
    await expect(page.getByText(LINK_HINT)).toHaveCount(0);
    // The grant belongs to the DFX login: no button and no consent screen on the history. (The second export button
    // names the DFX account too, so the check looks for a link or grant button.)
    await expect(page.getByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await shot(page, 'passkey-business-history-chain-only.png');
  });

  for (const history of ['linked', 'revoking', 'revoked', 'refused'] as const) {
    test(`shows no hint about the link of the DFX account while the link is ${history}`, async ({ page }) => {
      await openWithBusinessHistory(page, history);
      // A linked history shows the DFX account's swap first; the others only the wallet's own chain transactions.
      await expect(page.getByText(history === 'linked' ? 'Swapped' : 'Received', { exact: true })).toBeVisible();
      await expect(page.getByText(LINK_HINT)).toHaveCount(0);
    });
  }

  test('shows an empty merged history', async ({ page }) => {
    await openWithBusinessHistory(page, 'empty');
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await shot(page, 'passkey-business-history-empty.png');
  });

  test('shows the loading and the failed history', async ({ page }) => {
    const business = await openWithBusinessHistory(page, 'linked', { getHistory: 'hold' });
    await expect(page.getByText('Loading transactions…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-loading.png');
    business.mode = { getHistory: 'fail' };
    // Leave the home page and come back: the list loads anew and fails.
    await navigateInApp(page, '/wallet/receive?feature=Passkey');
    await navigateInApp(page, '/wallet?feature=Passkey');
    await expect(page.getByText('Could not load transactions.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-error.png');
  });

  // The exports are a group of the wallet settings, shown while the home page shows the merged history.
  test('shows the CoinTracking export in the settings while it runs', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getCoinTrackingExport = 'hold';
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('heading', { name: 'Export', exact: true })).toBeVisible();
    await openSettingsGroup(page, 'Export');
    await settings.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    await expect(settings.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    await expect(settings.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeDisabled();
    await shot(page, 'passkey-business-export-busy.png');
  });

  test('shows a failed CoinTracking export in the settings', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getCoinTrackingExport = 'fail';
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await openSettingsGroup(page, 'Export');
    await settings.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    const exportError = settings.getByText('The export could not be downloaded. Try again.', { exact: true });
    await expect(exportError).toBeVisible();
    // The groups above Export push the error below the fold of a phone: the shot shows it.
    await exportError.scrollIntoViewIfNeeded();
    await expect(exportError).toBeInViewport();
    await shot(page, 'passkey-business-export-error.png');
  });

  test('shows a merged swap with fees, rate, times and both chain transactions', async ({ page }) => {
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toBeVisible();
    await expect(page.getByText('1 ETH = 0.04535 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-swap.png');
  });

  test('shows a returned bank payout of the fiat balance with what came back and its balance movements', async ({
    page,
  }) => {
    await openBusinessEntry(page, /Bank payout/, 'Bank payout');
    await expect(page.getByText('Returned to you', { exact: true })).toBeVisible();
    await expect(page.getByText('7731', { exact: true })).toBeVisible();
    await expect(page.getByText('Bank transfer', { exact: true })).toBeVisible();
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByTestId('business-fiat-movement')).toHaveCount(3);
    await shot(page, 'passkey-business-detail-payout-returned.png');
  });

  test('shows a returned bank deposit with the deposit and the amount sent back to the sender', async ({ page }) => {
    await openBusinessWallet(page);
    // The sixth entry: the list shows five until Show more.
    await page.getByRole('button', { name: 'Show more' }).click();
    await page.getByRole('button', { name: /^Bank deposit/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bank deposit' })).toBeVisible();
    await expect(page.getByText('+100.00 EUR / −99.00 EUR', { exact: true })).toBeVisible();
    await expect(page.getByText('Returned to you', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Refunded', { exact: true })).toBeVisible();
    await expect(page.getByText('Account holder mismatch', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-deposit-returned.png');
  });

  test('shows a pending buy with its bank payment', async ({ page }) => {
    await openBusinessEntry(page, /Bought/, 'Bought');
    await expect(page.getByText('Bank transfer', { exact: true })).toBeVisible();
    await expect(page.getByText('KYC required', { exact: true })).toBeVisible();
    await expect(page.getByText('KYC data needed', { exact: true })).toBeVisible();
    await expect(page.getByText('1 BTC = 80000 CHF', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-buy.png');
  });

  test('shows the receipt download while it runs', async ({ page }) => {
    const business = await openBusinessEntry(page, /Bought/, 'Bought');
    business.mode.getHistoryReceipt = 'hold';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(page.getByRole('button', { name: 'Preparing the receipt…' })).toBeDisabled();
    await shot(page, 'passkey-business-receipt-busy.png');
  });

  test('shows the refused receipts', async ({ page }) => {
    const business = await openBusinessEntry(page, /Bought/, 'Bought');
    business.mode.getHistoryReceipt = 'TransactionDropped';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('This transaction was dropped by the network. There is no receipt for it.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-error.png');
    business.mode.getHistoryReceipt = 'PricesNotSynced';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('No exchange rate is stored for this receipt yet. Try again later.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-rate.png');
    business.mode.getHistoryReceipt = 'ReceiptRateLimited';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('Too many receipts were requested. Try again in a minute.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-limited.png');
    business.mode.getHistoryReceipt = 'fail';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(page.getByText('The receipt could not be downloaded. Try again.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-receipt-failed.png');
  });

  test('shows that the clipboard is not available on an entry', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await page.getByRole('button', { name: 'Copy transaction ID' }).first().click();
    // The status line comes after the chain transactions, below the first screen of the phone: the shot shows it.
    const status = page.getByText('Clipboard is not available.', { exact: true });
    await expect(status).toBeVisible();
    await status.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-business-detail-no-clipboard.png');
  });

  test('shows a copied chain transaction id', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await page.getByRole('button', { name: 'Copy transaction ID' }).first().click();
    // The status line comes after the chain transactions, below the first screen of the phone: the shot shows it.
    const status = page.getByText('Transaction ID copied', { exact: true });
    await expect(status).toBeVisible();
    await status.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-business-detail-copied.png');
  });

  test('shows a sale DFX has not processed yet with its proceeds about and its payout account', async ({ page }) => {
    await openBusinessWallet(page);
    await navigateInApp(page, '/wallet/tx/h-sale-open?feature=Passkey');
    await expect(page.getByRole('heading', { level: 1, name: 'Sold' })).toBeVisible();
    await expect(page.getByText('Sale in progress', { exact: true })).toBeVisible();
    await expect(page.getByText('about 10.53 EUR', { exact: true })).toBeVisible();
    await expect(page.getByText('CH…2957', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-sale-open.png');
  });

  test('shows the loading, the failed and the unknown entry', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getHistoryEntry = 'hold';
    await navigateInApp(page, '/wallet/tx/h-swap?feature=Passkey');
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-loading.png');
    business.mode.getHistoryEntry = 'fail';
    await navigateInApp(page, '/wallet/tx/h-buy?feature=Passkey');
    await expect(page.getByText('Could not load the transaction.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-error.png');
    delete business.mode.getHistoryEntry;
    await navigateInApp(page, '/wallet/tx/h-unknown?feature=Passkey');
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-detail-missing.png');
  });
});

// Cancel payment (switch walletBitcoinCancel, on in test.json): wallet-api's `cancellable` and `cancellation` of an
// outgoing payment and its prepared replacement are fixtures; the SDK verifies and signs that replacement.
test.describe('Passkey cancel payment', () => {
  const TXID = '7'.repeat(64);
  const sent = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    ...change,
  });
  const cancellation = (state: string) => ({
    txid: '6'.repeat(64),
    state,
    fee: 392,
    refund: 99_608,
    reason: state === 'failed' ? 'insufficient fee' : null,
  });

  // The page scrolls inside its container and the picture is the viewport: a review card that fits is scrolled into
  // view whole, its border included, before its picture.
  async function showCancelCard(page: Page): Promise<void> {
    const card = page.getByTestId('passkey-cancel-payment');
    await card.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expect(card).toBeInViewport({ ratio: 1 });
  }

  test('offers Cancel payment on the transaction page of a payment wallet-api can cancel, not on the home page', async ({
    page,
  }) => {
    // The payment is wallet-api's and, unconfirmed, in the Bitcoin history: one row of the history, with wallet-api's
    // status, and no list of its own.
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    // Keep payment belongs to the prepared review: wallet-api answers the cancellation.
    await openLoadedWallet(page, { account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] }, cancel: 'ok' });
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    const row = history.getByRole('button', { name: /Sent, waiting for confirmation/ });
    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    // The page scrolls inside its container: the state is in the picture only once it is scrolled into view.
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport();
    await shot(page, 'passkey-home-outgoing-cancel.png');

    // A tap on the payment's history row opens its transaction page, the only place of Cancel payment.
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${TXID}`));
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment')).toBeVisible();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Keep payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    // Back home, the row opens the same page again.
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await history.getByRole('button', { name: /Sent, waiting for confirmation/ }).click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${TXID}`));
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible();
  });

  test('shows the review of the cancellation with the new fee and the refund, and the sent cancellation', async ({
    page,
  }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'ok' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    // The refund, both fees and both buttons in the picture.
    const keep = page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Keep payment' });
    await keep.scrollIntoViewIfNeeded();
    await expect(keep).toBeInViewport();
    await expect(page.getByText('Refund to your wallet', { exact: true })).toBeInViewport();
    await shot(page, 'passkey-tx-cancel-review.png');
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible();
    // The page reloaded wallet-api's answer: the cancellation is pending and the payment is no longer offered.
    await expect(page.getByTestId('passkey-cancellation')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await shot(page, 'passkey-tx-cancel-sent.png');
  });

  // SEC-276: wallet-api sends the signed payment it replaces; the device proves its fee from it and shows that fee.
  test('shows the review of the cancellation with the fee the device proved for the payment', async ({ page }) => {
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    await openLoadedWallet(page, {
      account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] },
      cancel: 'proven',
    });
    // The payment and its history row carry the txid of the signed payment (installDeskRoutes): the row opens its
    // transaction page.
    await page
      .getByRole('region', { name: 'History' })
      .getByRole('button', { name: /Sent, waiting for confirmation/ })
      .click();
    await expect(page).toHaveURL(/\/wallet\/tx\/[0-9a-f]{64}/);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('Network fee paid so far', { exact: true })).toBeVisible();
    await expect(review.getByText('Refund to your wallet', { exact: true })).toBeVisible();
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-review-proven.png');
  });

  test('refuses a cancellation whose signed payment the device cannot prove, before anything is signed', async ({
    page,
  }) => {
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    // The payment carries the txid of the signed payment wallet-api sends, but its signature is not valid: the wallet
    // package refuses it (`cancel-mismatch`), as it would a payment this wallet did not sign.
    await openLoadedWallet(page, {
      account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] },
      cancel: 'unproven',
    });
    await page
      .getByRole('region', { name: 'History' })
      .getByRole('button', { name: /Sent, waiting for confirmation/ })
      .click();
    await expect(page).toHaveURL(/\/wallet\/tx\/[0-9a-f]{64}/);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('alert')).toHaveText(
      'The cancellation could not be verified on this device. Nothing was signed.',
    );
    await expect(review.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-unproven.png');
  });

  test('shows the review while wallet-api prepares the cancellation', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'hold' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('Preparing the cancellation…', { exact: true })).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-preparing.png');
  });

  test('shows the review while the cancellation is sent', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'hold' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('Sending the cancellation…', { exact: true })).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-sending.png');
  });

  // The cancellation is a transaction of its own and is confirmed with the passkey as well (wallet-api
  // transactionPasskeyConfirmation): a cancelled ceremony sends no replacement, and the review says so.
  test('shows a cancellation the passkey did not confirm', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'ok' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    await cancelNextPasskey(page);
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'Not confirmed with your passkey. Nothing was sent.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-not-confirmed.png');
  });

  // The passkey confirmation of the cancellation could not start (wallet-api refused its begin): no replacement was
  // signed or sent, and the review says so without Try again.
  test('shows a cancellation the passkey could not confirm', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [sent()] },
      cancel: 'ok',
      submit: 'ok',
      confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-confirmation-failed.png');
  });

  test('shows a cancellation whose submit wallet-api refused', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'refused' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'The cancellation was not sent. The payment is still waiting for confirmation.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-submit-refused.png');
  });

  for (const [submit, name, text] of [
    [
      'other-txid',
      'passkey-tx-cancel-may-be-sent.png',
      'The cancellation may have been sent. Try again submits this same cancellation again.',
    ],
    [
      'retryable',
      'passkey-tx-cancel-submit-retryable.png',
      'The cancellation was not sent. The payment is still waiting for confirmation.',
    ],
    [
      'expired',
      'passkey-tx-cancel-expired.png',
      'This cancellation has expired. Nothing was sent. Cancel payment prepares a new one.',
    ],
  ] as const) {
    test(`shows a cancellation whose submit ended as ${submit}`, async ({ page }) => {
      await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      await page.getByRole('button', { name: 'Cancel payment' }).click();
      const review = page.getByTestId('passkey-cancel-payment');
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(review.getByRole('alert')).toHaveText(text);
      await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(submit === 'expired' ? 0 : 1);
      await showCancelCard(page);
      await shot(page, name);
    });
  }

  test('shows a payment being cancelled in the history, and no longer a cancelled one', async ({ page }) => {
    const cancelling = sent({ txid: '5'.repeat(64), cancellable: false, cancellation: cancellation('pending') });
    const cancelled = sent({ status: 'replaced', cancellable: false, cancellation: cancellation('cancelled') });
    await openLoadedWallet(page, { account: { outgoing: [cancelling, cancelled] } });
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    const cancellingRow = history.getByRole('button', { name: /Cancelling…/ });
    await expect(cancellingRow).toBeVisible();
    // A cancelled payment never reaches the chain: the history shows no row of it.
    await expect(history.getByRole('button', { name: /Sent Bitcoin/ })).toHaveCount(1);
    await expect(history.getByText('Cancelled', { exact: true })).toHaveCount(0);
    await cancellingRow.scrollIntoViewIfNeeded();
    await expect(cancellingRow).toBeInViewport();
    await shot(page, 'passkey-home-outgoing-cancelling.png');
  });

  test('shows the refusal of wallet-api in the review', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [sent()] },
      cancel: { statusCode: 409, code: 'PaymentConfirmed', message: 'PaymentConfirmed', retryable: false },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-error.png');
  });

  for (const [state, status, name] of [
    ['pending', 'broadcast', 'passkey-tx-cancel-pending.png'],
    ['cancelled', 'replaced', 'passkey-tx-cancelled.png'],
    ['confirmedFirst', 'confirmed', 'passkey-tx-cancel-confirmed-first.png'],
    ['failed', 'broadcast', 'passkey-tx-cancel-failed.png'],
  ] as const) {
    test(`shows the cancellation state ${state} on the transaction page`, async ({ page }) => {
      // A payment confirmed first is in a block, with its time and height, as wallet-api answers it.
      const block = status === 'confirmed' ? { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 } : {};
      const row = sent({ status, ...block, cancellable: state === 'failed', cancellation: cancellation(state) });
      await openLoadedWallet(page, { account: { outgoing: [row] } });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      await expect(page.getByTestId('passkey-cancellation')).toBeVisible();
      await shot(page, name);
    });
  }
});

// Speed up (wallet-api's switch bitcoinSpeedUp, on in DESK_CONFIG, which every state of this block asks for; every other
// state keeps the routes' default config without it, as on develop): wallet-api's `speedUp` of a payment or
// an incoming transaction and its prepared replacement or child are fixtures (helpers/passkey-wallet.ts); the SDK
// verifies and signs them. Every outgoing row and every unconfirmed history row carries the values wallet-api `develop`
// answers in that state (`outgoingView`: `cancellable` from `cancelRefusal`, `speedUp` from `speedUpRefusal`,
// `currentTxid` the live version; `historyWithSpeedUp` for the unconfirmed history rows), so no baseline pins a screen
// production never shows. The account's confirmed receipt (DESK_RECEIVED) carries no `speedUp`, where wallet-api answers
// `{ possible: false, reason: 'ParentConfirmed' }`; the page shows nothing of a speed-up for a confirmed row either way. These shots prove no wallet-api answer and no broadcast
// (e2e-stack/specs/passkey-speed-up*.spec.ts do). The payment is the one the desk wallet signed in the fixture: the device
// accepts a speed-up only of a version the wallet signed, starting at the txid the page names.
test.describe('Passkey speed up', () => {
  const TXID = deskSpeedUpPaymentTxid();
  const FASTER = '6'.repeat(64);
  const PARENT = '9'.repeat(64);
  const CHILD = '8'.repeat(64);
  const sent = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    speedUp: { possible: true },
    replacementKind: null,
    currentTxid: TXID,
    parentTxid: null,
    ...change,
  });
  // A child of the incoming payment PARENT in an outbox status, with wallet-api's answer for it: a broadcast child is
  // cancellable and can be sped up like any payment; a confirmed one answers PaymentAlreadyConfirmed, a refused one
  // SpeedUpNotPossible, and neither is cancellable.
  const childOf = (status: 'broadcast' | 'confirmed' | 'rejected') => ({
    ...sent({ txid: CHILD, status, fee: 554, amount: 59_446, currentTxid: CHILD, parentTxid: PARENT }),
    ...(status === 'confirmed' ? { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 } : {}),
    cancellable: status === 'broadcast',
    speedUp:
      status === 'broadcast'
        ? { possible: true }
        : { possible: false, reason: status === 'confirmed' ? 'PaymentAlreadyConfirmed' : 'SpeedUpNotPossible' },
  });
  const faster = (status: string, change: Record<string, unknown> = {}) => ({
    ...sent({ txid: FASTER, status, fee: 423, replacesTxid: TXID, replacementKind: 'speedUp', currentTxid: FASTER }),
    prepareId: 'prep-faster',
    createdAt: '2026-11-28T10:05:00.000Z',
    // Its own broadcast, after the payment's; none while queued or when the node refused it or it was never sent (its card
    // then shows its creation time).
    broadcastAt: ['queued', 'rejected', 'failed'].includes(status) ? null : '2026-11-28T10:05:01.000Z',
    cancellable: false,
    speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
    ...change,
  });
  const review = (page: Page) => page.getByTestId('passkey-speed-up');

  // The page scrolls inside its container and the picture is the viewport: the review card is scrolled into view whole.
  async function showSpeedUpCard(page: Page): Promise<void> {
    const card = review(page);
    await card.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expect(card).toBeInViewport({ ratio: 1 });
  }

  // Every speed-up state shows what its catalog entry (e2e/visual/passkey-catalog.json) says it is about, whole: `last`,
  // the lowest of those elements, is scrolled to the bottom of the viewport, and it and every other one must lie in the
  // viewport whole, so a picture that cuts the subject of its state cannot pass.
  async function showWhole(last: Locator, ...others: Locator[]): Promise<void> {
    await last.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    for (const element of [last, ...others]) await expect(element).toBeInViewport({ ratio: 1 });
  }

  // The sentence of a speed-up or child state and both transactions of its pair, whole, with the buttons named (in the
  // order of the page: Cancel payment above Speed up).
  async function showSpeedUpState(page: Page, ...buttons: string[]): Promise<void> {
    const pair = page.getByTestId('passkey-speed-up-txs');
    const named = buttons.map((name) => page.getByRole('button', { name, exact: true }));
    await showWhole(
      named.at(-1) ?? pair,
      page.getByTestId('passkey-speed-up-state'),
      pair,
      pair.getByTestId('passkey-tx-original'),
      pair.getByTestId('passkey-tx-replacement'),
      ...named,
    );
  }

  // The review's figures and choices that its catalog entry names, whole.
  async function showReview(page: Page, ...labels: string[]): Promise<void> {
    const keep = review(page).getByRole('button', { name: 'Keep as it is' });
    await showWhole(keep, ...labels.map((label) => review(page).getByText(label, { exact: true })));
  }

  // The wallet with a second incoming payment in its history (two «Received Bitcoin» rows).
  async function openWalletWithIncoming(page: Page, options: DeskRouteOptions): Promise<void> {
    await openWallet(page, { config: DESK_CONFIG, ...options });
    await expect(page.getByRole('button', { name: /Received Bitcoin/ })).toHaveCount(2);
  }

  async function openPayment(page: Page, options: DeskRouteOptions): Promise<void> {
    await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [sent()] }, ...options });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toBeVisible();
  }

  test('offers Speed up next to Cancel payment, shows the review and the payment being sped up', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'ok' });
    const cancel = page.getByRole('button', { name: 'Cancel payment' });
    await expect(cancel).toBeVisible();
    await showWhole(page.getByRole('button', { name: 'Speed up', exact: true }), cancel);
    await shot(page, 'passkey-tx-speed-up-offer.png');

    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(review(page).getByText('New fee rate', { exact: true })).toBeVisible();
    await expect(review(page).getByText(SEND_DESTINATION)).toBeVisible();
    await showReview(
      page,
      'Current fee rate',
      'New fee rate',
      'Additional network fee',
      'New total network fee',
      'Recipient',
      'Amount',
      'Stays in your wallet',
    );
    await expect(review(page).getByText(SEND_DESTINATION)).toBeInViewport({ ratio: 1 });
    await expect(review(page).getByRole('button', { name: 'Speed up', exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-review.png');

    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    const sentNote = page.getByText('The speed-up was sent. Its status is shown on this page.');
    await expect(sentNote).toBeVisible();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'A faster version of this payment is being sent. It waits for confirmation.',
    );
    await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
    const pair = page.getByTestId('passkey-speed-up-txs');
    await showWhole(
      sentNote,
      page.getByTestId('passkey-speed-up-state'),
      pair.getByTestId('passkey-tx-original'),
      pair.getByTestId('passkey-tx-replacement'),
    );
    await shot(page, 'passkey-tx-speed-up-sent.png');
  });

  test('shows the review while wallet-api prepares the speed-up', async ({ page }) => {
    await openPayment(page, { speedUp: 'hold' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByText('Preparing the speed-up…', { exact: true })).toBeVisible();
    await showSpeedUpCard(page);
    await expect(page.getByText('Preparing the speed-up…', { exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-preparing.png');
  });

  test('shows the review while the speed-up is sent', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'hold' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByText('Sending the speed-up…', { exact: true })).toBeVisible();
    await showSpeedUpCard(page);
    await expect(page.getByText('Sending the speed-up…', { exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-sending.png');
  });

  test('asks for the confirmation of a high fee before the speed-up can be sent', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    // wallet-api's highest rate for this config and these fees (feeRateLimits: 5 × fast 3, at least 10, so 15): far
    // above the fast rate.
    await review(page).getByLabel('Fee rate (sat/vB)').fill('15');
    await review(page).getByRole('button', { name: 'Apply' }).click();
    await expect(review(page).getByTestId('passkey-speed-up-high-fee')).toBeVisible();
    await expect(review(page).getByRole('button', { name: 'Speed up', exact: true })).toBeDisabled();
    await showReview(page, 'New fee rate', 'New total network fee');
    await expect(review(page).getByTestId('passkey-speed-up-high-fee')).toBeInViewport({ ratio: 1 });
    await expect(review(page).getByRole('button', { name: 'Speed up', exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-high-fee.png');
  });

  // A submit without an outcome keeps the review with Try again and Keep as it is (the two choices of a decision).
  test('shows a speed-up whose submit may have gone out', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'other-txid' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(review(page).getByRole('alert')).toHaveText(
      'The speed-up may have been sent. Try again submits this same speed-up again.',
    );
    await expect(review(page).getByRole('button', { name: 'Try again' })).toBeVisible();
    await showReview(page);
    await expect(review(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(review(page).getByRole('button', { name: 'Try again' })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-may-be-sent.png');
  });

  // A final refusal of the submit ends the review: the page shows the sentence in its place, and no Close at the bottom
  // (CONTRIBUTING.md, "Navigation: the way back"). The node's refusal is wallet-api's BroadcastRejected (422).
  for (const [submit, name, text] of [
    [
      'broadcast-rejected',
      'passkey-tx-speed-up-submit-refused.png',
      'The speed-up was not sent. Nothing changed for this transaction.',
    ],
    [
      'expired',
      'passkey-tx-speed-up-expired.png',
      'This speed-up has expired. Nothing was sent. Speed up prepares a new one.',
    ],
  ] as const) {
    test(`shows a speed-up whose submit ended as ${submit}`, async ({ page }) => {
      await openPayment(page, { speedUp: 'ok', submit });
      await page.getByRole('button', { name: 'Speed up', exact: true }).click();
      await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
      const end = page.getByTestId('passkey-speed-up-end');
      await expect(end).toHaveText(text);
      await expect(review(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
      await end.scrollIntoViewIfNeeded();
      await expect(end).toBeInViewport({ ratio: 1 });
      await shot(page, name);
    });
  }

  // The speed-up is a transaction of its own and is confirmed with the passkey like a payment and a cancellation
  // (wallet-api transactionPasskeyConfirmation, on in DESK_CONFIG): a cancelled ceremony, or one that could not start
  // (wallet-api refused its begin), signs and sends nothing, and the review ends with the gate's sentence.
  for (const [name, text, options] of [
    ['passkey-tx-speed-up-not-confirmed.png', 'Not confirmed with your passkey. Nothing was sent.', {}],
    [
      'passkey-tx-speed-up-confirmation-failed.png',
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
      { confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' } },
    ],
  ] as const) {
    test(`shows a speed-up the passkey did not confirm (${name})`, async ({ page }) => {
      await openPayment(page, { speedUp: 'ok', submit: 'ok', ...options });
      await page.getByRole('button', { name: 'Speed up', exact: true }).click();
      await expect(review(page).getByText('New fee rate', { exact: true })).toBeVisible();
      if (name === 'passkey-tx-speed-up-not-confirmed.png') await cancelNextPasskey(page);
      await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
      const end = page.getByTestId('passkey-speed-up-end');
      await expect(end).toHaveText(text);
      await expect(review(page)).toHaveCount(0);
      await end.scrollIntoViewIfNeeded();
      await expect(end).toBeInViewport({ ratio: 1 });
      await shot(page, name);
    });
  }

  // The fixture payment has change: wallet-api's refusal for a fee neither the change nor further coins pay is
  // InsufficientFunds (SpeedUpSendsEverything only comes for a payment without change). It depends on the rate: the
  // review keeps the rate field with the refusal for the rate asked (the fast rate, 3 sat/vB).
  test('shows the refusal of wallet-api in the review', async ({ page }) => {
    await openPayment(page, {
      speedUp: { statusCode: 422, code: 'InsufficientFunds', message: 'InsufficientFunds', retryable: false },
    });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(
      review(page).getByText(
        'At 3 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.',
      ),
    ).toBeVisible();
    await expect(review(page).getByLabel('Fee rate (sat/vB)')).toHaveValue('3');
    await showReview(
      page,
      'At 3 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.',
    );
    await expect(review(page).getByLabel('Fee rate (sat/vB)')).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-error.png');
  });

  test('names the reason instead of Speed up where it helps', async ({ page }) => {
    // Another payment spends an output of it: wallet-api answers PaymentSpentOnward and, for cancel,
    // PaymentHasDescendants, so it is not cancellable either.
    const row = sent({ cancellable: false, speedUp: { possible: false, reason: 'PaymentSpentOnward' } });
    await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [row] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByTestId('passkey-speed-up-reason')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(0);
    await showWhole(page.getByTestId('passkey-speed-up-reason'));
    await shot(page, 'passkey-tx-speed-up-reason.png');
  });

  // wallet-api answers ParentFeeSufficient for the suggested rate of an incoming payment: the review opens in its
  // rate-only step (no figures), without the owner's hint, which shows only once a child is prepared.
  test('keeps the rate field of an incoming payment when wallet-api answers ParentFeeSufficient, without the hint', async ({
    page,
  }) => {
    await openWalletWithIncoming(page, {
      incomingSpeedUp: { possible: true },
      speedUp: { statusCode: 422, code: 'ParentFeeSufficient', message: 'ParentFeeSufficient', retryable: false },
    });
    const pending = page.getByRole('button', { name: /Received Bitcoin/ }).filter({ hasText: 'Unconfirmed' });
    await pending.click();
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(
      review(page).getByText('At 3 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.'),
    ).toBeVisible();
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toHaveCount(0);
    await expect(review(page).getByText('New fee rate', { exact: true })).toHaveCount(0);
    await showReview(page, 'At 3 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.');
    await expect(review(page).getByLabel('Fee rate (sat/vB)')).toBeInViewport({ ratio: 1 });
    await expect(review(page).getByRole('heading', { name: 'Speed up this incoming payment?' })).toBeInViewport({
      ratio: 1,
    });
    await shot(page, 'passkey-tx-speed-up-incoming-rate.png');
  });

  test('speeds up an incoming payment by a child, with the hint', async ({ page }) => {
    await openWalletWithIncoming(page, { incomingSpeedUp: { possible: true }, speedUp: 'ok', submit: 'ok' });
    const pending = page.getByRole('button', { name: /Received Bitcoin/ }).filter({ hasText: 'Unconfirmed' });
    await pending.click();
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toBeVisible();
    await showReview(page, 'Current fee rate', 'New fee rate', 'New total network fee', 'Stays in your wallet');
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toBeInViewport({ ratio: 1 });
    await expect(review(page).getByRole('button', { name: 'Speed up', exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-speed-up-incoming-review.png');
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'A transaction that speeds up this payment is being sent. It waits for confirmation.',
    );
    await showSpeedUpState(page);
    await shot(page, 'passkey-tx-speed-up-child-pending.png');
  });

  for (const [state, rows, name] of [
    [
      'spedUp',
      [
        sent({
          status: 'replaced',
          currentTxid: FASTER,
          cancellable: false,
          speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
        }),
        faster('confirmed', { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 }),
      ],
      'passkey-tx-sped-up.png',
    ],
    [
      'confirmedFirst',
      [
        sent({
          status: 'confirmed',
          confirmedAt: '2026-11-28T10:10:00.000Z',
          blockHeight: 412,
          cancellable: false,
          speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
        }),
        faster('rejected'),
      ],
      'passkey-tx-speed-up-confirmed-first.png',
    ],
    ['failed', [sent(), faster('rejected', { reason: 'insufficient fee' })], 'passkey-tx-speed-up-failed.png'],
  ] as const) {
    test(`shows the speed-up state ${state} on the transaction page`, async ({ page }) => {
      await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [...rows] } });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toBeVisible();
      // In a block: neither Speed up nor Cancel payment; a refused faster version leaves both to the waiting payment.
      const offered = state === 'failed' ? 1 : 0;
      await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(offered);
      await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(offered);
      await showSpeedUpState(page, ...(state === 'failed' ? ['Cancel payment', 'Speed up'] : []));
      await shot(page, name);
    });
  }

  // A sale whose faster version is in a block (DFXswiss/app#2113): wallet-api names the sale on the payment and on its
  // faster version, and the page stays the page of the sale: its title, the sale confirmed and processed by DFX, the
  // sentence and the cards in the words of a sale, no recipient.
  test('shows a sale whose faster version is in a block as the sale on the transaction page', async ({ page }) => {
    const sale = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    await openLoadedWallet(page, {
      config: DESK_CONFIG,
      account: {
        outgoing: [
          {
            ...sent({
              status: 'replaced',
              currentTxid: FASTER,
              cancellable: false,
              speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
            }),
            sale,
          },
          { ...faster('confirmed', { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 }), sale },
        ],
      },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'This sale was confirmed with the higher network fee. DFX is processing it.',
    );
    await expect(page.getByTestId('passkey-tx-replacement-status')).toHaveText('Sale confirmed, DFX is processing it');
    await expect(page.getByText('Recipient', { exact: true })).toHaveCount(0);
    // The sale's proceeds and payout account, its sentence and both cards in the words of a sale; the title above them
    // does not fit the same viewport.
    await showSpeedUpState(page);
    await expect(page.getByText('Proceeds', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Payout account', { exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-sped-up-sale.png');
  });

  for (const [state, status, name] of [
    ['confirmed', 'confirmed', 'passkey-tx-speed-up-child-confirmed.png'],
    ['failed', 'rejected', 'passkey-tx-speed-up-child-failed.png'],
  ] as const) {
    test(`shows the child state ${state} on the incoming payment's page`, async ({ page }) => {
      // wallet-api's `historyWithSpeedUp`: a confirmed incoming row answers ParentConfirmed; once its child was refused
      // the output is free again and the incoming payment can be sped up anew.
      const incoming: DeskHistoryRow = {
        txid: PARENT,
        confirmed: status === 'confirmed',
        ...(status === 'confirmed' ? { height: 412, time: 1795860600 } : {}),
        netAmount: 60_000,
        direction: 'incoming',
        speedUp: status === 'confirmed' ? { possible: false, reason: 'ParentConfirmed' } : { possible: true },
      };
      // A confirmed child is in the incoming payment's block: confirmed together.
      await openWalletWithIncoming(page, {
        account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf(status)] },
      });
      await navigateInApp(page, `/wallet/tx/${PARENT}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(
        status === 'rejected' ? 1 : 0,
      );
      await showSpeedUpState(page, ...(status === 'rejected' ? ['Speed up'] : []));
      await shot(page, name);
    });
  }

  // The incoming payment confirmed in a block before its child (its own fee was enough): both pages say so.
  for (const [where, name, text] of [
    [
      'incoming',
      'passkey-tx-speed-up-child-before.png',
      'This payment was confirmed before the transaction that was meant to speed it up. It was confirmed without the speed-up.',
    ],
    [
      'child',
      'passkey-tx-speed-up-child-own-before.png',
      'The incoming payment was confirmed without this transfer. This transfer now only moves the amount within your wallet and waits for confirmation.',
    ],
  ] as const) {
    test(`shows an incoming payment confirmed before its child on the ${where} page`, async ({ page }) => {
      const incoming: DeskHistoryRow = {
        txid: PARENT,
        confirmed: true,
        height: 412,
        time: 1795860600,
        netAmount: 60_000,
        direction: 'incoming',
        speedUp: { possible: false, reason: 'ParentConfirmed' },
      };
      await openWalletWithIncoming(page, {
        account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf('broadcast')] },
      });
      await navigateInApp(page, `/wallet/tx/${where === 'incoming' ? PARENT : CHILD}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(text);
      await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
      // The child's own page offers what wallet-api offers for a broadcast child: Cancel payment and Speed up.
      await showSpeedUpState(page, ...(where === 'child' ? ['Cancel payment', 'Speed up'] : []));
      await shot(page, name);
    });
  }

  test("says on the child's own page which incoming payment it speeds up", async ({ page }) => {
    const incoming: DeskHistoryRow = {
      txid: PARENT,
      confirmed: false,
      netAmount: 60_000,
      direction: 'incoming',
      speedUp: { possible: false, reason: 'OutputAlreadySpent' },
    };
    await openWalletWithIncoming(page, {
      account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf('broadcast')] },
    });
    await navigateInApp(page, `/wallet/tx/${CHILD}?feature=Passkey`);
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'This transfer to your wallet was made to speed up an incoming payment. It waits for confirmation.',
    );
    await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
    // wallet-api offers both for a broadcast child, as for any payment of the account.
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible();
    await showSpeedUpState(page, 'Cancel payment', 'Speed up');
    await shot(page, 'passkey-tx-speed-up-child-own.png');
  });

  test('shows a payment being sped up once in the history on the home page', async ({ page }) => {
    await openLoadedWallet(page, {
      config: DESK_CONFIG,
      account: { outgoing: [sent({ currentTxid: FASTER }), faster('broadcast')] },
    });
    const history = page.getByRole('region', { name: 'History' });
    const row = history.getByRole('button', { name: /Speeding up…/ });
    await expect(row).toHaveCount(1);
    // The faster version is no second row: the history holds the fixture's received payment and this payment.
    await expect(history.getByRole('button')).toHaveCount(2);
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-home-outgoing-speeding-up.png');
  });
});

// A sale the wallet paid on the Sell page (wallet-api README "Sales"): wallet-api names it (`sale`) on the payment's
// outgoing row and history row; the wallet shows it as a sale in every state, never as a payment to DFX's deposit
// address. The rows are fixtures.
test.describe('Passkey sale', () => {
  const TXID = '4'.repeat(64);
  const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
  const paid = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    amount: 26_000,
    fee: 43,
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    sale: SALE,
    ...change,
  });
  const row = (confirmed: boolean) => ({
    txid: TXID,
    confirmed,
    ...(confirmed ? { time: 1764324600, height: 412, confirmations: 1 } : {}),
    netAmount: -26_043,
    fee: 43,
    direction: 'outgoing',
    sale: SALE,
  });
  const cancellation = (state: string) => ({
    txid: '6'.repeat(64),
    state,
    fee: 392,
    refund: 25_608,
    reason: state === 'failed' ? 'insufficient fee' : null,
  });

  test('shows the sale in the history and its page, unconfirmed, with Cancel sale', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [paid()], history: [row(false), DESK_RECEIVED] },
      cancel: 'ok',
      submit: 'refused',
    });
    const history = page.getByRole('region', { name: 'History' });
    const sold = history.getByRole('button', { name: /Sold/ });
    await expect(sold).toHaveCount(1);
    await expect(sold).toContainText('≈ +10.53 EUR');
    await expect(history.getByRole('button', { name: /Sent/ })).toHaveCount(0);
    await sold.scrollIntoViewIfNeeded();
    await expect(sold).toBeInViewport();
    await shot(page, 'passkey-home-sale.png');

    await sold.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByText('Recipient', { exact: true })).toHaveCount(0);
    await expect(page.getByText('about 10.53 EUR', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-sale-cancel-hint')).toBeVisible();
    await shot(page, 'passkey-tx-sale.png');

    await page.getByRole('button', { name: 'Cancel sale' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('heading', { name: 'Cancel this sale?' })).toBeVisible();
    const keep = review.getByRole('button', { name: 'Keep sale' });
    await keep.scrollIntoViewIfNeeded();
    await expect(keep).toBeInViewport();
    await shot(page, 'passkey-tx-sale-cancel-review.png');

    await review.getByRole('button', { name: 'Cancel sale' }).click();
    await expect(review.getByRole('alert')).toHaveText(
      'The cancellation was not sent. The sale is still waiting for confirmation.',
    );
    await review.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expect(review).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-sale-cancel-refused.png');
  });

  test('shows a sale in a block that DFX has not processed yet', async ({ page }) => {
    const confirmed = paid({ status: 'confirmed', cancellable: false, blockHeight: 412 });
    // The wallet received the coins it sold: openLoadedWallet waits for that row.
    await openLoadedWallet(page, { account: { outgoing: [confirmed], history: [row(true), DESK_RECEIVED] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByText('Sale confirmed, DFX is processing it', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel sale' })).toHaveCount(0);
    await shot(page, 'passkey-tx-sale-confirmed.png');
  });

  test('shows a sale whose cancellation waits for a block', async ({ page }) => {
    const cancelling = paid({ cancellable: false, cancellation: cancellation('pending') });
    await openLoadedWallet(page, { account: { outgoing: [cancelling], history: [row(false), DESK_RECEIVED] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByTestId('passkey-cancellation')).toHaveText(
      'A cancellation of this sale is being sent. It waits for confirmation.',
    );
    await expect(page.getByTestId('passkey-tx-original-status')).toHaveText('Sale is being cancelled…');
    await shot(page, 'passkey-tx-sale-cancelling.png');
  });
});

// A device account as `GET wallet/wallets?kind=xpub&blockchain=BitcoinRegtest` answers it (wallet-api filters: only
// the xpub wallets of the open network), with its account descriptor. A fixture: no device and no wallet-api derived it.
// The page sends the filter as a query, so the route takes the path with or without one.
const HARDWARE_WALLETS_ROUTE = /\/v1\/wallet\/wallets(\?.*)?$/;
const HARDWARE_TPUB =
  'tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M';
const HARDWARE_WALLETS = {
  items: [
    {
      id: '0b7c2d4e-5f60-4a1b-9c2d-3e4f5a6b7c8d',
      kind: 'xpub',
      createdAt: '2026-12-01T10:00:00.000Z',
      blockchains: ['BitcoinRegtest'],
      watchOnly: true,
      spendableScriptTypes: [],
      readOnlyReason: 'WatchOnly',
      syncState: 'synced',
      descriptor: `wpkh([f23a9c01/84h/1h/0h]${HARDWARE_TPUB}/<0;1>/*)`,
      descriptors: [],
      addresses: [
        {
          blockchain: 'BitcoinRegtest',
          address: 'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
          scriptType: 'wpkh',
          descriptor: null,
          chain: 0,
          index: 0,
          syncing: false,
        },
      ],
      secret: null,
    },
  ],
};

// /wallet/hardware (switch hardwareWallets, on in test.json). The pinned @dfx.swiss/react has the wallet management
// calls, so an open wallet offers the devices this Chromium reaches and lists the device accounts of wallet-api.
// The page starts with the device selection in the design of the login screen's wallet selection; a chosen device
// opens its guide with the steps and the connect button. The states of a connected device (connecting, pairing, a
// connect error, the connected guide, the address check) need a device, which the visual run has none of;
// e2e/visual/passkey-catalog.json lists them as unreachable.
const DESKTOP = { width: 1280, height: 720 };

// The device logos are pictures of the app: each shot waits until they are loaded and decoded.
async function hardwareShot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await shot(page, name);
}

test.describe('Hardware wallets', () => {
  test('shows the device selection before the wallet is open', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await installLoginRoutes(page);
    await page.goto('/wallet/hardware?lang=en');
    await expect(page.getByText('Open your wallet first to add a hardware wallet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'BitBox02' })).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-closed.png');

    await page.setViewportSize(DESKTOP);
    await expect(page.getByRole('button', { name: 'BitBox02' })).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-closed-desktop.png');
  });

  test('opens the hardware wallets of an open wallet from the settings, with its device accounts', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) => fulfillJson(route, HARDWARE_WALLETS));
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expect(page.getByRole('region', { name: 'Your hardware wallet accounts' })).toBeVisible();
    await expect(page.getByText('Bitcoin account f23a9c01', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await hardwareShot(page, 'passkey-hardware-open.png');

    await page.setViewportSize(DESKTOP);
    await expect(page.getByText('Bitcoin account f23a9c01', { exact: true })).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-open-desktop.png');
    await page.setViewportSize(MOBILE);

    // Receive shows the address wallet-api derived; without a connected device it cannot be checked here.
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByTestId('hardware-receive-address')).toHaveText(
      'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
    );
    await hardwareShot(page, 'passkey-hardware-receive.png');
  });

  test('guides through connecting the chosen device, and Back returns to the selection', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) => fulfillJson(route, HARDWARE_WALLETS));
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expect(page.getByText('Bitcoin account f23a9c01', { exact: true })).toBeVisible();

    for (const [device, file] of [
      ['Ledger', 'passkey-hardware-guide-ledger.png'],
      ['Trezor', 'passkey-hardware-guide-trezor.png'],
      ['BitBox02', 'passkey-hardware-guide-bitbox.png'],
    ]) {
      await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: device }).click();
      const guide = page.getByRole('region', { name: `Connect your ${device}` });
      await expect(guide.getByRole('list', { name: 'Steps' }).getByRole('listitem').first()).toHaveText(
        `Connect your ${device} with your computer`,
      );
      await expect(guide.getByRole('button', { name: 'Connect with USB' })).toBeVisible();
      await hardwareShot(page, file);
      if (device === 'Ledger') {
        await page.setViewportSize(DESKTOP);
        await expect(guide.getByRole('button', { name: 'Connect with USB' })).toBeVisible();
        await hardwareShot(page, 'passkey-hardware-guide-ledger-desktop.png');
        await page.setViewportSize(MOBILE);
      }
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible();
    }
    // Back from the selection leaves the page for the wallet.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
  });

  test('says when the device accounts cannot be loaded', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) =>
      fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500),
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expect(
      page.getByText('Your hardware wallet accounts could not be loaded. Try again later.', { exact: true }),
    ).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-load-error.png');
  });

  test.describe('in a browser without device access', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' });

    test('explains why no device can connect', async ({ page }) => {
      await page.setViewportSize(MOBILE);
      await installLoginRoutes(page);
      await page.goto('/wallet/hardware?lang=en');
      await expect(
        page.getByRole('group', { name: 'Devices' }).getByText('Not available in this browser', { exact: true }),
      ).toHaveCount(3);
      await hardwareShot(page, 'passkey-hardware-unsupported.png');

      await page
        .getByRole('group', { name: 'Devices' })
        .getByRole('button', { name: /^Ledger/ })
        .click();
      await expect(
        page
          .getByRole('region', { name: 'Connect your Ledger' })
          .getByText('Firefox cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.'),
      ).toBeVisible();
      await hardwareShot(page, 'passkey-hardware-unsupported-guide.png');
    });
  });
});

// Further wallets (switch walletManagement, on in test.json): GET /v1/wallet/wallets and the balance of each wallet
// (POST account with its importId) are fixtures. These shots do not prove what wallet-api stores, encrypts or syncs.
test.describe('Passkey wallet list', () => {
  // The wallet list shots are about the settings and the wallets sheet, not the desk behind them: like the
  // password shots of passkey-login.spec.ts they keep the balance chart of a build with the portfolio off
  // (switched off with the handbook flag of passkey-desk.tsx, which exists only outside
  // production builds and can only switch off).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  function walletEntry(id: string, kind: string, patch: Record<string, unknown> = {}) {
    return {
      id,
      kind,
      createdAt: '2026-12-08T08:00:00.000Z',
      blockchains: ['BitcoinRegtest'],
      watchOnly: false,
      spendableScriptTypes: [],
      readOnlyReason: null,
      syncState: 'synced',
      descriptor: null,
      descriptors: [],
      addresses: [],
      secret: null,
      ...patch,
    };
  }

  const WALLETS = {
    items: [
      walletEntry('passkey', 'passkey', { spendableScriptTypes: ['wpkh'] }),
      walletEntry('3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10', 'xpub', {
        watchOnly: true,
        readOnlyReason: 'WatchOnly',
        descriptor:
          "wpkh([00000000/84'/1'/0']tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XBWsVF9ZVg8M6A1B2C3/0/*)",
        addresses: [
          {
            blockchain: 'BitcoinRegtest',
            address: SEND_DESTINATION,
            scriptType: 'wpkh',
            descriptor: null,
            chain: 0,
            index: 0,
            syncing: false,
          },
        ],
      }),
      walletEntry('5b8e2f40-7c1d-4b9e-8f0a-1e2d3c4b5a69', 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' }),
    ],
  };

  // A ciphertext no key of this session opens: the package lists its wallet as not readable with this passkey.
  const SEALED = { payload: { v: 1, nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAA' }, slots: [] };
  const KEY_ID = '7a1e9c02-4b3d-4f6a-8e15-2c9d0b7f6a31';
  const SEED_ID = '9c4d2e71-0a5b-4c8e-b3f2-6e1a7d9c0b42';
  const LIMITED_ID = 'b2f6a813-5e9c-4d07-a1b4-8c3e2f0d9a57';

  // Wallets in the states the list shows besides a balance: a private key and recovery words this passkey cannot open
  // (the recovery words with coins of a script type that cannot be sent from here), a wallet whose sync failed, and one
  // whose balance wallet-api refuses over the account budget.
  const STATE_WALLETS = {
    items: [
      walletEntry('passkey', 'passkey', { spendableScriptTypes: ['wpkh'] }),
      walletEntry(KEY_ID, 'private-key', { spendableScriptTypes: ['wpkh'], secret: SEALED }),
      walletEntry(SEED_ID, 'seed', {
        spendableScriptTypes: ['wpkh'],
        readOnlyReason: 'ScriptTypeNotSpendable',
        secret: SEALED,
      }),
      walletEntry('d4a7c3e9-1f2b-4a6d-9e8c-5b0f3a2d1c76', 'address', {
        watchOnly: true,
        readOnlyReason: 'WatchOnly',
        syncState: 'error',
      }),
      walletEntry(LIMITED_ID, 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' }),
    ],
  };

  const BALANCES: Record<string, { total: number; complete: boolean } | 'limited'> = {
    '3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10': { total: 50000000, complete: true },
    '5b8e2f40-7c1d-4b9e-8f0a-1e2d3c4b5a69': { total: 120000, complete: false },
    [KEY_ID]: { total: 2500000, complete: true },
    [SEED_ID]: { total: 74000000, complete: true },
    [LIMITED_ID]: 'limited',
  };

  async function openWallets(
    page: Page,
    list: (route: Route) => Promise<void> = (route) => fulfillJson(route, WALLETS),
    options: DeskRouteOptions = {},
  ) {
    // The wallets exist only for a session that names its account; its passkey holds the slot key of private keys.
    await openLoadedWallet(page, { slotKey: true, ...options });
    await page.route('**/v1/wallet/wallets', (route) =>
      route.request().method() === 'GET' ? list(route) : route.fallback(),
    );
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as { importId?: string };
      const balance = body.importId ? BALANCES[body.importId] : undefined;
      if (!balance) return route.fallback();
      if (balance === 'limited') {
        return fulfillJson(
          route,
          { statusCode: 429, code: 'AccountRateLimited', message: 'Too many requests for this account' },
          429,
        );
      }
      return fulfillJson(route, {
        blockchain: 'BitcoinRegtest',
        tipHeight: 120,
        balance: { confirmed: balance.total, unconfirmed: 0, total: balance.total },
        addresses: [],
        utxos: [],
        history: [],
        historyLimit: 1,
        historyComplete: true,
        complete: balance.complete,
      });
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    return page.getByRole('dialog', { name: 'Wallets' });
  }

  test('shows the settings with the wallets entry of a session that names its account', async ({ page }) => {
    await openLoadedWallet(page, { slotKey: true });
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('heading', { name: 'Wallets' })).toBeVisible();
    await expect(settings.getByRole('button', { name: /Manage wallets/ })).toBeEnabled();
    await shot(page, 'passkey-wallets-settings-entry.png');
  });

  test('shows the wallets with their watch-only marks and balances', async ({ page }) => {
    const dialog = await openWallets(page);
    await expect(dialog.getByText('Extended public key · 0.5 BTC')).toBeVisible();
    await expect(dialog.getByText('Addresses · 0.0012 BTC · Syncing')).toBeVisible();
    await shot(page, 'passkey-wallets-list.png');
  });

  test('shows the list while it loads', async ({ page }) => {
    const dialog = await openWallets(page, () => new Promise<void>(() => undefined));
    await expect(dialog.getByRole('status')).toHaveText('Loading…');
    await shot(page, 'passkey-wallets-list-loading.png');
  });

  test('shows wallets this passkey cannot read, a failed sync and a refused balance', async ({ page }) => {
    const dialog = await openWallets(page, (route) => fulfillJson(route, STATE_WALLETS));
    const rows = dialog.getByRole('list', { name: 'Wallets' }).getByRole('button');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(1)).toContainText('Not readable with this passkey');
    await expect(rows.nth(1)).toContainText('Private key · 0.025 BTC');
    await expect(rows.nth(2)).toContainText('Recovery words · 0.74 BTC');
    await expect(rows.nth(3)).toContainText('Addresses · Sync error');
    await expect(rows.nth(4)).toContainText('Too many attempts. Please wait a moment and try again.');
    await shot(page, 'passkey-wallets-list-states.png');

    // Recovery words whose coins are partly of a script type that cannot be sent from here.
    await rows.nth(2).click();
    const detail = page.getByRole('dialog', { name: 'Wallet' });
    await expect(
      detail.getByText('Some coins of this wallet are shown but cannot be sent from here yet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-wallets-detail-partly-spendable.png');

    // Removing a wallet with a key: its coins can no longer be reached without an own backup.
    await detail.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Remove wallet' })
        .getByText(
          'Its coins stay on the blockchain. Without your own backup of the key or the recovery words you can no longer reach them.',
          { exact: true },
        ),
    ).toBeVisible();
    await shot(page, 'passkey-wallets-remove-key.png');
  });

  test('shows a list that wallet-api refuses', async ({ page }) => {
    const dialog = await openWallets(page, (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await expect(dialog.getByRole('alert')).toHaveText('Further wallets are not available yet.');
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-wallets-list-error.png');
  });

  test('shows a watch-only wallet and the confirmation to remove it', async ({ page }) => {
    const dialog = await openWallets(page);
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await expect(page.getByRole('dialog', { name: 'Wallet' }).getByText('0.5 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-wallets-detail.png');
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(page.getByRole('dialog', { name: 'Remove wallet' })).toBeVisible();
    await shot(page, 'passkey-wallets-remove.png');
  });

  // Every change of the wallets (adding, removing) stays unanswered, so the running state stays on screen.
  async function holdChanges(page: Page) {
    await page.route(/\/v1\/wallet\/wallets/, (route) =>
      route.request().method() === 'GET' ? route.fallback() : new Promise<void>(() => undefined),
    );
  }

  test('shows the passkey wallet, which cannot be removed, and a removal while it runs', async ({ page }) => {
    const dialog = await openWallets(page);
    await expect(dialog.getByText('Extended public key · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: /Shown on the wallet home/ }).click();
    const own = page.getByRole('dialog', { name: 'Wallet' });
    await expect(own.getByText('Shown on the wallet home', { exact: true })).toBeVisible();
    await expect(own.getByRole('button', { name: 'Remove wallet' })).toHaveCount(0);
    await shot(page, 'passkey-wallets-detail-passkey.png');

    await holdChanges(page);
    await own.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    const remove = page.getByRole('dialog', { name: 'Remove wallet' });
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(remove.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    await expect(remove.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-wallets-removing.png');
  });

  // Add wallet is the recipient field of Send (camera, Paste, Enter) with Choose type; the package recognises what was
  // read on the device. The camera is a stub that reads nothing, so the stage stays live and the shot is stable.
  async function stubCamera(page: Page) {
    await page.addInitScript(() => {
      class BarcodeDetectorStub {
        static getSupportedFormats() {
          return Promise.resolve(['qr_code']);
        }

        detect() {
          return Promise.resolve([]);
        }
      }
      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) },
      });
    });
  }

  async function openAdd(page: Page) {
    const dialog = await openWallets(page);
    await expect(dialog.getByText('Extended public key · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add wallet' }).click();
    return page.getByRole('dialog', { name: 'Add wallet' });
  }

  // Enter, the text typed by hand, Continue: what the package recognises comes back as the confirmation.
  async function enterText(add: Locator, text: string) {
    await add.getByRole('button', { name: 'Enter' }).click();
    await add.getByLabel('Address, key, descriptor or recovery words').fill(text);
    await add.getByRole('button', { name: 'Continue' }).click();
  }

  test('shows a new wallet while it is added', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await holdChanges(page);
    await add.getByRole('button', { name: 'Choose type' }).click();
    await add.getByRole('button', { name: /Watch up to 50 Bitcoin addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await add.getByRole('button', { name: 'Add wallet' }).click();
    await expect(add.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await expect(add.getByLabel('Name')).toBeDisabled();
    await shot(page, 'passkey-wallets-adding.png');
  });

  // The removal of a wallet is reached from the list as before; the new Add wallet screen does not change it.
  test('shows a removal wallet-api refuses while a payment of the wallet is not final', async ({ page }) => {
    const dialog = await openWallets(page);
    await page.route('**/v1/wallet/wallets/*/delete', (route) =>
      fulfillJson(route, { statusCode: 409, code: 'WalletPaymentPending', message: 'WalletPaymentPending' }, 409),
    );
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    const remove = page.getByRole('dialog', { name: 'Remove wallet' });
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(remove.getByRole('alert')).toHaveText(
      'A payment of this wallet is not final yet. Please try again later.',
    );
    await expect(remove.getByRole('button', { name: 'Remove', exact: true })).toBeEnabled();
    await shot(page, 'passkey-wallets-remove-refused.png');
  });

  // With the switch walletDataCentral (on in test.json) the name of a watch-only wallet lives on wallet-api. The list
  // names the account key "Cold storage"; the sheet renames it with POST wallet/wallets/:id/name.
  const NAMED_WALLETS = {
    items: WALLETS.items.map((item) =>
      item.id === '3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10' ? { ...item, name: 'Cold storage' } : item,
    ),
  };

  async function openRename(page: Page, name: (route: Route) => Promise<void>) {
    const dialog = await openWallets(page, (route) => fulfillJson(route, NAMED_WALLETS));
    await page.route('**/v1/wallet/wallets/*/name', name);
    await dialog.getByRole('button', { name: /Cold storage/ }).click();
    await page.getByRole('button', { name: 'Rename wallet' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename wallet' });
    await expect(rename.getByLabel('Name')).toHaveValue('Cold storage');
    return rename;
  }

  test('shows a named watch-only wallet with Rename wallet, the rename and a rename while it runs', async ({
    page,
  }) => {
    const dialog = await openWallets(page, (route) => fulfillJson(route, NAMED_WALLETS));
    await expect(dialog.getByRole('button', { name: /Cold storage/ })).toContainText('Extended public key · 0.5 BTC');
    await dialog.getByRole('button', { name: /Cold storage/ }).click();
    const detail = page.getByRole('dialog', { name: 'Wallet' });
    await expect(detail.getByRole('button', { name: 'Rename wallet' })).toBeVisible();
    await shot(page, 'passkey-wallets-detail-rename.png');

    await page.route('**/v1/wallet/wallets/*/name', () => new Promise<void>(() => undefined));
    await detail.getByRole('button', { name: 'Rename wallet' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename wallet' });
    await expect(rename.getByLabel('Name')).toHaveValue('Cold storage');
    await shot(page, 'passkey-wallets-rename.png');

    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await expect(rename.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-wallets-renaming.png');
  });

  test('shows a rename wallet-api refuses while its wallet names are off', async ({ page }) => {
    const rename = await openRename(page, (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText('Wallet names are not available yet.');
    await shot(page, 'passkey-wallets-rename-disabled.png');
  });

  test('shows a name wallet-api refuses', async ({ page }) => {
    const rename = await openRename(page, (route) =>
      fulfillJson(route, { statusCode: 400, code: 'WalletNameInvalid', message: 'WalletNameInvalid' }, 400),
    );
    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText('Enter a name of 1 to 64 characters.');
    await shot(page, 'passkey-wallets-rename-invalid.png');
  });

  test('shows a key as the new name, refused on the device', async ({ page }) => {
    const rename = await openRename(page, (route) => route.abort());
    await rename.getByLabel('Name').fill('cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText(
      'The name looks like a key or recovery words. It was not saved. Choose another name.',
    );
    await shot(page, 'passkey-wallets-rename-secret.png');
  });

  test('shows a new wallet whose name wallet-api did not store', async ({ page }) => {
    const ADDED_ID = '6c2d9f14-8a3b-4e7c-b5d0-3f1a2e9c8b47';
    const added = walletEntry(ADDED_ID, 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' });
    let created = false;
    const dialog = await openWallets(page, (route) =>
      fulfillJson(route, created ? { items: [...WALLETS.items, added] } : WALLETS),
    );
    await page.route('**/v1/wallet/wallets/addresses', (route) => {
      created = true;
      return fulfillJson(route, added);
    });
    await page.route('**/v1/wallet/wallets/*/name', (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await expect(dialog.getByText('Extended public key · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add wallet' }).click();
    const add = page.getByRole('dialog', { name: 'Add wallet' });
    // Add wallet opens on the scanner; the kinds are behind Choose type, as in the cases above.
    await add.getByRole('button', { name: 'Choose type' }).click();
    await add.getByRole('button', { name: /Watch up to 50 Bitcoin addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await add.getByRole('button', { name: 'Add wallet' }).click();
    const list = page.getByRole('dialog', { name: 'Wallets' });
    await expect(list.getByRole('alert')).toHaveText('Wallet names are not available yet.');
    await expect(list.getByRole('list', { name: 'Wallets' }).getByRole('button')).toHaveCount(4);
    await shot(page, 'passkey-wallets-name-not-saved.png');
  });

  test('shows the Add wallet screen, the field typed by hand and a text that cannot be added', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await expect(add.getByText('Point the camera at the QR code of a wallet')).toBeVisible();
    await expect(add.getByRole('button', { name: 'Choose type' })).toBeVisible();
    await shot(page, 'passkey-wallets-add.png');

    await add.getByRole('button', { name: 'Enter' }).click();
    await add.getByLabel('Address, key, descriptor or recovery words').fill(SEND_DESTINATION);
    await expect(add.getByRole('button', { name: 'Continue' })).toBeEnabled();
    await shot(page, 'passkey-wallets-add-enter.png');

    await add.getByLabel('Address, key, descriptor or recovery words').fill('not a wallet');
    await add.getByRole('button', { name: 'Continue' }).click();
    await expect(add.getByRole('alert')).toHaveText(
      'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.',
    );
    await expect(add.getByText('Point the camera at the QR code of a wallet')).toBeVisible();
    await shot(page, 'passkey-wallets-add-unrecognised.png');
  });

  test('shows what was recognised before it is added: addresses, a private key and recovery words', async ({
    page,
  }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await enterText(add, SEND_DESTINATION);
    await expect(add.getByText('Recognised')).toBeVisible();
    await expect(add.getByText('Watch-only', { exact: true })).toBeVisible();
    await shot(page, 'passkey-wallets-confirm-addresses.png');

    await add.getByRole('button', { name: 'Back' }).click();
    // A regtest private key (WIF) of this spec; the confirmation never shows it.
    await enterText(add, 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await expect(add.getByText('Can send')).toBeVisible();
    await add.getByLabel('Name').fill('Paper key');
    await shot(page, 'passkey-wallets-confirm-key.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await enterText(
      add,
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    );
    await expect(add.getByLabel('Passphrase (optional)')).toBeVisible();
    await shot(page, 'passkey-wallets-confirm-seed.png');
  });

  test('shows the script types of an extended public key while wallet-api checks them and when it lists them', async ({
    page,
  }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    let answer: (route: Route) => Promise<void> = () => new Promise<void>(() => undefined);
    await page.route('**/v1/wallet/wallets/xpub/candidates', (route) => answer(route));
    await enterText(add, HARDWARE_TPUB);
    await expect(add.getByRole('status')).toHaveText('Checking which addresses of this key are in use…');
    await shot(page, 'passkey-wallets-checking.png');

    // Complete (wallet-api has read every script type): several are in use, so the user chooses.
    answer = (route) => fulfillJson(route, candidatesAnswer(true, 'unused'));
    await add.getByRole('button', { name: 'Back' }).click();
    await enterText(add, HARDWARE_TPUB);
    await expect(add.getByRole('list', { name: 'Address types' }).getByRole('button')).toHaveCount(4);
    for (const type of await add.getByRole('list', { name: 'Address types' }).getByRole('button').all()) {
      await expect(type).toBeEnabled();
    }
    await expect(add.getByRole('status')).toHaveCount(0);
    await shot(page, 'passkey-wallets-candidates.png');
  });

  // wallet-api's answer for HARDWARE_TPUB: two script types in use, one unused, and the last one `pkh` in `last`
  // (`syncing` only while `complete` is false, as wallet-api's contract says).
  function candidatesAnswer(complete: boolean, last: 'unused' | 'syncing') {
    return {
      complete,
      candidates: [
        {
          scriptType: 'wpkh',
          descriptor: `wpkh(${HARDWARE_TPUB}/0/*)`,
          state: 'used',
          txCount: 4,
          balance: { confirmed: 50000000, unconfirmed: 0, total: 50000000 },
        },
        {
          scriptType: 'tr',
          descriptor: `tr(${HARDWARE_TPUB}/0/*)`,
          state: 'used',
          txCount: 1,
          balance: { confirmed: 120000, unconfirmed: 0, total: 120000 },
        },
        {
          scriptType: 'sh-wpkh',
          descriptor: `sh(wpkh(${HARDWARE_TPUB}/0/*))`,
          state: 'unused',
          txCount: 0,
          balance: { confirmed: 0, unconfirmed: 0, total: 0 },
        },
        {
          scriptType: 'pkh',
          descriptor: `pkh(${HARDWARE_TPUB}/0/*)`,
          state: last,
          txCount: 0,
          balance: { confirmed: 0, unconfirmed: 0, total: 0 },
        },
      ],
    };
  }

  // While wallet-api still reads a script type (`complete: false`) the list says it updates by itself, asks again every
  // 5 seconds and keeps that script type out of reach; after the longest wait (12 more answers) it stops and says so.
  // The page clock runs the waits.
  test('shows the script types while wallet-api still checks one and after the sheet stopped asking', async ({
    page,
  }) => {
    await page.clock.install();
    await stubCamera(page);
    const add = await openAdd(page);
    let asked = 0;
    await page.route('**/v1/wallet/wallets/xpub/candidates', (route) => {
      asked += 1;
      return fulfillJson(route, candidatesAnswer(false, 'syncing'));
    });
    await enterText(add, HARDWARE_TPUB);
    const types = add.getByRole('list', { name: 'Address types' });
    await expect(types.getByRole('button')).toHaveCount(4);
    await expect(add.getByRole('status')).toHaveText(
      'Some address types are still being checked. This list updates by itself.',
    );
    await expect(types.getByRole('button', { name: /Legacy/ })).toBeDisabled();
    await expect(types.getByRole('button', { name: /Native SegWit/ })).toBeEnabled();
    await shot(page, 'passkey-wallets-candidates-checking.png');

    for (let poll = 1; poll <= 12; poll += 1) {
      await page.clock.fastForward(5_000);
      await expect.poll(() => asked).toBe(poll + 1);
    }
    await expect(add.getByRole('status')).toHaveText(
      'Checking this key takes longer than usual. Choose an address type that was checked, or go back and try again later.',
    );
    await expect(types.getByRole('button', { name: /Legacy/ })).toBeDisabled();
    await shot(page, 'passkey-wallets-candidates-stopped.png');
    await page.clock.fastForward(30_000);
    expect(asked).toBe(13);
  });

  test('shows the kinds of a new wallet and their forms', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await add.getByRole('button', { name: 'Choose type' }).click();
    await expect(add.getByRole('button', { name: /12, 15, 18, 21 or 24 recovery words/ })).toBeVisible();
    await shot(page, 'passkey-wallets-kinds.png');

    await add.getByRole('button', { name: /Watch up to 50 Bitcoin addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await expect(add.getByRole('button', { name: 'Add wallet' })).toBeEnabled();
    await shot(page, 'passkey-wallets-input-address.png');

    // The wallet package checks the key on the device; nothing is sent for a key it refuses.
    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /Watch a whole account/ }).click();
    await add.getByLabel('Extended public key').fill('tpub-not-a-key');
    await add.getByRole('button', { name: 'Add wallet' }).click();
    await expect(add.getByRole('alert')).toHaveText('This is not an account extended public key.');
    await shot(page, 'passkey-wallets-input-error.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /output descriptor/ }).click();
    await add.getByLabel('Descriptor').fill(`wpkh(${HARDWARE_TPUB}/0/*)`);
    await shot(page, 'passkey-wallets-input-descriptor.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /Add a private key \(WIF\)/ }).click();
    await add.getByLabel('Name').fill('Paper key');
    // Masked by style, not a password field a password manager would offer to save.
    await expect(add.getByLabel('Private key (WIF)')).toHaveAttribute('type', 'text');
    await shot(page, 'passkey-wallets-input-private-key.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /12, 15, 18, 21 or 24 recovery words/ }).click();
    await add.getByLabel('Name').fill('Old wallet');
    await expect(add.getByLabel('Passphrase (optional)')).toBeVisible();
    await shot(page, 'passkey-wallets-input-seed.png');
  });

  test('shows the Add wallet screen when the camera is not allowed', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) },
      });
    });
    const add = await openAdd(page);
    await expect(add.getByText('Camera access is off')).toBeVisible();
    await expect(add.getByRole('button', { name: 'Allow camera' })).toBeVisible();
    await shot(page, 'passkey-wallets-add-denied.png');
  });

  test('shows the Add wallet screen when this device has no camera', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('No camera', 'NotFoundError')) },
      });
    });
    const add = await openAdd(page);
    await expect(add.getByRole('status')).toHaveText('No camera was found. Paste or enter the wallet instead.');
    await shot(page, 'passkey-wallets-add-no-camera.png');
  });

  test('shows the Add wallet screen when the browser cannot scan and the clipboard is empty', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(Navigator.prototype, 'mediaDevices');
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.resolve('   ') },
      });
    });
    const add = await openAdd(page);
    await expect(add.getByRole('status')).toHaveText('QR scanning is not available in this browser.');
    await shot(page, 'passkey-wallets-add-unavailable.png');
    await add.getByRole('button', { name: 'Paste' }).click();
    await expect(add.getByRole('alert')).toContainText('Nothing to paste');
    await shot(page, 'passkey-wallets-add-paste-empty.png');
  });
});
