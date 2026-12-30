/**
 * The passkey wallet on the hosted relying parties of @dfx.swiss/wallet, end to end inside the harness:
 * - the app built for STG on https://stg-app.dfx.swiss and for DEV on https://dev-app.dfx.swiss, whose relying party
 *   is that host;
 * - the same builds on http://localhost (README, "Developing against STG"), whose relying party is `localhost`.
 * Each runs against wallet-api with that environment's relying parties and switches (ENVIRONMENT=loc with the test
 * profile of STG or DEV, DFXswiss/wallet-api#232: no hosted environment answers regtest; its own database and sync service)
 * behind that environment's front-api (front-api-stg, front-api-dev) on the hosted API name (stg.api.dfx.swiss,
 * dev.api.dfx.swiss), which forwards /v1/wallet/* to it. The hosted
 * names resolve to tls-edge in the sandbox network, over HTTPS with a certificate authority made for this run
 * (compose.yml, fixtures/hosted-wallet.ts); nothing reaches a real DFX host.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts. What happens after the unlock is
 * passkey-wallet.spec.ts, on the loc relying party.
 *
 * Covered per case: a new wallet is registered with a PRF passkey, the device stores it for the expected relying
 * party, wallet-api in that environment names that relying party and accepts the ceremonies, and after a reload the
 * same passkey logs in again and shows the same receive address, a Bitcoin mainnet one (no hosted Regtest). On localhost,
 * a cache the build kept under the
 * app-host key before it got its own key is moved there on the next start.
 *
 * Not covered here (docs/test-architecture.md, reality declaration "Hosted relying parties in the harness"): the
 * deployed hosts themselves (Cloudflare Pages, front-api and wallet-api of STG and DEV), and the production relying
 * party app.dfx.swiss.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  allowHostedNames,
  ceremonyAnswers,
  ensureLocalBuildPage,
  HOSTED,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
  recordCeremonies,
  type HostedEnv,
} from './fixtures/hosted-wallet';
import {
  backToDesk,
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  SIGN_IN,
  signOutWallet,
} from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** A Bitcoin mainnet address of no wallet of this harness, the destination of the Send case on a hosted build. */
const MAINNET_DESTINATION = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

/**
 * Registers a new wallet on `origin`, checks the relying party on the device and in wallet-api's answers, then
 * reloads and logs in with the same passkey.
 */
async function registerAndLogInAgain(page: Page, env: HostedEnv, origin: string, rpId: string): Promise<string> {
  const { apiHost } = HOSTED[env];
  await allowHostedNames(page);
  const answers = recordCeremonies(page);
  const device = await installPrfAuthenticator(page);

  await openWalletAt(page, origin);
  await registerWallet(page, `E2E ${env} ${rpId}`);

  // The device holds one passkey, made for the relying party of this page.
  const stored = await device.passkeys();
  expect(stored).toHaveLength(1);
  expect(stored[0].rpId).toBe(rpId);

  // wallet-api in this environment, reached on the hosted API name, named the same relying party and accepted
  // the registration.
  const [begin] = await ceremonyAnswers(answers, 'register/begin');
  expect(begin.url.origin).toBe(`https://${apiHost}`);
  expect(begin.status).toBe(200);
  expect((begin.body as { rpId?: unknown }).rpId).toBe(rpId);
  const [finish] = await ceremonyAnswers(answers, 'register/finish');
  expect(finish.url.origin).toBe(`https://${apiHost}`);
  expect(finish.status).toBe(200);

  // The STG and DEV builds are Bitcoin mainnet, as deployed (no hosted Regtest): a mainnet receive address, and no
  // Regtest anywhere on the page.
  const address = await openReceiveAddress(page, 'mainnet');
  await expect(page.getByText(/regtest/i)).toHaveCount(0);
  await backToDesk(page, 'Receive');

  // After "Use another passkey" a reload asks for the passkey; the same passkey opens the same wallet.
  await signOutWallet(page);
  await page.reload();
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
  await loginWallet(page);
  const [login] = await ceremonyAnswers(answers, 'authenticate/finish');
  expect(login.url.origin).toBe(`https://${apiHost}`);
  expect(login.status).toBe(200);
  expect(await openReceiveAddress(page, 'mainnet')).toBe(address);
  expect(await device.passkeys()).toHaveLength(1);

  // The wallet's credential cache sits under the relying party of the ceremonies; a STG or DEV build on localhost
  // gets a key of its own, apart from the loc app on the same address (wallet-client.ts).
  const cacheKey =
    rpId === 'localhost' ? `dfx.wallet.credentials.v1.${env}.localhost` : `dfx.wallet.credentials.v1.${rpId}`;
  const cache = await page.evaluate(() =>
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith('dfx.wallet.credentials.v1'))
      .map((key) => ({ key, entries: JSON.parse(window.localStorage.getItem(key) ?? '[]') as { rpId?: string }[] })),
  );
  expect(cache.map(({ key }) => key)).toEqual([cacheKey]);
  expect(cache[0].entries.length).toBeGreaterThan(0);
  expect(cache[0].entries.every((entry) => entry.rpId === rpId)).toBe(true);
  return address;
}

