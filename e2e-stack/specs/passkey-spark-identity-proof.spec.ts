/**
 * The address sync of the passkey wallet against wallet-api with and without the spark family (DFXswiss/packages#388,
 * full-stack run 50473785685, shards 20 to 24). wallet-api stores a Spark address only with the proof that the device
 * holds its Spark identity key: a challenge of `POST /v1/wallet/spark/identity-challenge` (purpose `address`) and the
 * identity key's signature of its message in `PUT /v1/wallet/addresses`; without it, 400 `SparkIdentityProofRequired`.
 * Every case follows wallet-api's spark family as `GET /v1/wallet/config` reports it, records its position on the case
 * (`wallet-api:sparkFamily=on|off`, scripts/switch-report.mjs) and never skips:
 * - on: the challenge is asked once for the account's own identity, every address upsert answers 200, and wallet-api
 *   holds the Spark address next to the Bitcoin one;
 * - off: no challenge is asked and no Spark address is sent or stored.
 * It runs with a PRF passkey on the DEV and on the STG pair in both switch sets (fixtures/hosted-wallet.ts, HOSTED),
 * where the Bitcoin address is a mainnet one (no hosted Regtest), and with a password account on the isolated loc build
 * of the profile that belongs to the switch set of the run (the password pair, PASSWORD_ENV, featureLocPair), the two
 * paths that sync the addresses. The password account follows the password wallet on both sides (passwordWalletOn): while it is off the
 * case proves that a passkey without PRF holds no wallet and ends.
 * A second group (Review 2 of #2296, defect 2), the PRF case on the DEV pair in both switch sets (only DEV runs the Spark
 * simulator) and the password case on the password pair: the page itself answers the challenge request with a challenge
 * for a foreign identity (failure injection inside the browser, wallet-api is not changed). While the spark family of
 * the case's wallet-api is on, a PRF account and a password account both open, the failure shows, nothing is signed or
 * stored for Spark, and after the injection ends the next sign-in stores the Spark address with its proof (recovery).
 * While it is off, the wallet opens without asking for a challenge at all, so the injection is never reached, and no
 * Spark address is sent or stored.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts.
 *
 * Not covered here: Spark sessions, receives and sends (no Spark wallet is funded in the harness), and the Spark
 * backend of a deployed server, which runs the Breez SDK on mainnet; wallet-sync-dev runs wallet-api's test-only
 * simulator (README, "Spark in DEV").
 */

import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { SWITCH_ANNOTATION } from './fixtures/feature-switches';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  registerWallet,
  signOutWallet,
} from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  loginWithPassword,
  openPasswordDevice,
  PASSWORD,
  PASSWORD_ENV,
  passwordWalletOn,
  registerPasswordWallet,
  setKeepUnlocked,
  signOut,
  startPasswordRegistration,
  submitNewPassword,
} from './fixtures/password-wallet';
import { registeredAddresses, setWalletApiReachable, walletApiGet, type WalletApiEnv } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

type AddressAnswer = { status: number; chain?: string; code?: string; proof: boolean };
type ChallengeAnswer = { status: number; purpose?: string; identityPublicKey?: string };

/** Records the page's address upserts and identity challenges with wallet-api's answers, in order. */
function recordAddressSync(page: Page): { addresses: AddressAnswer[]; challenges: ChallengeAnswer[] } {
  const addresses: AddressAnswer[] = [];
  const challenges: ChallengeAnswer[] = [];
  page.on('response', (response: Response) => {
    const url = new URL(response.url());
    const request = response.request();
    if (url.pathname === '/v1/wallet/addresses' && request.method() === 'PUT') {
      const sent = (request.postDataJSON() ?? {}) as { chain?: string; challenge?: unknown; signature?: unknown };
      void response
        .json()
        .catch(() => undefined)
        .then((body: { code?: string } | undefined) =>
          addresses.push({
            status: response.status(),
            chain: sent.chain,
            code: body?.code,
            proof: typeof sent.challenge === 'string' && typeof sent.signature === 'string',
          }),
        );
    }
    if (url.pathname === '/v1/wallet/spark/identity-challenge') {
      void response
        .json()
        .catch(() => undefined)
        .then((body: { purpose?: string; identityPublicKey?: string } | undefined) =>
          challenges.push({
            status: response.status(),
            purpose: body?.purpose,
            identityPublicKey: body?.identityPublicKey,
          }),
        );
    }
  });
  return { addresses, challenges };
}

