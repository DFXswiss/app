/**
 * The switches of the wallet of an e-mail address and a password (passkey-email.spec.ts), as the app reads
 * them (usePasskeyEmailLogin of src/components/home/wallet/passkey-email.tsx): the app's `passwordWallet` in
 * the switch set of the run and wallet-api's feature `emailPasswordLogin` of the wallet-api the build talks to, read at
 * runtime from its GET /v1/wallet/config. The app has no switch of its own for the e-mail account.
 */

import { expect, test, type Page } from '@playwright/test';
import { followSwitch, followWalletApiFeature } from './follow-switch';
import { allowHostedNames, type BuildPage, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import { afterNextPaint } from './switch-off';
import { walletApiFeatures, walletApiPost, type WalletApiEnv } from './wallet-api';
import { refusePromptBeforeClick, SIGN_IN } from '../passkey-virtual-authenticator';

/** A build of the app and the wallet-api of the same name behind it. */
export type BuildPair = BuildPage & WalletApiEnv;

/** The button of the login form that opens the e-mail steps. */
export const USE_EMAIL = 'Use e-mail and password';

/**
 * Follows the switches of the e-mail account on the build and wallet-api pair `env`, both recorded on the running case
 * before either ends it (no short circuit). Returns true while both are on, and the case runs the e-mail account.
 * Otherwise it proves the off position on `page` (expectNoEmailLogin) and, where wallet-api's feature is off, that its
 * route refuses the prelogin (expectEmailRoutesRefused), and returns false; the case ends there. `app` and `proof` are
 * parameters only for the unit test, which tests every combination without a browser.
 */
export async function emailLoginOn(
  page: Page,
  env: BuildPair,
  app = followSwitch('passwordWallet'),
  proof = expectNoEmailLogin,
): Promise<boolean> {
  const walletApi = followWalletApiFeature(await walletApiFeatures(env), 'emailPasswordLogin');
  if (app && walletApi) return true;
  await proof(page, env);
  if (!walletApi) await expectEmailRoutesRefused(env);
  return false;
}

/**
 * The login form of the pair's build, settled, offers no "Use e-mail and password", and the page sent nothing to
 * wallet-api's e-mail routes. The passkey prompt /wallet opens by itself is refused, as for a case with the e-mail
 * account on, so the screen rests on the choice that would hold the button. passkey-email.spec.ts tests this proof
 * itself with a late config answer.
 */
export async function expectNoEmailLogin(page: Page, env: BuildPair): Promise<void> {
  const emailRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/wallet/email/')) emailRequests.push(`${request.method()} ${path}`);
  });
  // The screen loads wallet-api's config on mount and would show the e-mail sign-in once it is in: the absence below
  // says something only after the page's own GET /v1/wallet/config answered 200 (recorded from the page's start).
  await allowHostedNames(page);
  await refusePromptBeforeClick(page);
  const buildPage = await ensureLocalBuildPage(env);
  const [config] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname.endsWith('/v1/wallet/config') &&
        response.status() === 200,
      { timeout: 60_000 },
    ),
    openWalletAt(page, buildPage),
  ]);
  // The page has the whole answer once its own resource timing lists it, and has painted what the app made of it two
  // frames later: the choice would then hold the button.
  await page.waitForFunction(
    (url) => performance.getEntriesByName(url).some((entry) => (entry as PerformanceResourceTiming).responseEnd > 0),
    config.url(),
  );
  await afterNextPaint(page);
  await expect(page.getByText(SIGN_IN)).toBeVisible();
  await expect(page.getByRole('button', { name: USE_EMAIL })).toHaveCount(0);
  expect(emailRequests, 'requests to the e-mail routes of wallet-api').toEqual([]);
}

/**
 * wallet-api of the pair `env` refuses its e-mail routes while GET /v1/wallet/config reports `emailPasswordLogin` off:
 * its WalletFeatureGuard answers 403 WalletFeatureDisabled before anything else while its switch `emailPasswordLogin`
 * or `passwordWallet` is off. That is the only off answer. A 503 EmailLoginNotConfigured means both switches are on but
 * the harness gave that wallet-api no secrets of the e-mail login, so its config reports the feature off although it is
 * switched on: a misconfiguration of the harness, which fails the case with that message. The answer is recorded on the
 * running case.
 */
export async function expectEmailRoutesRefused(env: BuildPair): Promise<void> {
  // The guard answers first; with both switches on, prelogin checks the secrets before it reads the body.
  const reply = await walletApiPost('/v1/wallet/email/prelogin', { email: 'e2e-off@example.com' }, env);
  const answer = { status: reply.status, code: (reply.body as { code?: string } | undefined)?.code };
  test.info().annotations.push({ type: 'wallet-api e-mail routes', description: `${answer.status} ${answer.code}` });
  expect(
    answer,
    answer.code === 'EmailLoginNotConfigured'
      ? `wallet-api of the ${env} pair has the e-mail login switched on but no secrets of it: set WALLET_EMAIL_LOOKUP_SECRET and WALLET_EMAIL_VERIFIER_SECRET for it in compose.yml`
      : 'the off answer of the e-mail routes',
  ).toEqual({ status: 403, code: 'WalletFeatureDisabled' });
}
