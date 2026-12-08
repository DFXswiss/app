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
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// Baselines of the passkey wallet states that passkey-login.spec.ts, passkey-wallet.spec.ts and wallet-entry.spec.ts
// do not show: the entry states of another host, a copied link, a seed mismatch and a framing page; the chart,
// address and history states of the home card; the receive page with several families and the reused-address
// hint; sending without Bitcoin and without fee estimates; a payment that wallet-api prepares as a real PSBT the
// SDK verifies and signs (preparing, review, sent, already submitted); the sheet states while an action runs or
// after it failed; and the transaction page. Every state is listed in e2e/visual/passkey-catalog.json. The
// wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do not prove a signature, a
// wallet-api answer or a broadcast.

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
  test('shows the card while the account loads', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await registerThroughGuidance(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart-skeleton')).toBeVisible();
    await shot(page, 'passkey-home-loading.png');
  });

  test('shows the Bitcoin price chart of an empty wallet', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart')).toHaveAttribute('data-kind', 'price');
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
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await shot(page, 'passkey-home-period.png');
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

// The merged business history (switch walletBusinessHistory, on in loc.json). @dfx.swiss/react has no history calls
// yet, so window.__dfxHandbookBusinessHistory answers in place of wallet-api (GET wallet/history, history/:id, its
// receipt and the CoinTracking export). Each call reads window.__businessMode: 'hold' keeps it open, 'fail' refuses
// it, any other mode refuses it with that wallet-api code (TransactionDropped, PricesNotSynced, ReceiptRateLimited); an unknown
// entry answers HistoryEntryNotFound. window.__businessHistory picks the answered history: 'linked' (the default, the
// DFX account is linked), 'chain-only' (not linked: only the wallet's own chain transactions) or 'empty'. These shots
// prove no wallet-api answer.
type BusinessWindow = {
  __businessMode?: Record<string, string>;
  __businessHistory?: 'linked' | 'chain-only' | 'empty';
};

async function installBusinessHistory(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as unknown as BusinessWindow & { __dfxHandbookBusinessHistory?: unknown };
    scope.__businessMode = {};
    const answer = <T,>(call: string, value: () => T): Promise<T> => {
      const mode = scope.__businessMode?.[call];
      if (mode === 'hold') return new Promise<T>(() => undefined);
      if (mode === 'fail') return Promise.reject(new Error('wallet-api did not answer'));
      const status: Record<string, number> = { TransactionDropped: 409, PricesNotSynced: 503, ReceiptRateLimited: 429 };
      if (mode) return Promise.reject({ statusCode: status[mode] ?? 400, code: mode, message: mode });
      return new Promise<T>((resolve) => resolve(value()));
    };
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
        rates: [{ from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '22.05' }],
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
        rates: [{ from: 'CHF', to: 'bitcoin:BTC', rate: '0.0000125' }],
        paymentMethod: 'bank',
        times: { created: entries[1].time, updated: entries[1].time },
        chainTransactions: [],
      },
    };
    const shownHistory = () => scope.__businessHistory ?? 'linked';
    scope.__dfxHandbookBusinessHistory = {
      getDfxLink: () => answer('getDfxLink', () => ({ state: shownHistory() === 'chain-only' ? 'none' : 'active' })),
      getHistory: () =>
        answer('getHistory', () => ({
          entries:
            shownHistory() === 'empty'
              ? []
              : shownHistory() === 'chain-only'
                ? entries.filter((entry) => entry.id.startsWith('c-'))
                : entries,
          nextCursor: null,
        })),
      getHistoryEntry: (id: string) =>
        answer('getHistoryEntry', () => {
          if (!details[id]) throw { statusCode: 404, code: 'HistoryEntryNotFound', message: 'HistoryEntryNotFound' };
          return details[id];
        }),
      getHistoryReceipt: () =>
        answer('getHistoryReceipt', () => ({ data: new Blob(['%PDF-1.7']), headers: {} })),
      getCoinTrackingExport: () => answer('getCoinTrackingExport', () => ({ data: new Blob(['csv']), headers: {} })),
    };
  });
}

async function setBusinessMode(page: Page, call: string, mode: string | undefined): Promise<void> {
  await page.evaluate(
    ([name, next]) => {
      const scope = window as unknown as BusinessWindow;
      scope.__businessMode = { ...scope.__businessMode, [name as string]: next as string };
      if (next === undefined) delete scope.__businessMode[name as string];
    },
    [call, mode],
  );
}

async function openBusinessWallet(page: Page): Promise<void> {
  await installBusinessHistory(page);
  await openWallet(page);
  await expect(page.getByText('Swapped', { exact: true })).toBeVisible();
}

