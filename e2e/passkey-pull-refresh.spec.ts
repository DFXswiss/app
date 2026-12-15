import type { Page, Route } from '@playwright/test';
import { expect, test } from './visual/fixtures';
import { openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// The reload of the passkey wallet home without the settings (switch walletPullToRefresh, on in the test switch set
// test.json): the button "Reload wallet" beside Settings, and in the installed app a pull down at the top of the home
// (passkey-pull-refresh.ts, passkey-pull-indicator.tsx). Both run the reload of «Reload data», which asks wallet-api for
// the Bitcoin account again; the spec counts those requests and holds one to see the reload running. The installed app
// is emulated: `(display-mode: standalone)` matches and `navigator.standalone` is true, as on an iPhone's home screen;
// the pull is a real touch of the browser (Input.dispatchTouchEvent). The wallet-api answers are fixtures (see
// helpers/passkey-wallet.ts). Every state is listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const ACCOUNT_PATH = '**/v1/wallet/**/bitcoin/BitcoinRegtest/account';
// Where the finger touches: on the wallet card, at the top of the page.
const FINGER = { x: 195, y: 160 };

interface AccountRequests {
  count: () => number;
  // The next account request waits until the returned function is called.
  hold: () => () => void;
}

// Counts the account requests of the desk (the wallet's load and each reload) and can hold one; the answer itself
// comes from the desk routes of helpers/passkey-wallet.ts.
async function watchAccount(page: Page): Promise<AccountRequests> {
  let count = 0;
  let held: Promise<void> | undefined;
  await page.route(ACCOUNT_PATH, async (route: Route) => {
    if (route.request().method() === 'POST') count += 1;
    const wait = held;
    held = undefined;
    if (wait) await wait;
    await route.fallback();
  });
  return {
    count: () => count,
    hold: () => {
      let release: () => void = () => undefined;
      held = new Promise<void>((resolve) => (release = resolve));
      return () => release();
    },
  };
}

async function emulateInstalledApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      if (query !== '(display-mode: standalone)') return original(query);
      const list = original(query);
      return Object.defineProperty(list, 'matches', { value: true });
    };
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, get: () => true });
  });
}

async function openHome(page: Page): Promise<AccountRequests> {
  await openDesk(page, 'unlocked', true);
  const account = await watchAccount(page);
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
  await expect.poll(account.count).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Reload wallet' })).toBeEnabled();
  return account;
}

async function touch(page: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', y = FINGER.y): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x: FINGER.x, y }],
  });
  await cdp.detach();
}

// Pulls the finger down `distance` pixels in steps, as a person does, and keeps it on the screen.
async function pullDown(page: Page, distance: number): Promise<void> {
  await touch(page, 'touchStart');
  for (let step = 1; step <= 8; step++) await touch(page, 'touchMove', FINGER.y + (distance * step) / 8);
}

test.describe('Passkey wallet reload of the home', () => {
  test('the reload button reloads balance and history and spins while the reload runs', async ({ page }) => {
    const account = await openHome(page);
    const button = page.getByRole('button', { name: 'Reload wallet' });
    await expect(button).toHaveAttribute('aria-busy', 'false');
    // A browser tab has a reload of its own: no pull indicator there.
    await expect(page.getByTestId('passkey-pull-indicator')).toHaveCount(0);

    const before = account.count();
    const release = account.hold();
    await button.click();
    await expect.poll(account.count).toBe(before + 1);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeDisabled();
    await expect(page).toHaveScreenshot('passkey-reload-button-reloading.png', {
      clip: { x: 0, y: 0, width: 390, height: 240 },
    });

    release();
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(button).toBeEnabled();
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    expect(account.count()).toBe(before + 1);
  });

  test('a pull down in the installed app reloads once past the threshold and not while the reload runs', async ({
    page,
  }) => {
    await emulateInstalledApp(page);
    const account = await openHome(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe('contain');
    const indicator = page.getByTestId('passkey-pull-indicator');
    const before = account.count();

    // A short pull shows the indicator and reloads nothing.
    await pullDown(page, 60);
    await expect(indicator).toHaveAttribute('data-state', 'pulling');
    await expect(indicator.getByRole('status')).toHaveText('Pull down to reload');
    await expect(page).toHaveScreenshot('passkey-pull-pulling.png', {
      clip: { x: 0, y: 0, width: 390, height: 300 },
    });
    await touch(page, 'touchEnd');
    await expect(indicator).toHaveCount(0);
    expect(account.count()).toBe(before);

    // Past the threshold the indicator says so; the release reloads.
    await pullDown(page, 240);
    await expect(indicator).toHaveAttribute('data-state', 'armed');
    await expect(indicator.getByRole('status')).toHaveText('Release to reload');
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-pull-armed.png');

    const release = account.hold();
    await touch(page, 'touchEnd');
    await expect.poll(account.count).toBe(before + 1);
    await expect(indicator).toHaveAttribute('data-state', 'reloading');
    await expect(indicator.getByRole('status')).toHaveText('Reloading…');
    await expect(page.getByRole('button', { name: 'Reload wallet' })).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveScreenshot('passkey-pull-reloading.png', {
      clip: { x: 0, y: 0, width: 390, height: 300 },
    });

    // A pull while the reload runs is ignored.
    await pullDown(page, 240);
    await touch(page, 'touchEnd');
    release();
    await expect(indicator).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reload wallet' })).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    expect(account.count()).toBe(before + 1);
  });

  test('a pull that does not start at the top of the page scrolls and reloads nothing', async ({ page }) => {
    await emulateInstalledApp(page);
    // A low screen, so the home scrolls.
    await page.setViewportSize({ width: 390, height: 480 });
    const account = await openHome(page);
    const before = account.count();
    await page.evaluate(() => window.scrollTo(0, 120));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await pullDown(page, 240);
    await expect(page.getByTestId('passkey-pull-indicator')).toHaveCount(0);
    await touch(page, 'touchEnd');
    expect(account.count()).toBe(before);
  });
});
