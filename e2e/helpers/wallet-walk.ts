import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { BTC, CHF, EUR } from './handbook-api-fixtures';
import { chooseDeskAction, openCameraFixture } from './passkey-spec';
import {
  DESK_CONFIG,
  DESK_RECEIVED,
  DESK_SENT,
  DESK_UNCONFIRMED,
  deskOutgoing,
  deskSpeedUpPaymentTxid,
  fulfillJson,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
  SEND_AMOUNT,
  SEND_DESTINATION,
  type DeskRouteOptions,
} from './passkey-wallet';
import { openWalletBuy } from './wallet-buy-fixtures';
import { openWalletSell, SELL_PAYABLE } from './wallet-sell-fixtures';

/**
 * A walk over the pages and sheets of the wallet, for checks that hold on every one of them (e2e/wallet-glass-look.spec.ts).
 * Each walk opens its pages with the fixtures of the wallet's own specs and calls `look` once a page is at rest. The
 * wallet-api and the DFX API answer fixtures: a walk proves how the pages look, not what the APIs answer.
 */
export type Look = (name: string) => Promise<void>;

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

const TICKET = {
  uid: 'open-1',
  type: 'GenericIssue',
  name: 'GenericIssue',
  reason: 'Other',
  state: 'Pending',
  created: '2026-12-16T15:42:00.000Z',
  messages: [
    { id: 1, author: 'Customer', message: 'When does my purchase arrive?', created: '2026-12-16T15:42:00.000Z' },
    { id: 2, author: 'Anna', message: 'Your transfer arrived today.', created: '2026-12-17T08:15:00.000Z' },
  ],
};
const CLOSED_TICKET = { ...TICKET, uid: 'closed-1', type: 'BugReport', name: 'BugReport', state: 'Completed' };
const INVITATION = {
  id: 8,
  type: 'Invitation',
  status: 'Created',
  method: 'RecommendationCode',
  name: 'Erika Example',
  code: '000-000',
  expirationDate: '2027-01-31T00:00:00.000Z',
};
const REFERRAL = {
  code: '000-000',
  commission: 0.0025,
  volume: 65000,
  credit: 162.5,
  paidCredit: 120,
  userCount: 7,
  activeUserCount: 4,
};
const WATCHED_WALLET = {
  id: '3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10',
  kind: 'address',
  createdAt: '2026-12-08T08:00:00.000Z',
  blockchains: ['BitcoinRegtest'],
  watchOnly: true,
  spendableScriptTypes: [],
  readOnlyReason: 'WatchOnly',
  syncState: 'synced',
  descriptor: null,
  descriptors: [],
  addresses: [],
  secret: null,
};