/**
 * The hosted build and wallet-api pairs of the PRF case, both in either switch set; which families a pair's wallet-api
 * has on is read at runtime, never assumed.
 */
const HOSTED_ENVS = ['dev', 'stg'] as const;

/**
 * Whether wallet-api of `env` has the spark family on, as the app reads it (`families` of GET /v1/wallet/config),
 * recorded on the running case as `wallet-api:sparkFamily=on|off`.
 */
async function sparkFamilyOn(env: WalletApiEnv): Promise<boolean> {
  const answer = await walletApiGet('/v1/wallet/config', env);
  if (answer.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${answer.status}`);
  const on = (answer.body as { families?: Record<string, unknown> } | null)?.families?.spark === true;
  test.info().annotations.push({ type: SWITCH_ANNOTATION, description: `wallet-api:sparkFamily=${on ? 'on' : 'off'}` });
  return on;
}

/**
 * The address sync as wallet-api's spark family wants it, from the page's requests and answers, and with `accountId`
 * also from wallet-api's store (the harness reads the databases of wallet-api in loc, DEV and STG).
 */
async function expectAddressSync(
  sync: ReturnType<typeof recordAddressSync>,
  env: WalletApiEnv,
  accountId?: string,
): Promise<void> {
  const spark = await sparkFamilyOn(env);
  const dbEnv = env;
  // The Bitcoin address is stored with every family set: the sync has run.
  await expect
    .poll(() => sync.addresses.filter((answer) => answer.chain === 'bitcoin').length, { timeout: 30_000 })
    .toBe(1);
  if (accountId) {
    await expect.poll(() => registeredAddresses(accountId, dbEnv), { timeout: 30_000 }).toHaveProperty('bitcoin');
  }
  // No upsert was refused, least of all for want of a proof (the failure of run 50473785685).
  expect(sync.addresses.filter((answer) => answer.status !== 200)).toEqual([]);
  expect(sync.addresses.map((answer) => answer.code)).not.toContain('SparkIdentityProofRequired');

  if (spark) {
    await expect.poll(() => sync.addresses.filter((answer) => answer.chain === 'spark').length).toBe(1);
    // Only the Spark address carries a proof, and wallet-api took it.
    expect(sync.addresses.filter((answer) => answer.proof).map((answer) => answer.chain)).toEqual(['spark']);
    expect(sync.addresses.find((answer) => answer.chain === 'spark')?.status).toBe(200);
    // One challenge of the address proof; the Spark device session asks challenges of its own (purpose `session`).
    const proofs = sync.challenges.filter((answer) => answer.purpose === 'address');
    expect(proofs).toHaveLength(1);
    expect(proofs[0]).toMatchObject({ status: 201, purpose: 'address' });
    expect(proofs[0].identityPublicKey).toMatch(/^0[23][0-9a-f]{64}$/);
    if (accountId) {
      await expect.poll(() => registeredAddresses(accountId, dbEnv), { timeout: 30_000 }).toHaveProperty('spark');
      expect((await registeredAddresses(accountId, dbEnv)).spark).toMatch(/^spark1[02-9ac-hj-np-z]+$/);
    }
  } else {
    expect(sync.challenges).toEqual([]);
    expect(sync.addresses.map((answer) => answer.chain)).not.toContain('spark');
    expect(sync.addresses.filter((answer) => answer.proof)).toEqual([]);
    if (accountId) expect(await registeredAddresses(accountId, dbEnv)).not.toHaveProperty('spark');
  }
}

test.describe('Passkey wallet: the Spark address is stored with the proof of its identity', () => {
  test.beforeEach(async () => {
    for (const env of HOSTED_ENVS) await setWalletApiReachable(true, env);
  });

  for (const env of HOSTED_ENVS) {
    test(`${env.toUpperCase()}: a new PRF wallet registers its addresses as wallet-api's spark family wants them`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await allowHostedNames(page);
      const sync = recordAddressSync(page);
      const device = await installPrfAuthenticator(page);

      await openWalletAt(page, `https://${HOSTED[env].appHost}`);
      await registerWallet(page, `E2E spark proof ${env}`);

      const accountId = await accountOfDevice(device, env);
      await expectAddressSync(sync, env, accountId);
      // The STG and DEV builds are Bitcoin mainnet, as deployed (no hosted Regtest): their Bitcoin address is a mainnet
      // one.
      expect((await registeredAddresses(accountId, env)).bitcoin).toMatch(/^bc1q[02-9ac-hj-np-z]+$/);
    });
  }

  test(`${PASSWORD_ENV.toUpperCase()}: a new password account registers its addresses as wallet-api's spark family wants them`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // The password account follows its switches (passwordWallet of the app and of wallet-api); off, it is unreachable.
    if (!(await passwordWalletOn(page))) return;
    const sync = recordAddressSync(page);

    const { accountId } = await registerPasswordWallet(page, 'E2E spark proof password');

    await expectAddressSync(sync, PASSWORD_ENV, accountId);
  });
});

