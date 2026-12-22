/**
 * The address sync of the passkey wallet against wallet-api with and without the spark family (DFXswiss/packages#388,
 * full-stack run 50473785685, shards 20 to 24). wallet-api stores a Spark address only with the proof that the device
 * holds its Spark identity key: a challenge of `POST /v1/wallet/spark/identity-challenge` (purpose `address`) and the
 * identity key's signature of its message in `PUT /v1/wallet/addresses`; without it, 400 `SparkIdentityProofRequired`.
 * Every case follows wallet-api's spark family as `GET /v1/wallet/config` reports it and never skips:
 * - on: the challenge is asked once for the account's own identity, every address upsert answers 200, and wallet-api
 *   holds the Spark address next to the Bitcoin one;
 * - off: no challenge is asked and no Spark address is sent or stored.
 * It runs on the DEV pair (wallet-api-dev, where the spark family is on) and the STG pair (wallet-api-stg) with a PRF
 * passkey, where the Bitcoin address is a mainnet one (no hosted Regtest), and with a password account on the isolated
 * loc build of DEV's profile (the password pair, fixtures/password-wallet.ts), the two paths that sync the addresses.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts.
 *
 * Not covered here: Spark sessions, receives and sends (no Spark wallet is funded in the harness), and the Spark
 * backend of a deployed server, which runs the Breez SDK on mainnet; wallet-sync-dev runs wallet-api's test-only
 * simulator (README, "Spark in DEV").
 */

import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt, type HostedEnv } from './fixtures/hosted-wallet';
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

/** Whether wallet-api of `env` has the spark family on, as the app reads it (`families` of GET /v1/wallet/config). */
async function sparkFamilyOn(env: WalletApiEnv | 'stg'): Promise<boolean> {
  let answer: { status: number; body: unknown };
  if (env === 'stg') {
    // wallet-api in STG, as passkey-transaction-confirmation.spec.ts reads it (compose.tests.yml).
    const response = await fetch(
      `${process.env.E2E_WALLET_API_STG_URL ?? 'http://wallet-api-stg:3000'}/v1/wallet/config`,
    );
    answer = { status: response.status, body: await response.json().catch(() => null) };
  } else {
    answer = await walletApiGet('/v1/wallet/config', env);
  }
  if (answer.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${answer.status}`);
  return (answer.body as { families?: Record<string, unknown> } | null)?.families?.spark === true;
}

/**
 * The address sync as wallet-api's spark family wants it, from the page's requests and answers, and with `accountId`
 * also from wallet-api's store (the harness reads the databases of wallet-api in loc and DEV; STG's only through its
 * answers).
 */
async function expectAddressSync(
  sync: ReturnType<typeof recordAddressSync>,
  env: WalletApiEnv | 'stg',
  accountId?: string,
): Promise<void> {
  const spark = await sparkFamilyOn(env);
  const dbEnv = env as WalletApiEnv;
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
    await setWalletApiReachable(true, 'dev');
  });

  for (const env of ['dev', 'stg'] as const satisfies readonly HostedEnv[]) {
    const { appHost } = HOSTED[env];

    test(`${env.toUpperCase()}: a new PRF wallet registers its addresses as wallet-api's spark family wants them`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await allowHostedNames(page);
      const sync = recordAddressSync(page);
      const device = await installPrfAuthenticator(page);

      await openWalletAt(page, `https://${appHost}`);
      await registerWallet(page, `E2E spark proof ${env}`);

      const accountId = env === 'dev' ? await accountOfDevice(device, env) : undefined;
      await expectAddressSync(sync, env, accountId);
      // The STG and DEV builds are Bitcoin mainnet, as deployed (no hosted Regtest): their Bitcoin address is a mainnet one.
      if (accountId) expect((await registeredAddresses(accountId, 'dev')).bitcoin).toMatch(/^bc1q[02-9ac-hj-np-z]+$/);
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
