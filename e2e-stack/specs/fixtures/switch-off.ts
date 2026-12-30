import { expect, type Page } from '@playwright/test';
import { followWalletApiFeature } from './follow-switch';
import { walletApiAsk, walletApiFeatures, type WalletApiEnv } from './wallet-api';

/**
 * What a case proves while the switch of its feature is off (fixtures/follow-switch.ts, followSwitch): the feature
 * is unreachable. Its route shows what the app shows for a path it does not know, the screen offers no entry, and
 * wallet-api refuses the feature's routes. These helpers compare with the app's own answer to an unknown path instead
 * of a copied text, so they hold whatever the error screen says.
 */

/** The error screen of the app's router (src/screens/error.screen.tsx), as the visitor sees it. */
async function errorScreen(page: Page): Promise<{ heading: string; text: string }> {
  const heading = page.getByRole('heading', { level: 2 }).first();
  await expect(heading).toBeVisible({ timeout: 30_000 });
  const main = page.locator('h2 + p').first();
  await expect(main).toBeVisible();
  return { heading: (await heading.innerText()).trim(), text: (await main.innerText()).trim() };
}

/**
 * Opens `path` on `origin` and checks that the app shows exactly what it shows for a path it has no route for in the
 * same area (`unknownSibling`, by default `path` with an unknown last segment), and that the address bar keeps the path.
 * A feature route that answers 404 (featureRoute of src/App.tsx) shows that screen, so the feature's screen never
 * mounted.
 */
export async function expectUnknownPage(
  page: Page,
  origin: string,
  path: string,
  unknownSibling = `${path.replace(/\/[^/]*$/, '')}/e2e-no-such-page`,
): Promise<void> {
  await page.goto(`${origin}${unknownSibling}?lang=en`);
  const unknown = await errorScreen(page);
  await page.goto(`${origin}${path}?lang=en`);
  const shown = await errorScreen(page);
  expect(shown, `${path} shows what the app shows for the unknown path ${unknownSibling}`).toEqual(unknown);
  expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe(path.replace(/\/$/, ''));
}

/**
 * Waits until the page has painted what it last rendered: two frames, since the first may already have been under way.
 * An absence is checked after it, once the condition the element would follow is there.
 */
export async function afterNextPaint(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** A route of a wallet-api feature, as walletApiAsk sends it. */
export type WalletApiRoute = { method: 'GET' | 'POST' | 'PUT'; path: string };

/**
 * Checks that wallet-api refuses every route with 403 `WalletFeatureDisabled`: the position of its feature in the
 * wallet-api of `env`, read from wallet-api itself, not from a copy.
 */
export async function expectWalletFeatureDisabled(routes: readonly WalletApiRoute[], env: WalletApiEnv): Promise<void> {
  for (const route of routes) {
    const answer = await walletApiAsk(route.method, route.path, env);
    expect(answer, `${route.method} ${route.path} of wallet-api ${env}`).toEqual({
      status: 403,
      code: 'WalletFeatureDisabled',
    });
  }
}

/**
 * The wallet-api features behind an app switch, with one route of each that wallet-api's WalletFeatureGuard refuses while
 * the feature is off (the guard runs before the session, so a request without one gets the refusal). A wallet-api feature
 * without a route of its own (customFeeRate, lastPasskeyConfirmation, hardwareWallets: fields of other answers) is not
 * listed; the case shows its position on the screen. The app switch hardwareWallets rests on wallet-api's
 * `walletManagement`, without which its page offers nothing.
 */
export const WALLET_API_FEATURES_OF: Readonly<Record<string, Readonly<Record<string, readonly WalletApiRoute[]>>>> = {
  passwordWallet: { passwordWallet: [{ method: 'GET', path: '/v1/wallet/seed' }] },
  walletManagement: { walletManagement: [{ method: 'GET', path: '/v1/wallet/wallets' }] },
  hardwareWallets: { walletManagement: [{ method: 'GET', path: '/v1/wallet/wallets' }] },
  walletBusinessHistory: {
    dfxHistory: [
      { method: 'GET', path: '/v1/wallet/history' },
      { method: 'GET', path: '/v1/wallet/dfx-link' },
    ],
    businessReceipts: [{ method: 'GET', path: '/v1/wallet/history/export/cointracking' }],
  },
  ultra: { ultra: [{ method: 'POST', path: '/v1/wallet/ultra/BitcoinRegtest/descriptor' }] },
  walletReload: { sessionReloadSecret: [{ method: 'POST', path: '/v1/wallet/session/reload-secret' }] },
  walletFiatValues: { fiatValues: [{ method: 'GET', path: '/v1/wallet/prices/btc/value?sats=1000&currency=CHF' }] },
  walletBitcoinCancel: {
    bitcoinCancel: [{ method: 'POST', path: `/v1/wallet/bitcoin/BitcoinRegtest/outgoing/${'0'.repeat(64)}/cancel` }],
  },
};

/**
 * The wallet-api side of a switched-off app feature: for each wallet-api feature behind it (WALLET_API_FEATURES_OF) the
 * position wallet-api of `env` runs with is recorded (followWalletApiFeature), and where it is off every listed route
 * answers 403 `WalletFeatureDisabled`. Where it is on, the app's own switch is what keeps the feature away, and the case
 * proves on the screen and in the page's requests that nothing reaches it.
 */
export async function expectWalletApiSideOff(appSwitch: string, env: WalletApiEnv): Promise<void> {
  const features = await walletApiFeatures(env);
  for (const [feature, routes] of Object.entries(WALLET_API_FEATURES_OF[appSwitch] ?? {})) {
    if (!followWalletApiFeature(features, feature)) await expectWalletFeatureDisabled(routes, env);
  }
}

/**
 * Records every request the page sends whose path starts with one of `prefixes`, for the proof that a switched-off
 * feature asks its backend for nothing.
 */
export function recordRequests(page: Page, prefixes: readonly string[]): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (prefixes.some((prefix) => url.pathname.startsWith(prefix))) seen.push(`${request.method()} ${url.pathname}`);
  });
  return seen;
}