async function openBusinessEntry(page: Page, name: RegExp, heading: string): Promise<void> {
  await openBusinessWallet(page);
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

test.describe('Passkey business history', () => {
  test('shows the merged history with a swap as one entry, a pending buy and an unassigned deposit', async ({
    page,
  }) => {
    await openBusinessWallet(page);
    await expect(page.getByText('Unassigned bank deposit', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'CoinTracking connection of your DFX account' })).toBeVisible();
    await shot(page, 'passkey-business-history.png');
  });

  test('shows the chain transactions only while the DFX account is not linked', async ({ page }) => {
    await installBusinessHistory(page);
    await page.addInitScript(() => {
      (window as unknown as BusinessWindow).__businessHistory = 'chain-only';
    });
    await openWallet(page);
    await expect(
      page.getByText('Your DFX account is not linked to this wallet. Only the transactions of this wallet are shown.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText('Received', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-chain-only.png');
  });

  test('shows an empty merged history', async ({ page }) => {
    await installBusinessHistory(page);
    await page.addInitScript(() => {
      (window as unknown as BusinessWindow).__businessHistory = 'empty';
    });
    await openWallet(page);
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeVisible();
    await shot(page, 'passkey-business-history-empty.png');
  });

  test('shows the loading and the failed history', async ({ page }) => {
    await installBusinessHistory(page);
    await page.addInitScript(() => {
      (window as unknown as BusinessWindow).__businessMode = { getHistory: 'hold' };
    });
    await openWallet(page);
    await expect(page.getByText('Loading transactions…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-loading.png');
    await page.evaluate(() => {
      (window as unknown as BusinessWindow).__businessMode = { getHistory: 'fail' };
    });
    // Leave the home page and come back: the list loads anew and fails.
    await navigateInApp(page, '/wallet/receive?feature=Passkey');
    await navigateInApp(page, '/wallet?feature=Passkey');
    await expect(page.getByText('Could not load transactions.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-error.png');
  });

  test('shows the CoinTracking export while it runs', async ({ page }) => {
    await openBusinessWallet(page);
    await setBusinessMode(page, 'getCoinTrackingExport', 'hold');
    await page.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    await expect(page.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeDisabled();
    await shot(page, 'passkey-business-export-busy.png');
  });

  test('shows a failed CoinTracking export', async ({ page }) => {
    await openBusinessWallet(page);
    await setBusinessMode(page, 'getCoinTrackingExport', 'fail');
    await page.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    await expect(page.getByText('The export could not be downloaded. Try again.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-export-error.png');
  });

  test('shows a merged swap with fees, rate, times and both chain transactions', async ({ page }) => {
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toBeVisible();
    await shot(page, 'passkey-business-detail-swap.png');
  });

  test('shows a pending buy with its bank payment', async ({ page }) => {
    await openBusinessEntry(page, /Bought/, 'Bought');
    await expect(page.getByText('Bank transfer', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-buy.png');
  });

  test('shows the receipt download while it runs', async ({ page }) => {
    await openBusinessEntry(page, /Bought/, 'Bought');
    await setBusinessMode(page, 'getHistoryReceipt', 'hold');
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(page.getByRole('button', { name: 'Preparing the receipt…' })).toBeDisabled();
    await shot(page, 'passkey-business-receipt-busy.png');
  });

  test('shows the refused receipts', async ({ page }) => {
    await openBusinessEntry(page, /Bought/, 'Bought');
    await setBusinessMode(page, 'getHistoryReceipt', 'TransactionDropped');
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('This transaction was dropped by the network. There is no receipt for it.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-error.png');
    await setBusinessMode(page, 'getHistoryReceipt', 'PricesNotSynced');
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('No exchange rate is stored for this receipt yet. Try again later.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-rate.png');
    await setBusinessMode(page, 'getHistoryReceipt', 'ReceiptRateLimited');
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('Too many receipts were requested. Try again in a minute.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-limited.png');
    await setBusinessMode(page, 'getHistoryReceipt', 'fail');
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
    await expect(page.getByText('Clipboard is not available.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-no-clipboard.png');
  });

  test('shows a copied chain transaction id', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await page.getByRole('button', { name: 'Copy transaction ID' }).first().click();
    await expect(page.getByText('Transaction ID copied', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-copied.png');
  });

  test('shows the loading, the failed and the unknown entry', async ({ page }) => {
    await openBusinessWallet(page);
    await setBusinessMode(page, 'getHistoryEntry', 'hold');
    await navigateInApp(page, '/wallet/tx/h-swap?feature=Passkey');
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-loading.png');
    await setBusinessMode(page, 'getHistoryEntry', 'fail');
    await navigateInApp(page, '/wallet/tx/h-buy?feature=Passkey');
    await expect(page.getByText('Could not load the transaction.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-error.png');
    await setBusinessMode(page, 'getHistoryEntry', undefined);
    await navigateInApp(page, '/wallet/tx/h-unknown?feature=Passkey');
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-detail-missing.png');
  });
});
