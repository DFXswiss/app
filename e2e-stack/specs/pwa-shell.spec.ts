/**
 * Installable wallet: the app-shell service worker (src/service-worker.ts, switch pwaAppShell, followed in the switch set of the run).
 *
 * The visitor opens the wallet in the real frontend of the stack, the browser installs the worker the page registers,
 * and the next start of the wallet runs under it, online and offline. The checks read what the browser itself
 * reports: which worker controls the page, what its caches hold, and which answers came from the worker.
 *
 * Owns no route: /wallet belongs to auth.spec.ts. The page runs on the loc relying party (localhost, a secure
 * context); the stack host `frontend.e2e.test` is plain HTTP, where browsers allow no service worker.
 */

import { devices, type Page } from '@playwright/test';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { followSwitch } from './fixtures/feature-switches';
import { ensurePasskeyPage, installVirtualPasskey, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const WORKER_URL = `${PASSKEY_PAGE_ORIGIN}/service-worker.js`;
const WALLET_URL = `${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`;

async function openWallet(page: Page): Promise<void> {
  await page.goto(WALLET_URL);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
}

/**
 * Opens the wallet, waits for the worker the page registered, and opens the wallet again under it. Returns a moment
 * after the install and before the second start: the worker kept the shell before it, and no answer the browser got
 * on the second start or later can carry a `Date` (whole seconds) before it.
 */
async function startUnderWorker(page: Page): Promise<number> {
  await ensurePasskeyPage();
  await installVirtualPasskey(page);
  await openWallet(page);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
      timeout: 20000,
    })
    .toBe(WORKER_URL);
  await page.waitForTimeout(2000);
  const installed = Date.now() - 1000;
  await page.reload();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBe(WORKER_URL);
  return installed;
}

/** The `Date` of the copy of /wallet that the worker kept in its shell cache on install. */
async function keptWalletDate(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const shell = (await caches.keys()).find((name) => name.startsWith('dfx-app-shell-'));
    if (!shell) return null;
    const kept = await (await caches.open(shell)).match('/wallet');
    return kept?.headers.get('date') ?? null;
  });
}

async function keptUrls(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const kept: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      kept[name] = (await (await caches.open(name)).keys()).map((request) => request.url);
    }
    return kept;
  });
}

/**
 * The switch pwaAppShell in the set of the run (fixtures/feature-switches.ts). While it is off the wallet page registers
 * no service worker and keeps no shell cache, also after a second start, and leaves the viewport as it is. Returns
 * whether the case goes on with the function.
 */
async function appShellOn(page: Page): Promise<boolean> {
  if (followSwitch('pwaAppShell')) return true;
  await ensurePasskeyPage();
  await installVirtualPasskey(page);
  await openWallet(page);
  await page.waitForTimeout(3000);
  await page.reload();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(3000);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBeNull();
  expect(Object.keys(await keptUrls(page)).filter((name) => name.startsWith('dfx-app-shell-'))).toEqual([]);
  return false;
}

