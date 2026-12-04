import { expect, test, type Page, type Route } from '@playwright/test';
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
import { answerExternalImages } from './helpers/external-images';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// Handbook baselines of the passkey wallet states that passkey-login.spec.ts and wallet-entry.spec.ts do
// not show: the send flow after the input, the transaction page, the hand-off pages, the chart, history
// and sheet states, the frame note and the entry states of another host and a copied link. Every state
// is listed in e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see
// helpers/passkey-wallet.ts); these shots do not prove a signature, a wallet-api answer or a broadcast.

const MOBILE = { width: 390, height: 844 };
const SEND_PAGE = 'Send Bitcoin to an address';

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

async function openLoadedWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await openWallet(page, options);
  await expect(page.getByTestId('passkey-chart')).toBeVisible();
}

function region(page: Page, title: string) {
  return page.getByRole('region', { name: title });
}

async function openSendForm(page: Page, choice: RegExp = /Send Bitcoin to an address/): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await region(page, 'Send').getByRole('button', { name: choice }).click();
}

async function fillPayment(page: Page, title = SEND_PAGE): Promise<void> {
  const send = region(page, title);
  await send.getByLabel('Destination').fill(SEND_DESTINATION);
  await send.getByLabel('Amount (sats)').fill(String(SEND_AMOUNT));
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
  fulfillJson(route, { statusCode: 502, code: 'OutboundRequestFailed', message: 'The Bitcoin node did not answer.' }, 502);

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
    await answerExternalImages(page);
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
  test('shows the card while the account loads', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await registerThroughGuidance(page);
    await expect(page.getByTestId('passkey-chart-skeleton')).toBeVisible();
    await shot(page, 'passkey-home-loading.png');
  });

  test('shows the Bitcoin price chart of an empty wallet', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await expect(page.getByTestId('passkey-chart')).toHaveAttribute('data-kind', 'price');
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-empty-price.png');
  });

  test('shows the card without a chart when Bitcoin is off', async ({ page }) => {
    await openWallet(page, { config: { families: { bitcoin: false, evm: true, spark: true } } });
    await expect(page.getByTestId('passkey-chart-skeleton')).toHaveCount(0);
    await expect(page.getByTestId('passkey-chart')).toHaveCount(0);
    await shot(page, 'passkey-home-no-bitcoin.png');
  });

  test('shows another chart period', async ({ page }) => {
    await openLoadedWallet(page);
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await shot(page, 'passkey-home-period.png');
  });

  test('shows the reused-address hint when every address is used', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.getByTestId('passkey-address-reuse')).toBeVisible();
    await shot(page, 'passkey-home-address-reuse.png');
  });

  test('shows the copied-address toast', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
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

test.describe('Passkey wallet page states', () => {
  test('shows the receive page with several families before and after a choice', async ({ page }) => {
    await openWallet(page, { config: { families: { bitcoin: true, evm: true, spark: false } } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await region(page, 'Receive').getByRole('button', { name: /Receive Bitcoin to my address/ }).click();
    const receive = region(page, 'Receive Bitcoin to my address');
    await expect(receive.getByRole('button', { name: 'EVM', exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
    await shot(page, 'passkey-receive-choose.png');
    await receive.getByRole('button', { name: 'EVM', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-address')).toHaveText(/^0x[0-9a-fA-F]{40}$/);
    await shot(page, 'passkey-receive-evm.png');
  });

  test('shows the reused-address hint on the receive page', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await region(page, 'Receive').getByRole('button', { name: /Receive Bitcoin to my address/ }).click();
    await expect(page.getByTestId('passkey-receive-reuse')).toBeVisible();
    await shot(page, 'passkey-receive-reuse.png');
  });

  test('shows the buy hand-off while it connects and after it failed', async ({ page }) => {
    await openLoadedWallet(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/v1/auth/**', async (route) => {
      await held;
      await fulfillJson(route, { statusCode: 503, message: 'The DFX API is not available.' }, 503);
    });
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await region(page, 'Receive').getByRole('button', { name: /Buy with a bank transfer/ }).click();
    await expect(page.getByText('Connecting to your DFX account…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-handoff-buy-pending.png');
    release();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-handoff-buy-failed.png');
  });

  test('shows the sell hand-off after it failed', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/auth/**', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'The DFX API is not available.' }, 503),
    );
    await openSendForm(page, /Sell to my bank account/);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-handoff-sell-failed.png');
  });

  test('shows the pay page', async ({ page }) => {
    await openLoadedWallet(page);
    await openSendForm(page, /^Pay/);
    await expect(region(page, 'Pay').getByLabel('Destination')).toBeVisible();
    await expect(region(page, 'Pay').getByRole('button', { name: /Normal/ })).toContainText('2 sat/vB');
    await shot(page, 'passkey-send-pay.png');
  });

  test('shows that sending is not available without Bitcoin', async ({ page }) => {
    await openWallet(page, { config: { families: { bitcoin: false, evm: true, spark: false } } });
    await openSendForm(page);
    await expect(page.getByText('Sending is not available for this wallet yet.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-unavailable.png');
  });

  test('shows the send form without fee estimates', async ({ page }) => {
    await openLoadedWallet(page, { feesFail: true });
    await openSendForm(page);
    await expect(page.getByText('Fee estimates are not available.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-fees-failed.png');
  });

  test('shows the filled send form and the send-everything choice', async ({ page }) => {
    await openLoadedWallet(page);
    await openSendForm(page);
    await fillPayment(page);
    await expect(page.getByRole('button', { name: 'Review payment' })).toBeEnabled();
    await shot(page, 'passkey-send-filled.png');
    await page.getByLabel('Send everything').check();
    await expect(page.getByLabel('Amount (sats)')).toBeDisabled();
    await shot(page, 'passkey-send-max.png');
  });
});

test.describe('Passkey send flow', () => {
  test('shows the payment while wallet-api prepares it', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/prepare', () => undefined);
    await openSendForm(page);
    await fillPayment(page);
    await page.getByRole('button', { name: 'Review payment' }).click();
    await expect(page.getByRole('button', { name: 'Preparing the payment…' })).toBeVisible();
    await shot(page, 'passkey-send-preparing.png');
  });

  test('shows the review, the submitting payment and the success', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await openSendForm(page);
    await fillPayment(page);
    await page.getByRole('button', { name: 'Review payment' }).click();
    await expect(page.getByTestId('passkey-send-review')).toBeVisible();
    await shot(page, 'passkey-send-review.png');
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByTestId('passkey-send-done')).toBeVisible();
    await expect(page.getByText('Payment submitted.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-done.png');
  });

  test('shows the payment while it is sent', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'hold' });
    await openSendForm(page);
    await fillPayment(page);
    await page.getByRole('button', { name: 'Review payment' }).click();
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await shot(page, 'passkey-send-submitting.png');
  });

  test('shows a payment that was already submitted', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'already' });
    await openSendForm(page);
    await fillPayment(page);
    await page.getByRole('button', { name: 'Review payment' }).click();
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('This payment was already submitted.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-already.png');
  });

  test('shows the refused payment on the form', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'refused' });
    await openSendForm(page);
    await fillPayment(page);
    await page.getByRole('button', { name: 'Review payment' }).click();
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(region(page, SEND_PAGE).getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-send-refused.png');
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
    await page.getByRole('button', { name: /Unconfirmed/ }).first().click();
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
    await expect(page.getByText('This transaction is not in the history of this wallet.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-missing.png');
  });

  test('shows a transaction that is not in the loaded history', async ({ page }) => {
    await openLoadedWallet(page, { account: { historyComplete: false } });
    await navigateInApp(page, `/wallet/tx/${'0'.repeat(64)}?feature=Passkey`);
    await expect(page.getByText(/not in the loaded history/)).toBeVisible();
    await shot(page, 'passkey-tx-missing-capped.png');
  });
});
