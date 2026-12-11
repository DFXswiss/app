import { expect, test, type Locator, type Page, type Route } from './visual/fixtures';
import {
  DESK_RECEIVED,
  DESK_SENT,
  DESK_UNCONFIRMED,
  SEND_AMOUNT,
  SEND_DESTINATION,
  fulfillJson,
  installLoginRoutes,
  openDesk,
  registerThroughGuidance,
  type DeskHistoryRow,
  type DeskRouteOptions,
} from './helpers/passkey-wallet';
import { installPortfolioRoutes } from './helpers/passkey-portfolio';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// Baselines of the passkey wallet states that passkey-login.spec.ts, passkey-wallet.spec.ts and wallet-entry.spec.ts do
// not show: the entry states of another host, a copied link, a seed mismatch and a framing page; the chart, address and
// history states of the home card; the home while an invitation link signs in and after that failed; the receive page
// with several families and the reused-address hint; sending without Bitcoin and without fee estimates; a payment that
// wallet-api prepares as a real PSBT the SDK verifies and signs (preparing, review, sent, already submitted); the sheet
// states while an action runs or after it failed; and the transaction page. Every state is listed in
// e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do
// not prove a signature, a wallet-api answer or a broadcast.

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

// The amount of the fixture payment, then Continue: the app asks wallet-api to prepare it.
async function preparePayment(page: Page): Promise<void> {
  const amount = await openSendAmount(page);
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
    { statusCode: 502, code: 'OutboundRequestFailed', message: 'The Bitcoin node did not answer.' },
    502,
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

  test('shows the seed mismatch of a passkey whose account holds another seed', async ({ page }) => {
    await openDesk(page, 'unlocked', false, { foreignAddress: true });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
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
  // The switch walletPortfolio is on in loc.json: the card shows the pre-computed portfolio chart at once, and
  // the asset list follows the actions.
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
    await openWallet(page, { config: { families: { bitcoin: false, evm: true, spark: true } } });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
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
    await expandWallet(page);
    await expect(page.getByTestId('passkey-address-reuse')).toBeVisible();
    await shot(page, 'passkey-home-address-reuse.png');
  });

  test('shows the copied-address toast', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await expandWallet(page);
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

// The balance chart of a build with the switch walletPortfolio off (Staging, Production). The visual gate builds
// with loc.json, where the switch is on, so these shots switch the portfolio off with the handbook flag of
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

// An invitation link (?invite=<wallet name>, kept in the stored parameters) makes the open wallet sign in to DFX at
// once. The home keeps its actions disabled while that sign-in runs and shows a toast when it fails. Like the
// password shots of passkey-login.spec.ts, these shots switch the portfolio off with the handbook flag, so they keep
// the balance-chart home of their baselines.
test.describe('Passkey invitation states', () => {
  test('shows the home while the invitation signs in and the toast when that sign-in fails', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
      if (!localStorage.getItem('dfx.srv.queryParams')) {
        localStorage.setItem('dfx.srv.queryParams', JSON.stringify({ invite: 'Partner' }));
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

  test('shows the reused-address hint on the receive page', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-reuse')).toBeVisible();
    await shot(page, 'passkey-receive-reuse.png');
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

  test('shows a payment that was already submitted', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'already' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('This payment was already submitted.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-already.png');
  });
});

// DFX Ultra (switch `ultra`, on in loc.json, which this gate builds with): Settings → DFX Ultra.
test.describe('DFX Ultra states', () => {
  async function openUltra(page: Page): Promise<Locator> {
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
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
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-settings-error.png');
  });

  test('shows the settings while an action runs', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/**/credentials', () => undefined);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeDisabled();
    await shot(page, 'passkey-settings-busy.png');
  });

  async function confirmWords(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Settings' }).click();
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
    text: 'Your DFX account is linked when you use one of the actions below.',
    name: 'passkey-fiat-not-linked.png',
  },
  { state: 'notSynced', text: 'Your balances are being loaded.', name: 'passkey-fiat-not-synced.png' },
];

test.describe('Passkey fiat balances', () => {
  test('shows the EUR and CHF balances with their actions', async ({ page }) => {
    await openLoadedWallet(page, { fiat: fiatBalances('ok') });
    const section = region(page, 'Cash balances');
    await expect(section.getByTestId('passkey-fiat-available-CHF')).toHaveText('CHF 80.50');
    await expect(section.getByRole('button', { name: 'Pay out CHF' })).toBeVisible();
    await shot(page, 'passkey-fiat-balances.png');
  });

  for (const note of FIAT_NOTES) {
    test(`explains the state ${note.state}`, async ({ page }) => {
      await openLoadedWallet(page, { fiat: fiatBalances(note.state) });
      const section = region(page, 'Cash balances');
      await expect(section.getByTestId('passkey-fiat-state')).toHaveText(note.text);
      await expect(section.getByRole('button', { name: 'Pay out CHF' })).toBeVisible();
      await shot(page, note.name);
    });
  }

  test('shows the section while wallet-api has not answered', async ({ page }) => {
    await openLoadedWallet(page, { fiat: 'hold' });
    await expect(region(page, 'Cash balances').getByText('Loading balances…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-fiat-loading.png');
  });

  test('shows balances that wallet-api could not answer', async ({ page }) => {
    await openLoadedWallet(page, { fiat: 'fail' });
    await expect(region(page, 'Cash balances').getByRole('alert')).toHaveText('Balances are not available right now.');
    await shot(page, 'passkey-fiat-failed.png');
  });

  // The DFX sign-in of an action: the DFX API (every /v1 route outside /v1/wallet/, and /v2) never answers, so the
  // clicked action stays in its pending state.
  test('shows the action whose DFX sign-in runs', async ({ page }) => {
    await openLoadedWallet(page, { fiat: fiatBalances('ok') });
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
    await openLoadedWallet(page, { fiat: fiatBalances('ok') });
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
});
