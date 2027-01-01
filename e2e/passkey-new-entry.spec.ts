import { expect, test, type Page } from './visual/fixtures';
import {
  expectButtonsFollowContent,
  installPasskeySpecHooks,
  openDesk,
  registerUnlockedDesk,
  repaintVisibleStage,
} from './helpers/passkey-spec';
import { WALLET_NAME } from './helpers/wallet-texts';

// The direct entry for a new wallet, /wallet/new (switch walletNewEntry, on in test.json): the welcome step at once with
// the switch to the login of an existing wallet, and the question about a wallet that is already open on this device,
// with its confirmation. Desktop and phone. Synthetic fixtures of the passkey specs only; nothing leaves the browser.
test.describe.configure({ mode: 'parallel' });

installPasskeySpecHooks();

const PHONE = { width: 390, height: 844 };

// Moves the app's router to /wallet/new the way a link of the app does (history entry and popstate): the platform
// check and the routes of the spec stay as they are.
async function goToNewEntry(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/new');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet/new');
}

for (const phone of [false, true]) {
  const suffix = phone ? '-phone' : '';

  test(`shows the welcome step of a new wallet at once${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await openDesk(page, 'unlocked');
    // 09:05 in the browser's time zone (Europe/Zurich, UTC+1 in November), whatever the runner's zone is.
    await page.clock.setFixedTime(new Date('2026-11-28T08:05:00Z'));
    await goToNewEntry(page);

    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
    await expect(page.getByLabel(WALLET_NAME)).toHaveValue('DFX Web Wallet 2026-11-28 09:05');
    await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toHaveCount(0);
    if (phone) await expectButtonsFollowContent(page);
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-welcome${suffix}.png`, { fullPage: !phone });

    // the switch leads to the login card of /wallet, which waits for Log in
    await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
  });

  test(`asks about the wallet open on this device before a new one${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await registerUnlockedDesk(page);
    await goToNewEntry(page);

    await expect(page.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open my wallet' })).toBeVisible();
    await expect(page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back to DFX' })).toBeVisible();
    // Back and the column stand where every page of the wallet has them.
    const back = await page.getByTestId('passkey-flow-back').getByRole('button').boundingBox();
    expect(back && [Math.round(back.x), Math.round(back.y)]).toEqual(phone ? [16, 12] : [376, 24]);
    const openWallet = await page.getByRole('button', { name: 'Open my wallet' }).boundingBox();
    expect(openWallet && [Math.round(openWallet.x), Math.round(openWallet.width)]).toEqual(
      phone ? [16, 358] : [376, 528],
    );
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-open${suffix}.png`, { fullPage: !phone });

    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByTestId('passkey-new-entry-confirm')).toContainText('It is not deleted');
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-confirm${suffix}.png`, { fullPage: !phone });

    // Cancel keeps the wallet; Open my wallet shows it on /wallet
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Open my wallet' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  });
}

// The offline view of a kept wallet (a restore found wallet-api unreachable): the question with its own heading. The copy
// is set through the non-production hook of passkey-offline.ts, without driving a reload while wallet-api is down; the
// restore itself is tested in e2e-stack/specs/passkey-offline.spec.ts.
const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };

for (const phone of [false, true]) {
  const suffix = phone ? '-phone' : '';

  test(`asks about a kept wallet of this device before a new one${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await openDesk(page, 'unlocked');
    await goToNewEntry(page);
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
    await page.evaluate((display) => {
      const hook = (window as unknown as { __dfxShowWalletDisplay?: (next: unknown) => void }).__dfxShowWalletDisplay;
      if (!hook) throw new Error('the display hook is missing');
      hook({ entry: 'kept-entry', end: 1_765_000_000_000, display });
    }, DISPLAY);

    await expect(page.getByRole('heading', { name: 'There is already a wallet on this device' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open my wallet' })).toBeVisible();
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-kept${suffix}.png`, { fullPage: !phone });
  });

  // A confirmed payment that is still being sent holds the desk's slot (reserveDeskSend). The desk's handbook send
  // callback does not reserve it, so the shot reserves it through the non-production session hook, as sendPayment does.
  test(`refuses to sign out while a payment is still being sent${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await registerUnlockedDesk(page);
    await page.evaluate(() => {
      const hooks = window as unknown as {
        __dfxGetOpenPasskey?: () => unknown;
        __dfxReserveDeskSend?: (session: unknown, operation: Promise<unknown>, progress: unknown) => boolean;
      };
      const open = hooks.__dfxGetOpenPasskey?.();
      if (!open || !hooks.__dfxReserveDeskSend?.(open, new Promise(() => undefined), undefined)) {
        throw new Error('the payment could not be reserved');
      }
    });

    await goToNewEntry(page);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByRole('button', { name: 'Sign out and create a new wallet' }).click();
    await expect(page.getByText(/A payment of this wallet is still being sent/)).toBeVisible();
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-payment-running${suffix}.png`, { fullPage: !phone });
  });
}

// The confirmed path: the open wallet is signed out like Sign out of its settings, then the welcome step shows.
test('signs the open wallet out only after the confirmation and shows the welcome step', async ({ page }) => {
  await registerUnlockedDesk(page);
  await goToNewEntry(page);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByRole('button', { name: 'Sign out and create a new wallet' }).click();

  await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/wallet/new');
});
