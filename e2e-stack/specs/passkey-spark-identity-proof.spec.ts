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
 * It runs on the build and wallet-api pair featurePair() picks from the switch set of the run (fixtures/hosted-wallet.ts:
 * the DEV pair with the set `test`, where wallet-api-dev has the spark family on; the STG pair with `prd`) with a PRF
 * passkey, where the Bitcoin address is a mainnet one (no hosted Regtest), and with a password account on the isolated
 * loc build of the same profile (the password pair, PASSWORD_ENV, featureLocPair), the two paths that sync the
 * addresses. The password account follows the password wallet on both sides (passwordWalletOn): while it is off the
 * case proves that a passkey without PRF holds no wallet and ends.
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
import { allowHostedNames, featurePair, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { installPrfAuthenticator, registerWallet } from './fixtures/passkey-wallet';
import { accountOfDevice, PASSWORD_ENV, passwordWalletOn, registerPasswordWallet } from './fixtures/password-wallet';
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
 * The build and wallet-api pair of these cases: featurePair() picks it from the switch set of the run; which families
 * its wallet-api has on is read at runtime, never assumed.
 */
const ENV = featurePair();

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
    expect(sync.challenges).toHaveLength(1);
    expect(sync.challenges[0]).toMatchObject({ status: 201, purpose: 'address' });
    expect(sync.challenges[0].identityPublicKey).toMatch(/^0[23][0-9a-f]{64}$/);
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
    await setWalletApiReachable(true, ENV);
  });

  test(`${ENV.toUpperCase()}: a new PRF wallet registers its addresses as wallet-api's spark family wants them`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await allowHostedNames(page);
    const sync = recordAddressSync(page);
    const device = await installPrfAuthenticator(page);

    await openWalletAt(page, `https://${HOSTED[ENV].appHost}`);
    await registerWallet(page, `E2E spark proof ${ENV}`);

    const accountId = await accountOfDevice(device, ENV);
    await expectAddressSync(sync, ENV, accountId);
    // The STG and DEV builds are Bitcoin mainnet, as deployed (no hosted Regtest): their Bitcoin address is a mainnet one.
    expect((await registeredAddresses(accountId, ENV)).bitcoin).toMatch(/^bc1q[02-9ac-hj-np-z]+$/);
  });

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
