/**
 * The Safe (/safe) in the harness. Its order forms need an API that mounts the custody routes (feature flag `custody`)
 * and accepts the token of a custody user (feature flag `custodyWalletLogin` with the process CustodyWalletLogin); the
 * flags are the API's (DFXswiss/backend, src/config/environments/). A case asks the API first and is skipped with the
 * reason it gave.
 */

import { expect, test } from '@playwright/test';
import { apiGet, apiPost } from './api-client';
import { queryOne, queryRows, waitForRow } from './db';
import { createUser, trackRow } from './factories';

/** Whether the API mounts the custody routes (GET /v1/custody/account answers 404 otherwise), recorded on the case. */
export async function custodyRoutesMounted(jwt: string): Promise<boolean> {
  let status = 0;
  await apiGet('custody/account', { jwt, expectOk: false, onStatus: (s) => (status = s) });
  const isMounted = status !== 404;
  test.info().annotations.push({ type: 'switch', description: `dfx-api:custody=${isMounted ? 'on' : 'off'}` });
  return isMounted;
}

/**
 * The reason the order forms of the Safe cannot reach the API, or undefined when they can. Read on the path the
 * Safe itself takes: the list of custody accounts with the customer's token (404: the routes are not mounted),
 * then a probe account at KYC level 50 creates its custody user as the Safe does (POST /v1/custody), and that
 * user's token is sent to the route of the order forms without an order (POST /v1/custody/order): the API checks
 * the token before the body, so 401 says that it refuses the token and 400 that it accepted it and refused the
 * empty order. Any other answer fails the case with what the API said.
 */
export async function safeUnavailableReason(jwt: string, probeTag: string): Promise<string | undefined> {
  if (!(await custodyRoutesMounted(jwt)))
    return (
      'the API mounts no custody routes (GET /v1/custody/account answers 404): its feature flag `custody` is off ' +
      '(DFXswiss/backend, src/config/environments/), so the Safe has no order forms'
    );

  const probe = await createUser({
    tag: probeTag,
    country: 'CH',
    kycLevel: 50,
    completePersonalData: true,
    language: 'EN',
  });
  // The API gives a custody user the ref code after the highest one and answers 500 while no user has one
  // (UserRepository.getNextRef), as in a fresh stack, where the factories set the KYC level without a ref code.
  await queryRows(
    `UPDATE "user" SET ref = '000-100'
     WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM "user" WHERE ref ~ '^[0-9]{3}-[0-9]{3}$')`,
    [probe.userId],
  );
  let status = 0;
  const signUp = await apiPost<{ accessToken?: string }>(
    'custody',
    { addressType: 'EVM' },
    { jwt: probe.jwt, onStatus: (s) => (status = s) },
  );
  // without a token the next request would be refused with 401 as well, which is no reason to skip a case
  expect(status, 'POST /v1/custody creates the custody user').toBe(201);
  const accessToken = signUp.accessToken ?? '';
  expect(accessToken, 'POST /v1/custody answers with the token of the custody user').not.toBe('');
  const order = await apiPost<unknown>(
    'custody/order',
    {},
    { jwt: accessToken, expectOk: false, onStatus: (s) => (status = s) },
  );
  if (status === 401)
    return (
      'the API refuses the token of a custody user (POST /v1/custody/order answers 401): its feature flag ' +
      '`custodyWalletLogin` is off (DFXswiss/backend, src/config/environments/) or the process CustodyWalletLogin ' +
      'is off (`!CustodyWalletLogin` is missing in DISABLED_PROCESSES of the api service, e2e-stack/compose.yml), ' +
      'so the Safe cannot send an order'
    );
  expect(status, `POST /v1/custody/order with the custody token and no order: ${JSON.stringify(order)}`).toBe(400);
  return undefined;
}

/** The custody user of an account, which the Safe creates when the page opens. */
export async function custodyUserId(userDataId: number): Promise<number> {
  const custodyUser = await waitForRow<{ id: number }>(
    `SELECT id FROM "user" WHERE "userDataId" = $1 AND role = 'Custody'`,
    [userDataId],
    30000,
  );
  return custodyUser.id;
}

/**
 * Starting state of a Safe that holds 500 ZCHF, for the custody user of the account. The API takes the funds an
 * order may spend from the completed orders of the user (CustodyOrderService.isCoveredByBalance: completed inputs
 * minus completed and reserved outputs of the asset) and refuses an order they do not cover before it asks the
 * quote; the portfolio the Safe shows comes from custody_balance, which the API writes as the same sum whenever an
 * order completes (CustodyService.recomputeCustodyBalance). So both rows are written, as a completed deposit leaves
 * them: a custody order of the type Deposit, Completed with its value date, with the asset and amount received
 * (the input side; a deposit has no output side) and the custody user, and the balance row of that sum. The order
 * names no custody account, route or transaction request: the readers of the funds, the balance, the value history
 * and the order history take none of them from a completed deposit.
 */
export async function fundSafe(userDataId: number): Promise<void> {
  const userId = await custodyUserId(userDataId);
  // the asset the API books ZCHF of the Safe on: the one on its custody chain
  const zchf = await queryOne<{ id: number }>(
    `SELECT id FROM asset WHERE name = 'ZCHF' AND blockchain = 'Ethereum' AND sellable`,
  );
  if (!zchf) throw new Error('fundSafe: no sellable asset ZCHF on Ethereum');
  const [deposit] = await queryRows<{ id: number }>(
    `INSERT INTO custody_order
       (type, status, "completedAt", "inputAmount", "inputAssetId", "userId", created, updated)
     VALUES ('Deposit', 'Completed', NOW(), 500, $2, $1, NOW(), NOW()) RETURNING id`,
    [userId, zchf.id],
  );
  trackRow('custody_order', deposit.id);
  const [balance] = await queryRows<{ id: number }>(
    `INSERT INTO custody_balance (balance, "userId", "assetId", created, updated)
     VALUES (500, $1, $2, NOW(), NOW()) RETURNING id`,
    [userId, zchf.id],
  );
  trackRow('custody_balance', balance.id);
  // the funds the API will check the order against
  const funds = await queryOne<{ available: string }>(
    `SELECT COALESCE(SUM("inputAmount"), 0) AS available FROM custody_order
     WHERE "userId" = $1 AND "inputAssetId" = $2 AND status = 'Completed'`,
    [userId, zchf.id],
  );
  expect(Number(funds?.available)).toBe(500);
}
