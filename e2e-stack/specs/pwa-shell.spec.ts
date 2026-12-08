/**
 * Installable wallet: the app-shell service worker (src/service-worker.ts, switch pwaAppShell, on in loc.json).
 *
 * The visitor opens the wallet in the real frontend of the stack, the browser installs the worker the page registers,
 * and the next start of the wallet runs under it, online and offline. The checks read what the browser itself
 * reports: which worker controls the page, what its caches hold, and which answers came from the worker.
 *
 * Owns no route: /wallet belongs to auth.spec.ts. The page runs on the loc relying party (localhost, a secure
 * context); the stack host `frontend.e2e.test` is plain HTTP, where browsers allow no service worker.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ensurePasskeyPage, installVirtualPasskey, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const WORKER_URL = `${PASSKEY_PAGE_ORIGIN}/service-worker.js`;
const WALLET_URL = `${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`;

async function openWallet(page: Page): Promise<void> {
  await page.goto(WALLET_URL);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
}

/** Opens the wallet, waits for the worker the page registered, and opens the wallet again under it. */
async function startUnderWorker(page: Page): Promise<void> {
  await ensurePasskeyPage();
  await installVirtualPasskey(page);
  await openWallet(page);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
      timeout: 20000,
    })
    .toBe(WORKER_URL);
  await page.reload();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBe(WORKER_URL);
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

test.describe('Installable wallet', () => {
  test('the wallet installs the app-shell worker, which keeps the shell and never an API answer', async ({ page }) => {
    test.setTimeout(120000);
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
    await startUnderWorker(page);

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
      expect(await offline?.text()).toContain('href="/wallet-manifest.json"');
      await expect(page.getByText('Loading ...')).toHaveCount(0, { timeout: 20000 });
      await expect(page.locator('#root > *')).not.toHaveCount(0);
      expect(mainScripts).toEqual([true]);
    } finally {
      await page.context().setOffline(false);
    }

    const online = await page.goto(WALLET_URL);
    expect(online?.status()).toBe(200);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  });
});
