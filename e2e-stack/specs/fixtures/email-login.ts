/**
 * The switches of the wallet of an e-mail address and a password (passkey-email.spec.ts, passkey-open.spec.ts), as the
 * app reads them (usePasskeyEmailLogin of src/components/home/wallet/passkey-email.tsx): the app's `passwordWallet` in
 * the switch set of the run and wallet-api's feature `emailPasswordLogin` of the wallet-api the build talks to, read at
 * runtime from its GET /v1/wallet/config. The app has no switch of its own for the e-mail account.
 */

import { expect, type Page } from '@playwright/test';
import { followSwitch, followWalletApiFeature } from './feature-switches';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt, type HostedEnv } from './hosted-wallet';
import { walletApiAsk, walletApiFeatures } from './wallet-api';

/** The button of the login form that opens the e-mail steps. */
export const USE_EMAIL = 'Use e-mail and password';

/**
 * Follows the switches of the e-mail account on the build and wallet-api pair `env`, both recorded on the running case
 * before either ends it (no short circuit). Returns true while both are on, and the case runs the e-mail account.
 * Otherwise it proves the off position on `page` and returns false, and the case ends there: the login form of the
 * pair's build, settled, offers no "Use e-mail and password" and the page sent nothing to wallet-api's e-mail routes;
 * where wallet-api's feature is off, its route refuses the prelogin with 403 WalletFeatureDisabled (its guard runs before
 * the session and the validation).
 */
export async function emailLoginOn(page: Page, env: HostedEnv): Promise<boolean> {
  const app = followSwitch('passwordWallet');
  const walletApi = followWalletApiFeature(await walletApiFeatures(env), 'emailPasswordLogin');
  if (app && walletApi) return true;
  const emailRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/wallet/email/')) emailRequests.push(`${request.method()} ${path}`);
  });
  await allowHostedNames(page);
  await openWalletAt(page, await ensureLocalBuildPage(env));
  // Settled: the screen loads wallet-api's config on mount and would show the e-mail sign-in once it is in.
  await page.waitForTimeout(5_000);
  await expect(page.getByRole('button', { name: USE_EMAIL })).toHaveCount(0);
  expect(emailRequests, 'requests to the e-mail routes of wallet-api').toEqual([]);
  if (!walletApi) {
    expect(await walletApiAsk('POST', '/v1/wallet/email/prelogin', env)).toEqual({
      status: 403,
      code: 'WalletFeatureDisabled',
    });
  }
  return false;
}