/**
 * A Spark identity proof that fails after the seed check (Review 2 of #2296, defect 2): the page's request for a
 * challenge is answered, inside the browser only, with a challenge for an identity that is not the device's. The
 * package refuses to sign it (`spark-identity-challenge-invalid`) and sends no Spark address. A PRF account and a
 * password account both open their wallet with the Bitcoin address stored, the desk shows the failure of its own sync
 * again, and nothing is signed for the foreign identity. Once the answers are wallet-api's again, the next sign-in
 * stores the Spark address with its proof. The PRF case runs on the DEV pair in both switch sets (only DEV runs the
 * Spark simulator) and the password case on the password pair (PASSWORD_ENV, featureLocPair). Each follows the spark
 * family of its wallet-api (sparkFamilyOn) and, the password case, the password wallet (passwordWalletOn): while the
 * family is off it proves that the wallet opens without asking for a challenge, so the injection is never reached,
 * and that no Spark address is sent or stored (expectAddressSync), and ends.
 */
test.describe('Passkey wallet: a failed Spark identity proof after the seed check opens the wallet of either account', () => {
  const FALLBACK = 'Something went wrong. Your bitcoin is safe. Please try again.';
  const FOREIGN_IDENTITY = `02${'11'.repeat(32)}`;

  /**
   * Answers every challenge request of the page with a challenge for FOREIGN_IDENTITY until the returned stop runs.
   * Register it after allowHostedNames: a route added later is asked first, and allowHostedNames continues every
   * request to the hosted names, so an earlier refusal would never be asked.
   */
  async function refuseOwnIdentity(page: Page): Promise<{ asked: () => number; stop: () => Promise<void> }> {
    let asked = 0;
    const pattern = '**/v1/wallet/spark/identity-challenge';
    await page.route(pattern, async (route) => {
      asked += 1;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          purpose: 'address',
          identityPublicKey: FOREIGN_IDENTITY,
          challenge: 'ab'.repeat(32),
          message: `DFX wallet: prove Spark identity\npurpose: address\naccount: injected\nidentity: ${FOREIGN_IDENTITY}\nchallenge: ${'ab'.repeat(32)}`,
          expiresAt: new Date(Date.now() + 120_000).toISOString(),
        }),
      });
    });
    return { asked: () => asked, stop: () => page.unroute(pattern) };
  }

  /**
   * Starts waiting for the desk's message of its failed sync before the wallet opens: the message shows for 4 s
   * (TOAST_DURATION_MS of passkey-desk.tsx), so a check that starts after the desk and the database reads could miss it.
   */
  function failureShown(page: Page): Promise<void> {
    return page.getByRole('status').filter({ hasText: FALLBACK }).waitFor({ state: 'visible', timeout: 120_000 });
  }

  async function expectOpenedWithoutSpark(
    shown: Promise<void>,
    sync: ReturnType<typeof recordAddressSync>,
    accountId: string,
    asked: () => number,
    env: WalletApiEnv,
  ): Promise<void> {
    // The desk is open (the caller waited for it), the failure was on the screen, and no Spark address was sent.
    await shown;
    expect(asked()).toBeGreaterThan(0);
    await expect.poll(() => registeredAddresses(accountId, env), { timeout: 30_000 }).toHaveProperty('bitcoin');
    expect(sync.addresses.map((answer) => answer.chain)).not.toContain('spark');
    expect(sync.addresses.filter((answer) => answer.proof)).toEqual([]);
    expect(await registeredAddresses(accountId, env)).not.toHaveProperty('spark');
  }

  async function expectSparkStored(
    sync: ReturnType<typeof recordAddressSync>,
    accountId: string,
    env: WalletApiEnv,
  ): Promise<void> {
    await expect.poll(() => registeredAddresses(accountId, env), { timeout: 30_000 }).toHaveProperty('spark');
    expect((await registeredAddresses(accountId, env)).spark).toMatch(/^spark1[02-9ac-hj-np-z]+$/);
    expect(sync.addresses.filter((answer) => answer.chain === 'spark').map((answer) => answer.status)).toEqual([200]);
    // One challenge of the address proof; the Spark device session asks challenges of its own (purpose `session`).
    expect(sync.challenges.filter((answer) => answer.purpose === 'address').map((answer) => answer.status)).toEqual([
      201,
    ]);
  }

  test.beforeEach(async () => {
    await setWalletApiReachable(true, 'dev');
  });

  test('DEV: a PRF wallet opens and stores its Spark address at the next sign-in', async ({ page }) => {
    test.setTimeout(240_000);
    const spark = await sparkFamilyOn('dev');
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    const refusal = await refuseOwnIdentity(page);
    const failing = recordAddressSync(page);

    await openWalletAt(page, `https://${HOSTED.dev.appHost}`);
    if (!spark) {
      // The spark family off: the wallet opens without asking for a challenge, so the injection is never reached.
      await registerWallet(page, 'E2E spark proof refused PRF');
      const accountId = await accountOfDevice(device, 'dev');
      await expectAddressSync(failing, 'dev', accountId);
      expect(refusal.asked(), 'no challenge is asked while the spark family is off').toBe(0);
      return;
    }
    const shown = failureShown(page);
    await registerWallet(page, 'E2E spark proof refused PRF');
    const accountId = await accountOfDevice(device, 'dev');
    await expectOpenedWithoutSpark(shown, failing, accountId, refusal.asked, 'dev');

    await refusal.stop();
    await signOutWallet(page);
    const recovered = recordAddressSync(page);
    await loginWallet(page);
    await expectSparkStored(recovered, accountId, 'dev');
  });

  test(`${PASSWORD_ENV.toUpperCase()}: a password wallet opens and stores its Spark address at the next sign-in`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // The password account follows its switches (passwordWallet of the app and of wallet-api); off, it is unreachable.
    if (!(await passwordWalletOn(page))) return;
    const spark = await sparkFamilyOn(PASSWORD_ENV);
    // registerPasswordWallet in its steps, so the refusal is added after the route of the hosted names.
    const { device } = await openPasswordDevice(page);
    const refusal = await refuseOwnIdentity(page);
    const failing = recordAddressSync(page);

    await startPasswordRegistration(page, 'E2E spark proof refused password');
    await setKeepUnlocked(page, false);
    if (!spark) {
      // The spark family off: the wallet opens without asking for a challenge, so the injection is never reached.
      await submitNewPassword(page, PASSWORD);
      await expectDesk(page);
      const accountId = await accountOfDevice(device);
      await expectAddressSync(failing, PASSWORD_ENV, accountId);
      expect(refusal.asked(), 'no challenge is asked while the spark family is off').toBe(0);
      return;
    }
    const shown = failureShown(page);
    await submitNewPassword(page, PASSWORD);
    // Before the fix the password step stayed on the screen: the ring was wiped and the wallet locked.
    await expectDesk(page);
    const accountId = await accountOfDevice(device);
    await expectOpenedWithoutSpark(shown, failing, accountId, refusal.asked, PASSWORD_ENV);

    await refusal.stop();
    await signOut(page);
    const recovered = recordAddressSync(page);
    await loginWithPassword(page);
    await expectSparkStored(recovered, accountId, PASSWORD_ENV);
  });
});