test.describe('Installable wallet', () => {
  test('the wallet installs the app-shell worker, which keeps the shell and never an API answer', async ({ page }) => {
    test.setTimeout(120000);
    if (!(await appShellOn(page))) return;
    const apiAnswers: Array<{ url: string; fromWorker: boolean }> = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== PASSKEY_PAGE_ORIGIN || url.pathname.startsWith('/v1/')) {
        apiAnswers.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
      }
    });

    await startUnderWorker(page);

    const kept = await keptUrls(page);
    const shell = Object.keys(kept).find((name) => name.startsWith('dfx-app-shell-'));
    expect(shell, `caches: ${Object.keys(kept).join(', ')}`).toBeDefined();
    expect(kept[shell as string]).toEqual(
      expect.arrayContaining(
        ['/', '/wallet', '/manifest.json', '/wallet-manifest.json', '/icons/icon-512.png'].map(
          (path) => `${PASSKEY_PAGE_ORIGIN}${path}`,
        ),
      ),
    );
    // Nothing of another origin and nothing of the API is kept, in any cache.
    for (const url of Object.values(kept).flat()) {
      expect(new URL(url).origin).toBe(PASSKEY_PAGE_ORIGIN);
      expect(new URL(url).pathname).not.toMatch(/^\/v1(\/|$)/);
    }
    // The wallet asked the API on both starts, and every answer came from the network, none from the worker.
    expect(apiAnswers.length).toBeGreaterThan(0);
    expect(apiAnswers.filter((answer) => answer.fromWorker)).toEqual([]);
  });

  // Offline, the wallet's data cannot load (it comes from wallet-api only), so the check ends where the app has started:
  // the document and the main script came from the worker, and the app replaced the static loader of index.html.
  test('the wallet starts offline from the kept shell and loads from the network again online', async ({ page }) => {
    test.setTimeout(120000);
    if (!(await appShellOn(page))) {
      // Without the worker nothing answers offline: the page of the wallet does not load without the network.
      await page.context().setOffline(true);
      try {
        expect(
          await page.goto(WALLET_URL).then(
            () => 'loaded',
            () => 'failed',
          ),
        ).toBe('failed');
      } finally {
        await page.context().setOffline(false);
      }
      return;
    }
    const installed = await startUnderWorker(page);
    // The kept document carries the Date of the install, before `installed`; a copy of the second start that the HTTP
    // cache may hold carries a later one. Two seconds later, an answer of the network cannot carry a date more than a
    // second before `afterInstall`, so the date tells the kept copy from a fresh one.
    const keptDate = await keptWalletDate(page);
    expect(keptDate).not.toBeNull();
    expect(Date.parse(keptDate as string)).toBeLessThan(installed);
    await page.waitForTimeout(2000);
    const afterInstall = Date.now() - 1000;

    const mainScripts: boolean[] = [];
    page.on('response', (response) => {
      if (/\/static\/js\/main\.[0-9a-f]{8}\.js$/.test(new URL(response.url()).pathname)) {
        mainScripts.push(response.fromServiceWorker());
      }
    });
    await page.context().setOffline(true);
    try {
      const offline = await page.goto(WALLET_URL);
      expect(offline?.status()).toBe(200);
      expect(offline?.fromServiceWorker()).toBe(true);
      expect(offline?.headers()['date']).toBe(keptDate);
      expect(Date.parse(offline?.headers()['date'] ?? '')).toBeLessThan(installed);
      expect(await offline?.text()).toContain('href="/wallet-manifest.json"');
      // The page itself has no network: a file the worker does not answer fails.
      expect(
        await page.evaluate(() =>
          fetch('/version.json', { cache: 'no-store' }).then(
            () => 'answered',
            () => 'failed',
          ),
        ),
      ).toBe('failed');
      await expect(page.getByText('Loading ...')).toHaveCount(0, { timeout: 20000 });
      await expect(page.locator('#root > *')).not.toHaveCount(0);
      expect(mainScripts).toEqual([true]);
    } finally {
      await page.context().setOffline(false);
    }

    const online = await page.goto(WALLET_URL);
    expect(online?.status()).toBe(200);
    expect(Date.parse(online?.headers()['date'] ?? '')).toBeGreaterThanOrEqual(afterInstall);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  });

  test('an iPhone keeps form fields from zooming in, a desktop browser keeps its viewport', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120000);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await openWallet(page);
    expect(await viewportContent(page)).not.toContain('maximum-scale');

    const iphone = devices['iPhone 13'];
    const phone = await browser.newContext({
      userAgent: iphone.userAgent,
      viewport: iphone.viewport,
      deviceScaleFactor: iphone.deviceScaleFactor,
      isMobile: true,
      hasTouch: true,
    });
    try {
      // The wallet may answer an older iOS of this profile with its notice instead of the login; the viewport is set
      // when the app starts, whatever screen follows.
      const phonePage = await phone.newPage();
      await isolateFromExternalHosts(phonePage);
      await phonePage.goto(WALLET_URL, { waitUntil: 'load' });
      if (followSwitch('pwaAppShell')) {
        await expect
          .poll(() => viewportContent(phonePage), { timeout: 20000 })
          .toMatch(/^width=device-width, ?initial-scale=1, maximum-scale=1$/);
      } else {
        // Switch pwaAppShell off: the app leaves the viewport of index.html as it is on an iPhone too.
        await phonePage.waitForTimeout(3000);
        expect(await viewportContent(phonePage)).not.toContain('maximum-scale');
      }
    } finally {
      // A close that fails (the browser is gone already) must not replace the error of the case itself.
      await phone.close().catch(() => undefined);
    }
  });
});

async function viewportContent(page: Page): Promise<string | null> {
  return page.locator('meta[name="viewport"]').getAttribute('content');
}