function token(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { account: 7, user: 17, address, role: 'User', blockchains: ['BitcoinRegtest'], exp: 4102444800 };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.visual`;
}

// The DFX sign-in of the wallet, the support and the recommendations; every other DFX API call is answered 404.
async function installDfx(page: Page): Promise<void> {
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const call = `${request.method()} ${url.pathname}`;
    if (url.pathname.endsWith('/wallet/dfx-link')) {
      return fulfillJson(route, { state: 'active', linkedAt: null, lastSyncAt: null, lastError: null });
    }
    if (url.pathname.startsWith('/v1/wallet/')) return route.fallback();
    if (call === 'GET /v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (call === 'POST /v1/auth') return fulfillJson(route, { accessToken: token(address) }, 201);
    if (call === 'GET /v2/user') {
      const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
      return fulfillJson(route, {
        id: 17,
        accountId: 7,
        activeAddress: active,
        addresses: [active],
        mail: 'name@example.com',
        capabilities: { canEditMail: true, createSupportTicket: { available: true } },
        currency: CHF,
        language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
        kyc: { level: 50, status: 'Completed', hash: '' },
        tradingLimit: { limit: 1000, period: 'Year' },
        disabledAddresses: [],
      });
    }
    if (call === 'GET /v2/user/ref') return fulfillJson(route, REFERRAL);
    if (call === 'GET /v1/recommendation') return fulfillJson(route, [INVITATION]);
    if (call === 'GET /v1/support/issue') return fulfillJson(route, [CLOSED_TICKET, TICKET]);
    if (call.startsWith('GET /v1/support/issue/')) return fulfillJson(route, TICKET);
    if (call === 'GET /v1/asset') return fulfillJson(route, [{ ...BTC, blockchain: 'BitcoinRegtest' }]);
    if (call === 'GET /v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (call === 'GET /v1/bankAccount' || call === 'GET /v1/country') return fulfillJson(route, []);
    if (call === 'GET /v1/language' || call.startsWith('GET /v1/setting/') || call.startsWith('GET /v1/auth/invite')) {
      return route.fallback();
    }
    if (call === 'POST /v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
}

async function openWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await openDesk(page, 'unlocked', true, options);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
}

// An in-app navigation, as a click on a link inside the app makes it: the wallet stays unlocked.
async function goTo(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

function region(page: Page, name: string | RegExp): Locator {
  return page.getByRole('region', { name });
}

const TXID = deskSpeedUpPaymentTxid();
const PAYMENT = {
  ...deskOutgoing(TXID, 'broadcast'),
  broadcastAt: '2026-11-28T10:00:01.000Z',
  replacesTxid: null,
  cancellable: true,
  cancellation: null,
  speedUp: { possible: true },
  replacementKind: null,
  currentTxid: TXID,
  parentTxid: null,
};

export const WALLET_WALKS: Record<string, (page: Page, look: Look) => Promise<void>> = {
  'the sign-in': async (page, look) => {
    await openDesk(page, 'unlocked', true);
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await look('sign-in');
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    await look('new wallet');
  },

  'the home page and its sheets': async (page, look) => {
    await openWallet(page, { account: { history: [DESK_RECEIVED, DESK_SENT, DESK_UNCONFIRMED] } });
    await look('home');
    const asset = page
      .getByTestId('passkey-asset-row')
      .getByRole('button', { name: /^Bitcoin/ })
      .first();
    await asset.click();
    await expect(asset).toHaveAttribute('aria-expanded', 'true');
    await look('asset detail');
    for (const [trigger, title] of [
      ['Receive or buy', 'Receive'],
      ['Send or sell', 'Send'],
    ]) {
      await page.getByRole('button', { name: trigger }).click();
      const selection = region(page, title);
      await expect(selection.locator('.passkey-action-choice')).toBeVisible();
      await look(`${title} selection`);
      await selection.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByRole('button', { name: trigger })).toBeFocused();
    }
  },

  'the settings, the recovery words and Block passkey': async (page, look) => {
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await look('settings');
    await openSettingsGroup(page, 'Security');
    await openSettingsGroup(page, 'Export');
    await openSettingsGroup(page, 'Help');
    await look('settings, groups open');
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    await expect(page.getByRole('dialog', { name: 'Export recovery phrase' })).toBeVisible();
    await look('recovery words');
    await page.getByRole('dialog', { name: 'Export recovery phrase' }).getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByLabel('I understand that this cannot be undone.')).toBeVisible();
    await look('Block passkey');
  },

  'the transaction pages': async (page, look) => {
    await openWallet(page, {
      config: DESK_CONFIG,
      speedUp: 'ok',
      account: { outgoing: [PAYMENT], history: [DESK_RECEIVED, DESK_SENT, DESK_UNCONFIRMED] },
    });
    for (const [name, txid] of [
      ['received', DESK_RECEIVED.txid],
      ['sent', DESK_SENT.txid],
      ['unconfirmed', DESK_UNCONFIRMED.txid],
      ['payment', TXID],
    ]) {
      await goTo(page, `/wallet/tx/${txid}?feature=Passkey`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy transaction ID' }).first()).toBeVisible();
      await look(`transaction, ${name}`);
    }
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByTestId('passkey-speed-up').getByText('New fee rate', { exact: true })).toBeVisible();
    await look('speed up');
  },

  Receive: async (page, look) => {
    await openWallet(page);
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByTestId('passkey-receive-qr')).toBeVisible();
    await look('receive');
  },

  'Send, every step': async (page, look) => {
    await openCameraFixture(page);
    await openWallet(page, { prepare: true, submit: 'ok' });
    await chooseDeskAction(page, 'Send');
    await look('scan');
    await region(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
    const enter = page.getByRole('dialog', { name: 'Enter address' });
    await enter.getByRole('textbox', { name: 'Bitcoin address' }).fill(SEND_DESTINATION);
    await look('enter address');
    await enter.getByRole('button', { name: 'Continue', exact: true }).click();
    const amount = page.getByTestId('passkey-send-amount');
    await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await amount.getByLabel('Amount (sats)').fill(String(SEND_AMOUNT));
    await look('amount');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await look('review');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent');
    await look('sent');
  },

  // The prompt of an e-mail account, through the app's own request for it (outside production on window).
  'the payment confirmation': async (page, look) => {
    await openWallet(page);
    await page.evaluate(() => {
      const ask = (window as unknown as { __dfxHandbookConfirmationPassword?: (options: object) => Promise<unknown> })
        .__dfxHandbookConfirmationPassword;
      void ask?.({ askAddress: true }).catch(() => undefined);
    });
    await expect(page.getByRole('dialog', { name: 'Confirm the payment' })).toBeVisible();
    await look('confirm the payment');
  },

  'Buy, every step': async (page, look) => {
    await openWalletBuy(page, 'ok');
    const primary = page.locator('.wtk-actions .wtk-primary');
    await expect(primary).toBeEnabled({ timeout: 30_000 });
    await look('buy amount');
    await page.locator('.wtk-rate').click();
    await look('buy fees');
    await primary.click();
    await expect(page.getByRole('button', { name: 'QR code' })).toBeVisible();
    await look('buy details');
    await page.getByRole('button', { name: 'QR code' }).click();
    await expect(page.locator('.wtk-qr-square > *').first()).toBeVisible();
    await look('buy QR code');
    await primary.click();
    await expect(page.getByTestId('wallet-buy-done')).toBeVisible();
    await look('buy done');
  },

  'Buy below the minimum': async (page, look) => {
    await openWalletBuy(page, 'min');
    await page.getByRole('textbox', { name: 'You spend' }).fill('5');
    await expect(page.getByTestId('wallet-buy-limit')).toBeVisible({ timeout: 30_000 });
    await look('buy minimum');
  },

  'Sell, every step': async (page, look) => {
    await openWalletSell(page, 'ok');
    const primary = page.locator('.wtk-actions .wtk-primary');
    await page.locator('.wtk-amount').first().fill(SELL_PAYABLE);
    await expect(primary).toBeEnabled({ timeout: 30_000 });
    await look('sell amount');
    await page.locator('.wsf-account').click();
    await expect(page.locator('.wtk-menu')).toBeVisible();
    await look('sell payout accounts');
    await page.keyboard.press('Escape');
    await primary.click();
    await expect(page.getByTestId('wallet-sell-review')).toBeVisible();
    await look('sell review');
    await primary.click();
    await expect(page.getByTestId('wallet-sell-done')).toBeVisible({ timeout: 30_000 });
    await look('sell done');
  },

  'Sell below the minimum': async (page, look) => {
    await openWalletSell(page, 'min');
    await expect(page.getByTestId('wallet-sell-limit')).toHaveText(/^Minimum amount/, { timeout: 30_000 });
    await look('sell minimum');
  },

  'the wallets': async (page, look) => {
    await openCameraFixture(page);
    await openWallet(page, { slotKey: true });
    await page.route('**/v1/wallet/wallets', (route) =>
      route.request().method() === 'GET'
        ? fulfillJson(route, {
            items: [
              { ...WATCHED_WALLET, id: 'passkey', kind: 'passkey', watchOnly: false, readOnlyReason: null },
              WATCHED_WALLET,
            ],
          })
        : route.fallback(),
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    const list = page.getByRole('dialog', { name: 'Wallets' });
    await expect(list.getByRole('list', { name: 'Wallets' }).getByRole('button')).toHaveCount(2);
    await look('wallets');
    await list.getByRole('button', { name: /Addresses/ }).click();
    await expect(page.getByRole('button', { name: 'Remove wallet' })).toBeVisible();
    await look('wallet');
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(page.getByRole('dialog', { name: 'Remove wallet' })).toBeVisible();
    await look('remove wallet');
  },

  'Add wallet': async (page, look) => {
    await openCameraFixture(page);
    await openWallet(page, { slotKey: true });
    await page.route('**/v1/wallet/wallets', (route) =>
      route.request().method() === 'GET' ? fulfillJson(route, { items: [] }) : route.fallback(),
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    await page.getByRole('dialog', { name: 'Wallets' }).getByRole('button', { name: 'Add wallet' }).click();
    const add = page.getByRole('dialog', { name: 'Add wallet' });
    await add.getByRole('button', { name: 'Choose type' }).click();
    await add.getByRole('button', { name: /Watch up to 50 Bitcoin addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await look('add wallet');
  },

  'the support': async (page, look) => {
    await openWallet(page);
    await installDfx(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    const support = region(page, 'Support');
    await expect(support.getByRole('button', { name: /Generic issue/ })).toBeVisible();
    await look('support tickets');
    await support.getByRole('button', { name: /Generic issue/ }).click();
    await expect(page.getByText('Your transfer arrived today.')).toBeVisible();
    await look('support chat');
    await page.getByRole('button', { name: 'Back' }).click();
    await support.getByRole('button', { name: /Create ticket/ }).click();
    await expect(region(page, 'Create ticket').getByRole('textbox').first()).toBeVisible();
    await look('new ticket');
  },

  'the recommendations': async (page, look) => {
    await openWallet(page);
    await installDfx(page);
    await goTo(page, '/wallet/referral');
    const referral = region(page, 'Recommendations');
    await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
    await look('recommendations');
  },

  'the hardware wallets': async (page, look) => {
    await openWallet(page);
    await goTo(page, '/wallet/hardware?feature=Passkey');
    await expect(page.getByRole('button', { name: 'Ledger' })).toBeVisible();
    await look('devices');
    await page.getByRole('button', { name: 'Ledger' }).click();
    await expect(page.getByRole('button', { name: 'Connect with USB' })).toBeVisible();
    await look('connect a device');
  },
};
