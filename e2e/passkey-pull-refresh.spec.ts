import type { Page, Route } from '@playwright/test';
import { expect, test } from './visual/fixtures';
import { openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// The reload of the passkey wallet home in the installed app (switch walletPullToRefresh, on in the test switch set
// test.json): the button "Reload wallet" beside Settings and a pull down at the top of the home
// (passkey-pull-refresh.ts, passkey-pull-indicator.tsx). A browser tab has a reload of its own and shows neither. Both
// run the reload of «Reload data», which asks wallet-api for the Bitcoin account again; the spec holds that request to
// see the reload running. The installed app is emulated: `(display-mode: standalone)` matches and
// `navigator.standalone` is true, as on an iPhone's home screen; the pull is a real touch of the browser
// (Input.dispatchTouchEvent). The page scrolls in the layout's scroll box `.dfx-wallet-scroll`. Live updates
// (walletLiveUpdates) may load the account in the background as well, so the spec never counts the account requests
// exactly: a reload is seen as a running reload (the held request, the spinning button), and "nothing reloaded" as a
// button that never turned busy. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts). Every state is
// listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const ACCOUNT_PATH = '**/v1/wallet/**/bitcoin/BitcoinRegtest/account';
const SCROLL_BOX = '.dfx-wallet-scroll';
// Where the finger touches: on the wallet card, at the top of the page.
const FINGER = { x: 195, y: 160 };

interface AccountRequests {
  // From now on every account request waits until `release` is called; `held` tells whether one arrived.
  hold: () => { held: () => boolean; release: () => void };
}

// Can hold the account requests of the desk; the answers themselves come from the desk routes of
// helpers/passkey-wallet.ts. While a hold is armed it holds every account POST, also a background load of live updates,
// so the reload's own request is held whichever arrives first.
async function watchAccount(page: Page): Promise<AccountRequests> {
  let armed: { arrived: boolean; wait: Promise<void> } | undefined;
  await page.route(ACCOUNT_PATH, async (route: Route) => {
    const current = route.request().method() === 'POST' ? armed : undefined;
    if (current) {
      current.arrived = true;
      await current.wait;
    }
    await route.fallback();
  });
  return {
    hold: () => {
      let open: () => void = () => undefined;
      const current = { arrived: false, wait: new Promise<void>((resolve) => (open = resolve)) };
      armed = current;
      return {
        held: () => current.arrived,
        release: () => {
          if (armed === current) armed = undefined;
          open();
        },
      };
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

// Records whether the reload button ever turned busy, so a reload that ran and ended between two checks is seen too.
async function watchBusy(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as unknown as { __reloadBusy?: boolean };
    state.__reloadBusy = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="passkey-reload"][aria-busy="true"]')) state.__reloadBusy = true;
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
  });
}

async function wasBusy(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __reloadBusy?: boolean }).__reloadBusy === true);
}

async function openHome(page: Page): Promise<AccountRequests> {
  await openDesk(page, 'unlocked', true);
  const account = await watchAccount(page);
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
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
  test('a browser tab shows neither the reload button nor the pull indicator', async ({ page }) => {
    await openHome(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reload wallet' })).toHaveCount(0);
    await pullDown(page, 240);
    await expect(page.getByTestId('passkey-pull-indicator')).toHaveCount(0);
    await touch(page, 'touchEnd');
  });

  test('the reload button reloads balance and history and spins while the reload runs', async ({ page }) => {
    await emulateInstalledApp(page);
    const account = await openHome(page);
    const button = page.getByRole('button', { name: 'Reload wallet' });
    await expect(button).toBeEnabled();
    await expect(button).toHaveAttribute('aria-busy', 'false');

    const request = account.hold();
    await button.click();
    await expect.poll(request.held).toBe(true);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeDisabled();
    await expect(page).toHaveScreenshot('passkey-reload-button-reloading.png', {
      clip: { x: 0, y: 0, width: 390, height: 240 },
    });

    request.release();
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(button).toBeEnabled();
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
  });

  test('a pull down in the installed app reloads past the threshold and not while the reload runs', async ({
    page,
  }) => {
    await emulateInstalledApp(page);
    const account = await openHome(page);
    const button = page.getByRole('button', { name: 'Reload wallet' });
    await expect(button).toBeEnabled();
    const overscroll = await page.locator(SCROLL_BOX).evaluate((box) => getComputedStyle(box).overscrollBehaviorY);
    expect(overscroll).toBe('contain');
    const indicator = page.getByTestId('passkey-pull-indicator');
    await watchBusy(page);

    // A short pull shows the indicator and reloads nothing.
    await pullDown(page, 60);
    await expect(indicator).toHaveAttribute('data-state', 'pulling');
    await expect(indicator.getByRole('status')).toHaveText('Pull down to reload');
    await expect(page).toHaveScreenshot('passkey-pull-pulling.png', {
      clip: { x: 0, y: 0, width: 390, height: 300 },
    });
    await touch(page, 'touchEnd');
    await expect(indicator).toHaveCount(0);
    expect(await wasBusy(page)).toBe(false);

    // Past the threshold the indicator says so; the release reloads.
    await pullDown(page, 240);
    await expect(indicator).toHaveAttribute('data-state', 'armed');
    await expect(indicator.getByRole('status')).toHaveText('Release to reload');
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-pull-armed.png');

    const request = account.hold();
    await touch(page, 'touchEnd');
    await expect.poll(request.held).toBe(true);
    await expect(indicator).toHaveAttribute('data-state', 'reloading');
    await expect(indicator.getByRole('status')).toHaveText('Reloading…');
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveScreenshot('passkey-pull-reloading.png', {
      clip: { x: 0, y: 0, width: 390, height: 300 },
    });

    // A pull while the reload runs is ignored: the indicator stays the reload's and moves with no finger.
    await pullDown(page, 240);
    await expect(indicator).toHaveAttribute('data-state', 'reloading');
    await touch(page, 'touchEnd');
    request.release();
    await expect(indicator).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    await watchBusy(page);
    await page.waitForTimeout(500);
    expect(await wasBusy(page)).toBe(false);
  });

  test('a pull while the scroll box is not at its top scrolls and reloads nothing', async ({ page }) => {
    await emulateInstalledApp(page);
    // A low screen, so the home scrolls.
    await page.setViewportSize({ width: 390, height: 480 });
    await openHome(page);
    await expect(page.getByRole('button', { name: 'Reload wallet' })).toBeEnabled();
    const box = page.locator(SCROLL_BOX);
    await box.evaluate((element) => element.scrollTo(0, 120));
    await expect.poll(() => box.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await watchBusy(page);
    await pullDown(page, 240);
    await expect(page.getByTestId('passkey-pull-indicator')).toHaveCount(0);
    await touch(page, 'touchEnd');
    await page.waitForTimeout(500);
    expect(await wasBusy(page)).toBe(false);
  });
});
