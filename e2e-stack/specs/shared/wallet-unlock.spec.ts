/**
 * The session of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the
 * environment's own services: a reload of the page keeps the wallet open, and Sign out locks it, after which its
 * passkey opens it again.
 *
 * - The reload (switch walletReload) opens the wallet again with the secret it stored at wallet-api when it opened
 *   (POST /v1/wallet/session/reload-secret), without the passkey; the page is the same, so this is no new opening.
 *   Where wallet-api's feature sessionReloadSecret is off (its GET /v1/wallet/config; the test stack's `loc`
 *   wallet-api) a reload of the run's PRF wallet asks for the passkey, as designed: the test checks that sign-in and the
 *   desk, then is skipped with that reason. As
 *   the virtual passkey device answers by itself, the test also proves that the reload sent no
 *   POST /v1/wallet/authenticate/begin or /finish (the page's request events).
 * - Sign out ends the wallet's session at wallet-api (POST /v1/wallet/logout) and the DFX session it opened, and shows
 *   the login card; Log in asks the passkey of the run's wallet, which only this page's virtual passkey device holds,
 *   and wallet-api opens a new session (POST /v1/wallet/authenticate/begin and /finish). Both writes of the dev list by
 *   owner order of 2026-12-28 (docs/test-environments.md, "The DFX Web Wallet on dev"); the test leaves the wallet open
 *   on its desk as it found it.
 *
 * Its name sorts after the other files of the area Wallet but those that depend on more than wallet-api and come last
 * (`wallet-z-*.spec.ts`: the sale of wallet-z-sell.spec.ts, which depends on the DFX sign-in, and the total balance of
 * wallet-z-total.spec.ts), so a run that takes the files by name checks them before these two and a wallet lost here
 * takes only those last checks with it; the fixture skips every later test of the run's wallet where the wallet was
 * lost.
 *
 * Not covered: the idle lock after 15 minutes, one open wallet per browser across tabs, the offline view and a new
 * opening by address (each a ci-only case of passkey-wallet-lock.spec.ts, passkey-open.spec.ts and passkey-offline*.spec.ts).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route. What the tests plant: nothing.
 */

import type { Request, Response } from '@playwright/test';
import { expect, featureSwitch, test, walletApiFeature } from '../fixtures/environment';