/** The credential-cache values on the page, by key. */
async function cacheValues(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() =>
    Object.fromEntries(
      Object.keys(window.localStorage)
        .filter((key) => key.startsWith('dfx.wallet.credentials.v1'))
        .map((key) => [key, window.localStorage.getItem(key) ?? '']),
    ),
  );
}

test.describe('Passkey wallet on the hosted relying parties', () => {
  // The outage case of passkey-portfolio.spec.ts switches wallet-link-dev off; one that timed out may not have reached
  // its finally, so every case starts with wallet-api in DEV reachable behind front-api-dev.
  test.beforeEach(async () => {
    await setWalletApiReachable(true, 'dev');
  });

  for (const env of ['stg', 'dev'] as const) {
    const { appHost, apiHost, localPort } = HOSTED[env];

    test(`${env.toUpperCase()}: on https://${appHost} the passkey is made for ${appHost} and logs in again`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await registerAndLogInAgain(page, env, `https://${appHost}`, appHost);
    });

    test(`${env.toUpperCase()}: the build on http://localhost:${localPort} uses the relying party localhost against ${apiHost}`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      const origin = await ensureLocalBuildPage(env);
      await registerAndLogInAgain(page, env, origin, 'localhost');
    });

    test(`${env.toUpperCase()}: the build is Bitcoin mainnet, and with no mainnet chain in the sandbox Send opens without fee estimates`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      // Owner decision of 2026-12-20, no hosted Regtest: the STG and DEV builds run Bitcoin mainnet (DFXswiss/packages#393).
      // No chain of this sandbox serves mainnet, so wallet-api has no mainnet fee estimates (503 FeeEstimatesUnavailable)
      // and the amount step of Send says so. In the glass design the review says it, which needs a balance
      // (src/__tests__/passkey-send-glass.test.tsx); here its form opens and works without the estimates. The onchain
      // cases run on the isolated loc builds (compose.yml frontend-locdev, frontend-locstg) instead.
      const origin = await ensureLocalBuildPage(env);
      await registerAndLogInAgain(page, env, origin, 'localhost');
      await backToDesk(page, 'Receive');
      const fees = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/fees'));
      const amount = await openSendAmount(page, MAINNET_DESTINATION, env);
      if (glassOn()) {
        expect((await fees).status()).toBe(503);
        // The form took the address over (openSendAmount) and judges the amount against the empty wallet.
        const typed = amount.getByRole('textbox', { name: /^Amount \(/ });
        await typed.fill('1');
        await expect(typed).toHaveValue('1');
        await expect(amount.getByTestId('passkey-send-amount-note')).toHaveText(
          /^(You have no balance yet|You don't have that much available)$/,
        );
      } else {
        await expect(amount.getByText('Fee estimates are not available.')).toBeVisible({ timeout: 30_000 });
      }
      await expect(page.getByText(/regtest/i)).toHaveCount(0);
    });

    test(`${env.toUpperCase()}: the build on http://localhost:${localPort} moves the cache it kept under the ${appHost} key`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      const origin = await ensureLocalBuildPage(env);
      const address = await registerAndLogInAgain(page, env, origin, 'localhost');
      // The next start must ask for the passkey, not open the session this browser kept. registerAndLogInAgain ends on
      // the Receive page, which has no Settings; the desk has.
      await backToDesk(page, 'Receive');
      await signOutWallet(page);

      // The state a build of the previous app version left: the SDK's own cache entries under the app-host key.
      const ownKey = `dfx.wallet.credentials.v1.${env}.localhost`;
      const appHostKey = `dfx.wallet.credentials.v1.${appHost}`;
      const written = (await cacheValues(page))[ownKey];
      await page.evaluate(
        ([from, to]) => {
          window.localStorage.setItem(to, window.localStorage.getItem(from) ?? '');
          window.localStorage.removeItem(from);
        },
        [ownKey, appHostKey],
      );
      expect(await cacheValues(page)).toEqual({ [appHostKey]: written });

      // The next start moves them to the build's own key; the same passkey still opens the same wallet.
      await openWalletAt(page, origin);
      await loginWallet(page);
      expect(await openReceiveAddress(page, 'mainnet')).toBe(address);
      const after = await cacheValues(page);
      expect(Object.keys(after)).toEqual([ownKey]);
      const ids = (raw: string) => (JSON.parse(raw) as { credentialId: string }[]).map((entry) => entry.credentialId);
      expect(ids(after[ownKey])).toEqual(expect.arrayContaining(ids(written)));
    });
  }
});