test.describe('DFX Web Wallet: the session', () => {
  test(
    'a reload of the page keeps the wallet open on its desk',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Session' },
        { type: 'topic-label', description: 'Wallet stays open after a reload' },
      ],
    },
    async ({ runWallet, request }) => {
      test.skip(!featureSwitch('walletReload'), 'walletReload is off in this environment: a reload locks the wallet');
      // The run's wallet is a PRF wallet: a reload keeps it only with the reload secret, which the app asks for at every
      // sign-in and wallet-api hands out only while its feature sessionReloadSecret is on (CONTRIBUTING.md, "Reload of
      // the DFX Web Wallet"; off in the test stack's `loc` wallet-api, where a reload asks for the passkey by design).
      const kept = await walletApiFeature(request, 'sessionReloadSecret');
      const { page } = runWallet;
      // The virtual passkey device answers every request of the passkey by itself, so a desk after the reload could
      // also come from a new sign-in: the reload must ask wallet-api for none.
      const signIns: string[] = [];
      const watchSignIn = (request: Request): void => {
        const pathname = new URL(request.url()).pathname;
        if (/\/wallet\/authenticate\/(begin|finish)$/.test(pathname)) signIns.push(`${request.method()} ${pathname}`);
      };
      page.on('request', watchSignIn);
      try {
        await page.reload();
        await expect(page).toHaveURL(/\/wallet(\?|$)/);
        await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
      } finally {
        page.off('request', watchSignIn);
      }
      if (!kept) {
        // The designed behaviour without the secret: the reload asked for the passkey (the virtual device answered it)
        // and the wallet opened again; then the reason, as the function itself is not available here.
        expect(
          signIns.map((line) => line.replace(/ .*\/wallet\//, ' ')),
          'without the reload secret a reload asks for the passkey',
        ).toEqual(['POST authenticate/begin', 'POST authenticate/finish']);
        test.skip(
          true,
          "this environment's wallet-api has sessionReloadSecret off: a reload of a passkey wallet asks for the passkey again",
        );
      }
      expect(signIns, 'the reload signed in again instead of keeping the wallet open').toEqual([]);
    },
  );

  test(
    'Sign out locks the wallet and its passkey opens it again',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Session' },
        { type: 'topic-label', description: 'Wallet locks and opens again with its passkey' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      await page.getByRole('button', { name: 'Settings' }).click();
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      // The app signs out also where wallet-api refuses the logout: only its answers show that the session ended there.
      // Sign out sends the logout twice (passkey-guard.ts endWalletSession and passkey-reload.ts forgetOpenPasskey), and
      // wallet-api ends the session for one and answers the other 401 SessionInvalid, in either order. So every answer
      // is taken, from the click until the sign-out shows and every logout sent was answered, then once more after a
      // short pause for a late repeat.
      const answers: Promise<{ status: number; code: unknown }>[] = [];
      let sent = 0;
      let ended = 0;
      const isLogout = (request: Request): boolean =>
        request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/wallet/logout');
      const onRequest = (request: Request): void => {
        if (isLogout(request)) sent += 1;
      };
      const onResponse = (response: Response): void => {
        if (!isLogout(response.request())) return;
        ended += 1;
        answers.push(
          response
            .json()
            .catch(() => null)
            .then((body: unknown) => ({
              status: response.status(),
              code: (body as { code?: unknown } | null)?.code ?? null,
            })),
        );
      };
      const onFailed = (request: Request): void => {
        if (!isLogout(request)) return;
        ended += 1;
        answers.push(Promise.resolve({ status: 0, code: request.failure()?.errorText ?? 'no answer' }));
      };
      page.on('request', onRequest);
      page.on('response', onResponse);
      page.on('requestfailed', onFailed);
      try {
        await sheet.getByRole('button', { name: 'Sign out' }).click();
        await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({
          timeout: 30_000,
        });
        const settled = (): boolean => sent > 0 && ended === sent;
        await expect
          .poll(settled, { message: 'every POST /v1/wallet/logout was answered', timeout: 30_000 })
          .toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        await expect
          .poll(settled, { message: 'every POST /v1/wallet/logout was answered', timeout: 30_000 })
          .toBe(true);
      } finally {
        page.off('request', onRequest);
        page.off('response', onResponse);
        page.off('requestfailed', onFailed);
      }
      const seen = await Promise.all(answers);
      const named = seen.map(({ status, code }) => `${status} ${String(code)}`).join(', ');
      expect(
        seen.some(({ status }) => status >= 200 && status < 300),
        `no POST /v1/wallet/logout answered 2xx (answers: ${named})`,
      ).toBe(true);
      const others = seen.filter(({ status }) => status < 200 || status >= 300);
      expect(
        others.filter(({ status, code }) => !(status === 401 && code === 'SessionInvalid')),
        `a POST /v1/wallet/logout answered other than 2xx or a repeat's 401 SessionInvalid (answers: ${named})`,
      ).toEqual([]);
      // The defect shows only as a repeat refused after a logout that ended the session (both checked above).
      if (others.some(({ status, code }) => status === 401 && code === 'SessionInvalid')) {
        test.info().annotations.push({
          type: 'app defect',
          description:
            'Sign out ends the session twice (passkey-guard.ts endWalletSession and passkey-reload.ts forgetOpenPasskey/endSession); wallet-api answers the repeat 401 SessionInvalid',
        });
      }
      await expect(page.getByText('Log in with your passkey')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

      // The same passkey opens the same wallet again: its desk, as before the sign-out.
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60_000 });
      if (featureSwitch('walletGlassDesign')) {
        // The glass design welcomes the empty wallet of the run in place of the actions.
        const start = page.getByRole('region', { name: 'How would you like to start?' });
        await expect(start.getByRole('button', { name: /^Transfer to your wallet / })).toBeVisible({ timeout: 60_000 });
        return;
      }
      const actions = page.getByRole('navigation', { name: 'Actions' });
      await expect(actions.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
      await expect(actions.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    },
  );
});
