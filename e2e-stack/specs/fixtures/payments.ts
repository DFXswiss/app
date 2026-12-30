/**
 * The payment chain of specs/buy-payment-chain.spec.ts and specs/sell-payment-chain.spec.ts: api-payments, the DFX API of its own on its own database
 * db-payments, and front-api-payments in front of it (compose.yml). Nothing here touches the api service or `db`, and
 * nothing of the other fixtures (factories.ts, db.ts, auth.ts) touches db-payments, so the jobs that run on api-payments
 * never see a row another spec inserted, and the SQL of the other specs never meets a running job.
 *
 * What may be written with SQL here is the starting state of a case only (customer, KYC level, limits, personal data,
 * approved sender IBAN, the country of its sign-ins; the Admin test account of the bank stand-in's routes), before the external payment is fed in;
 * afterwards the helpers only read. Each starting state is listed in the reality declaration of
 * docs/test-architecture.md ("The payment chain ...").
 */
import { randomBytes } from 'node:crypto';
import { Client, type ClientConfig } from 'pg';
import type { Page, Route } from '@playwright/test';
import { ethers } from 'ethers';
import { regtestP2wpkhAddress } from './bip84';
import { deterministicHardwareKey, tokenClaims } from './hardware-key-proof';
import { SATS_PER_BTC } from './regtest';
import { syntheticSwissIban } from './test-data';

/** api-payments, for the sign-in and the API calls of the customer and the bank stand-in's routes. */
export const PAYMENTS_API_URL = process.env.E2E_PAYMENTS_API_URL ?? 'http://api-payments:3000';
/** front-api-payments, the API entry of the page of the payment cases. */
export const PAYMENTS_FRONT_API_URL = process.env.E2E_PAYMENTS_FRONT_API_URL ?? 'http://front-api-payments:3000';
/** The API base the app bundle calls (images/frontend/Dockerfile, REACT_APP_API_URL). */
const PAGE_API_ORIGIN = 'http://localhost:3000';

// ---------------------------------------------------------------------------
// db-payments
// ---------------------------------------------------------------------------

function paymentsDbConfig(): ClientConfig {
  return {
    host: process.env.E2E_PAYMENTS_PG_HOST ?? 'sql-dfx-api-loc-payments',
    port: Number(process.env.E2E_PG_PORT ?? '5432'),
    user: process.env.E2E_PG_USER ?? 'sa',
    password: process.env.E2E_PG_PASSWORD ?? 'LocalDev2026',
    database: process.env.E2E_PG_DATABASE ?? 'dfx',
    ssl: false as const,
  };
}

/** A short-lived client of db-payments, closed in `finally`. */
export async function withPaymentsDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client(paymentsDbConfig());
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function paymentsRows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> {
  return withPaymentsDb(async (client) => (await client.query(sql, params)).rows as T[]);
}

export async function paymentsRow<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T | undefined> {
  return (await paymentsRows<T>(sql, params))[0];
}

// ---------------------------------------------------------------------------
// Waiting for an observable state
// ---------------------------------------------------------------------------

export interface WaitOptions {
  /** What is awaited, for the error message. */
  what: string;
  timeoutMs: number;
  /** Time between two reads; a poll interval, not a wait for the state itself. */
  intervalMs?: number;
  /**
   * Called once when the wait times out, before it throws: a read-only account of the state (the payment chain's
   * dumps, fixtures/payment-chain.ts). Its text is appended to the error; a failure of its own is appended instead and
   * never replaces the timeout.
   */
  onTimeout?: () => Promise<string>;
}

/**
 * Reads `read` until `accept` holds for its value, or throws after `timeoutMs` with the last value read. The only way
 * these cases wait: on a state the API or the chain shows, never for a fixed time.
 */
export async function waitForState<T>(
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  { what, timeoutMs, intervalMs = 1000, onTimeout }: WaitOptions,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let lastError: unknown;
  for (;;) {
    try {
      last = await read();
      lastError = undefined;
      if (accept(last)) return last;
    } catch (e) {
      lastError = e;
    }
    if (Date.now() >= deadline) {
      const seen = lastError ? `last error: ${String(lastError)}` : `last value: ${JSON.stringify(last)}`;
      const state = onTimeout
        ? await onTimeout().catch(
            (e: unknown) => `(the state dump failed: ${e instanceof Error ? e.message : String(e)})`,
          )
        : undefined;
      throw new Error(`waitForState: ${what} not reached within ${timeoutMs} ms (${seen})${state ? `\n${state}` : ''}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Polls a row of db-payments until `accept` holds for it. */
export async function waitForPaymentsRow<T>(
  sql: string,
  params: unknown[],
  accept: (row: T) => boolean,
  options: WaitOptions,
): Promise<T> {
  const row = await waitForState(
    () => paymentsRow<T>(sql, params),
    (r) => r !== undefined && accept(r),
    options,
  );
  return row as T;
}

// ---------------------------------------------------------------------------
// The customer: a regtest key of its own, signed in at api-payments
// ---------------------------------------------------------------------------

export interface RegtestCustomerKey {
  privateKey: string;
  /** The customer's regtest P2WPKH address (bcrt1q...): its DFX login and the receiving address of its buy. */
  address: string;
}

/** A new random key of a customer of one case, made in the test, never stored. */
export function newRegtestCustomerKey(): RegtestCustomerKey {
  const privateKey = ethers.utils.hexlify(randomBytes(32));
  return { privateKey, address: regtestP2wpkhAddress(ethers.utils.computePublicKey(privateKey, true)) };
}

function varint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  throw new Error('message too long');
}

/**
 * The Bitcoin signed-message signature of `message` with the key of a native segwit (P2WPKH) address, in the compact
 * form of BIP-137 (header 39 + recovery id), base64. The API verifies it for a bcrt1 address (backend
 * crypto.service.ts, verifyBitcoinBased, network regtest). Computed here independently of the app.
 */
export function signBitcoinMessage(message: string, privateKey: string): string {
  const prefix = ethers.utils.toUtf8Bytes('Bitcoin Signed Message:\n');
  const body = ethers.utils.toUtf8Bytes(message);
  const data = ethers.utils.concat([varint(prefix.length), prefix, varint(body.length), body]);
  const digest = ethers.utils.sha256(ethers.utils.sha256(data));
  const signature = new ethers.utils.SigningKey(privateKey).signDigest(digest);
  const compact = ethers.utils.concat([
    Uint8Array.of(39 + signature.recoveryParam),
    ethers.utils.zeroPad(signature.r, 32),
    ethers.utils.zeroPad(signature.s, 32),
  ]);
  return Buffer.from(compact).toString('base64');
}

/** GET /v1/auth/signMessage, sign, POST /v1/auth at api-payments: the customer's JWT. */
export async function paymentsLogin(key: RegtestCustomerKey): Promise<string> {
  const signRes = await fetch(`${PAYMENTS_API_URL}/v1/auth/signMessage?address=${encodeURIComponent(key.address)}`);
  if (!signRes.ok) throw new Error(`signMessage at api-payments failed: ${signRes.status} ${await signRes.text()}`);
  const { message } = (await signRes.json()) as { message: string };
  const authRes = await fetch(`${PAYMENTS_API_URL}/v1/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: key.address, signature: signBitcoinMessage(message, key.privateKey) }),
  });
  if (!authRes.ok) throw new Error(`POST /v1/auth at api-payments failed: ${authRes.status} ${await authRes.text()}`);
  const { accessToken } = (await authRes.json()) as { accessToken?: string };
  if (!accessToken) throw new Error('POST /v1/auth at api-payments returned no accessToken');
  return accessToken;
}

/**
 * A call at api-payments with the given token: the customer's own token for the customer's calls, the Admin token of
 * paymentsAdminJwt only for the bank stand-in's routes. The status is checked first; the body is parsed as JSON only
 * when the content type says so, else it is returned as text (undefined when empty): some routes answer plain text,
 * e.g. PUT /v2/user/mail with "Mail updated successfully" (backend user.controller.ts, updateUserMail).
 */
export async function paymentsApi<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  jwt: string,
  body?: unknown,
  version: 'v1' | 'v2' = 'v1',
): Promise<T> {
  const res = await fetch(`${PAYMENTS_API_URL}/${version}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${jwt}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} /${version}/${path} at api-payments failed: ${res.status} ${text}`);
  if (!text) return undefined as T;
  if (!(res.headers.get('content-type') ?? '').includes('json')) return text as T;
  return JSON.parse(text) as T;
}

export interface PaymentsCustomer extends RegtestCustomerKey {
  jwt: string;
  userId: number;
  userDataId: number;
  mail: string;
  /** The name the customer's data carries (first name and surname), also the sender name of its bank credit. */
  name: string;
  /** The customer's own IBAN, new for this case: the sender of its buy credit, the recipient of its sell payout. */
  iban: string;
}

/** The trading limit of the starting state, far above the amounts of the cases. */
const PAYMENTS_DEPOSIT_LIMIT = 100000;

/** The customer's country: of its address and of its sign-ins. */
const PAYMENTS_CUSTOMER_COUNTRY = 'CH';

/**
 * The country of the customer's sign-ins, as a customer signing in from its Swiss address has it. The AML check of a
 * buy by bank transfer holds it with IpCountryMismatch when a sign-in of the last three days came from another country
 * than the customer's (backend aml-helper.service.ts, getAmlErrors; the countries from ip-log.service.ts,
 * getLoginCountries: ip_log.country of the account). The API writes ip_log at every sign-in (ip-country.guard.ts), and
 * under ENVIRONMENT=loc it records the country INTERN for every address instead of looking it up
 * (ip-log.service.ts, checkIpCountry), so no request of the case can carry a country. Starting state, written after the
 * customer's last sign-in: its ip_log rows (by its address, and any already linked to its account) get the country a
 * Swiss address resolves to. The check rule itself and the call-confirmation date that skips it stay untouched.
 */
async function setSignInCountry(address: string, userDataId: number): Promise<void> {
  await withPaymentsDb(async (client) => {
    await client.query(`UPDATE ip_log SET country = $1 WHERE address = $2 OR "userDataId" = $3`, [
      PAYMENTS_CUSTOMER_COUNTRY,
      address,
      userDataId,
    ]);
    const other = await client.query<{ country: string }>(
      `SELECT DISTINCT country FROM ip_log WHERE "userDataId" = $1 AND country <> $2`,
      [userDataId, PAYMENTS_CUSTOMER_COUNTRY],
    );
    if (other.rowCount) {
      throw new Error(
        `createPaymentsCustomer: sign-ins of account ${userDataId} still carry ${other.rows.map((r) => r.country).join(', ')}`,
      );
    }
  });
}

/**
 * A customer of one case on api-payments: signed up through POST /v1/auth with a new regtest key, its first mail set
 * through PUT /v2/user/mail and its language through PUT /v2/user (the customer's own calls). Then the starting state,
 * written with SQL because no public endpoint sets it without the whole KYC flow (reality declaration): KYC level 50
 * with KYC type DFX, a deposit limit, complete personal data with a Swiss address, the verified name the AML check
 * compares with the bank sender, and the customer's own IBAN as an approved bank_data row (BankIn), which the AML check
 * of a bank credit requires of its sender. After its last sign-in, the country CH on its sign-ins (setSignInCountry).
 */
export async function createPaymentsCustomer(tag: string): Promise<PaymentsCustomer> {
  const key = newRegtestCustomerKey();
  // One IBAN per case: an approved IBAN belongs to one account only, and db-payments outlives one tests container.
  const iban = syntheticSwissIban();
  let jwt = await paymentsLogin(key);
  const user = await paymentsRow<{ id: number; userDataId: number }>(
    `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [key.address],
  );
  if (!user) throw new Error(`createPaymentsCustomer: no user row on db-payments for ${key.address}`);

  const mail = `e2e-payments-${tag}-${randomBytes(4).toString('hex')}@example.com`;
  await paymentsApi('PUT', 'user/mail', jwt, { mail }, 'v2');
  const english = await paymentsRow<{ id: number }>(`SELECT id FROM language WHERE symbol = 'EN'`);
  if (english) await paymentsApi('PUT', 'user', jwt, { language: { id: english.id } }, 'v2');

  const firstname = 'E2E';
  const surname = `Payments ${tag}`;
  await withPaymentsDb(async (client) => {
    const country = await client.query(`SELECT id FROM country WHERE symbol = $1`, [PAYMENTS_CUSTOMER_COUNTRY]);
    await client.query(
      `UPDATE user_data
       SET "kycLevel" = 50, "kycType" = 'DFX', "depositLimit" = $2, "accountType" = 'Personal', firstname = $3,
           surname = $4,
           street = 'Teststrasse', "houseNumber" = '1', location = 'Zug', zip = '6300', phone = '+41791234567',
           "countryId" = $5, "verifiedName" = $6
       WHERE id = $1`,
      [
        user.userDataId,
        PAYMENTS_DEPOSIT_LIMIT,
        firstname,
        surname,
        country.rows[0]?.id ?? null,
        `${firstname} ${surname}`,
      ],
    );
    await client.query(
      `INSERT INTO bank_data ("userDataId", iban, name, approved, status, type, active)
       VALUES ($1, $2, $3, true, 'Completed', 'BankIn', true)`,
      [user.userDataId, iban, `${firstname} ${surname}`],
    );
  });
  // A fresh token after the starting state, as a returning customer has.
  jwt = await paymentsLogin(key);
  // Its last sign-in: no call of the case signs in again (the page and the history use this token).
  await setSignInCountry(key.address, user.userDataId);

  return { ...key, jwt, userId: user.id, userDataId: user.userDataId, mail, name: `${firstname} ${surname}`, iban };
}

/**
 * The customer's own bank account (POST /v1/bankAccount at api-payments, the customer's call): the recipient of its
 * sell payout. The API resolves its BIC through the loc stand-in of its IBAN service.
 */
export async function createPaymentsBankAccount(jwt: string, iban: string): Promise<{ id: number }> {
  return paymentsApi<{ id: number }>('POST', 'bankAccount', jwt, { iban, label: 'E2E payments payout' });
}

// ---------------------------------------------------------------------------
// The admin session at api-payments, for the bank stand-in's routes only
// ---------------------------------------------------------------------------

let adminSession: Promise<string> | undefined;

/**
 * An Admin session at api-payments: the bank stand-in's routes (POST/GET /v1/bank/frick/loc/...) require one. Used for
 * the bank's side of the cases only (booking the customer's credit at the bank, reading the payment orders the bank
 * received), never to change a transaction of the API. The account is new per worker: signed up with a random EVM key,
 * its role and verified name set with SQL on db-payments as starting state (as loginAs does on db), and, while the
 * API asks staff for the hardware-key proof, proven with a planted deterministic key through the API's own challenge
 * (as hardware-key-proof.ts does on db). It resolves only once the stand-in's routes admit the session
 * (waitForAdminAccess: the API's staff KYC clearance arrives asynchronously, within PAYMENTS_ADMIN_CLEARANCE_MS).
 */
export function paymentsAdminJwt(): Promise<string> {
  adminSession ??= createPaymentsAdminSession();
  return adminSession;
}

/**
 * The Admin session made by paymentsAdminJwt in the case's starting state. The bank hooks below run after the feed-in
 * (or are the feed-in), where no SQL may be written any more, so they never make the session themselves: a case that
 * did not call paymentsAdminJwt before its feed-in fails here instead of writing the account's starting state late.
 */
function preparedAdminJwt(): Promise<string> {
  if (!adminSession) {
    throw new Error('the Admin session of api-payments must be made in the starting state: await paymentsAdminJwt()');
  }
  return adminSession;
}

async function evmLogin(wallet: ethers.Wallet): Promise<string> {
  const signRes = await fetch(`${PAYMENTS_API_URL}/v1/auth/signMessage?address=${encodeURIComponent(wallet.address)}`);
  if (!signRes.ok) throw new Error(`signMessage at api-payments failed: ${signRes.status} ${await signRes.text()}`);
  const { message } = (await signRes.json()) as { message: string };
  const authRes = await fetch(`${PAYMENTS_API_URL}/v1/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: wallet.address, signature: await wallet.signMessage(message) }),
  });
  if (!authRes.ok) throw new Error(`POST /v1/auth at api-payments failed: ${authRes.status} ${await authRes.text()}`);
  return ((await authRes.json()) as { accessToken: string }).accessToken;
}

/**
 * How long the Admin session may take until the bank stand-in's routes admit it. Their RoleGuard(Admin) is an elevated
 * gate: it also asks for the account in the API's in-memory staff KYC clearance (backend role.guard.ts,
 * staff-kyc-clearance.ts). The worker cron derives the clearance from the role and the verified name every minute
 * (staff-kyc-clearance.service.ts) and the serving process reloads it every 30 seconds (process.service.ts,
 * resyncStaffKycClearance); in api-payments both run in the one process (CRON_ROLE=all). 60 + 30 seconds and room for
 * a cron run that is late or still running: 150 seconds.
 */
export const PAYMENTS_ADMIN_CLEARANCE_MS = 150_000;

/**
 * Waits until the bank stand-in admits the finished Admin session: GET /v1/bank/frick/loc/paymentOrders, a read with
 * the same guards as the booking route (AuthGuard with the hardware-key proof, RoleGuard(Admin) with the staff KYC
 * clearance, UserActiveGuard; backend frick-loc.controller.ts), answers 200. Only this read is repeated; the booking
 * POST of the buy is sent once, after this wait, in the starting state of the case.
 */
async function waitForAdminAccess(jwt: string): Promise<void> {
  await waitForState(
    async () => {
      const res = await fetch(`${PAYMENTS_API_URL}/v1/bank/frick/loc/paymentOrders`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      return { status: res.status, body: res.ok ? '' : (await res.text()).slice(0, 300) };
    },
    (answer) => answer.status === 200,
    {
      what:
        'the bank stand-in admits the Admin session of api-payments (GET /v1/bank/frick/loc/paymentOrders 200; a 403 ' +
        'STAFF_KYC_REQUIRED means the staff KYC clearance of the account did not arrive)',
      timeoutMs: PAYMENTS_ADMIN_CLEARANCE_MS,
      intervalMs: 3000,
    },
  );
}

async function createPaymentsAdminSession(): Promise<string> {
  const jwt = await createPaymentsAdminToken();
  await waitForAdminAccess(jwt);
  return jwt;
}

async function createPaymentsAdminToken(): Promise<string> {
  const wallet = ethers.Wallet.createRandom();
  await evmLogin(wallet);
  await withPaymentsDb(async (client) => {
    await client.query(`UPDATE "user" SET role = 'Admin' WHERE address = $1`, [wallet.address]);
    await client.query(
      `UPDATE user_data SET "verifiedName" = 'E2E Payments Admin'
       WHERE id = (SELECT "userDataId" FROM "user" WHERE address = $1)`,
      [wallet.address],
    );
  });
  const jwt = await evmLogin(wallet);
  const claims = tokenClaims(jwt);
  if (claims.hardwareKeyUser == null || claims.account == null) return jwt;

  // The staff proof: a deterministic key planted Active (and approved where the column exists) on db-payments.
  const key = deterministicHardwareKey(`payments-account-${claims.account}`);
  await withPaymentsDb(async (client) => {
    await client.query(
      `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", firmware, serial, attestation, "attestationIntermediate", status)
       SELECT $1, $2, $3, '5.7.4', 31000003, 'e2e placeholder', 'e2e placeholder', 'Active'
       WHERE NOT EXISTS (SELECT 1 FROM hardware_key WHERE "userDataId" = $1 AND status = 'Active')`,
      [claims.account, key.fingerprint, key.publicKey],
    );
    const approval = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'hardware_key' AND column_name = 'approvedAt'`,
    );
    if (approval.rowCount) {
      await client.query(
        `UPDATE hardware_key SET "approvedAt" = now() WHERE "userDataId" = $1 AND "approvedAt" IS NULL`,
        [claims.account],
      );
    }
  });
  const challenge = await paymentsApi<{ challenge: string; message: string; namespace: string }>(
    'POST',
    'auth/hardwareKey/challenge',
    jwt,
  );
  const { accessToken } = await paymentsApi<{ accessToken: string }>('POST', 'auth/hardwareKey/verify', jwt, {
    challenge: challenge.challenge,
    signature: key.sign(challenge.message, challenge.namespace),
  });
  return accessToken;
}

// ---------------------------------------------------------------------------
// The page: its API requests go to front-api-payments
// ---------------------------------------------------------------------------

/**
 * Sends every API request of the page (the bundle's http://localhost:3000) to front-api-payments instead of front-api,
 * as fixtures/hardware-key-switch-off.ts does for its API process. Registered after the page fixture's isolation
 * route, so it takes precedence for that origin. Call it before the first navigation.
 */
export async function usePaymentsApi(page: Page): Promise<void> {
  await page.route(`${PAGE_API_ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    return route.continue({ url: `${PAYMENTS_FRONT_API_URL}${url.pathname}${url.search}` });
  });
}

// ---------------------------------------------------------------------------
// The payment chain's regtest node (read-back of the buy payout, feed-in of the sell pay-in)
// ---------------------------------------------------------------------------

/**
 * bitcoind-payments (compose.yml): the regtest node of api-payments and of the two payment specs alone, fresh at every
 * scripts/up.sh. No other spec pays or mines on it, so its fee estimator sees only the few payments of these cases and
 * never reaches an estimate (see expectNoNodeFeeEstimate in payment-chain.ts, which proves it in the cases). Same
 * test-only login as bitcoind (-rpcauth in compose.yml). Play money only.
 */
const PAYMENTS_RPC_URL = process.env.E2E_PAYMENTS_BITCOIND_RPC_URL ?? 'http://bitcoind-payments:18443';
const PAYMENTS_RPC_AUTH = `Basic ${Buffer.from(
  `${process.env.E2E_BITCOIND_RPC_USER ?? 'e2e'}:${process.env.E2E_BITCOIND_RPC_PASSWORD ?? 'e2e-regtest'}`,
).toString('base64')}`;
/** The funding wallet of the payment specs on bitcoind-payments; scripts/up.sh funds it with coinbase outputs only. */
const PAYMENTS_FUNDING_WALLET = 'e2e-payments-funding';

export async function paymentsNodeRpc<T>(method: string, params: unknown[] = [], wallet?: string): Promise<T> {
  const url = wallet ? `${PAYMENTS_RPC_URL}/wallet/${encodeURIComponent(wallet)}` : PAYMENTS_RPC_URL;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: PAYMENTS_RPC_AUTH },
    body: JSON.stringify({ jsonrpc: '1.0', id: method, method, params }),
  });
  const text = await response.text();
  let body: { result?: T; error?: { code: number; message: string } | null };
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`bitcoind-payments ${method}: HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  if (body.error) throw new Error(`bitcoind-payments ${method}: ${body.error.message} (${body.error.code})`);
  return body.result as T;
}

/** Mines `count` blocks on bitcoind-payments to the payment specs' funding wallet. */
export async function paymentsMineBlocks(count = 1): Promise<string[]> {
  const address = await paymentsNodeRpc<string>('getnewaddress', ['', 'bech32'], PAYMENTS_FUNDING_WALLET);
  return paymentsNodeRpc<string[]>('generatetoaddress', [count, address]);
}

/** Pays `sats` from the payment specs' funding wallet to `address`; the payment stays in the mempool. */
export async function paymentsPayTo(address: string, sats: number): Promise<string> {
  return paymentsNodeRpc<string>('sendtoaddress', [address, sats / SATS_PER_BTC], PAYMENTS_FUNDING_WALLET);
}

export async function paymentsMempoolTxids(): Promise<string[]> {
  return paymentsNodeRpc<string[]>('getrawmempool');
}

/**
 * What bitcoind-payments answers to `estimatesmartfee 1`, the call of the API's fee service (backend
 * bitcoin-based-fee.service.ts, getRecommendedFeeRate, through the input node): the fee rate in BTC/kvB, or undefined
 * when the node has no estimate (it then answers errors and no feerate).
 */
export async function paymentsNodeFeeEstimate(): Promise<number | undefined> {
  const { feerate } = await paymentsNodeRpc<{ feerate?: number; errors?: string[] }>('estimatesmartfee', [1]);
  return feerate !== undefined && feerate > 0 ? feerate : undefined;
}

/** A watch-only wallet of the tests that follows the payout addresses of the buy cases. */
const WATCH_WALLET = 'e2e-payments-watch';

async function ensureWatchWallet(): Promise<void> {
  const loaded = await paymentsNodeRpc<string[]>('listwallets');
  if (loaded.includes(WATCH_WALLET)) return;
  try {
    await paymentsNodeRpc('loadwallet', [WATCH_WALLET]);
  } catch {
    // createwallet name, disable_private_keys, blank
    await paymentsNodeRpc('createwallet', [WATCH_WALLET, true, true]);
  }
}

/** Follows `address` in the watch-only wallet, from the current tip on (no rescan of older blocks is needed). */
export async function watchAddress(address: string): Promise<void> {
  await ensureWatchWallet();
  const { descriptor } = await paymentsNodeRpc<{ descriptor: string }>('getdescriptorinfo', [`addr(${address})`]);
  await paymentsNodeRpc('importdescriptors', [[{ desc: descriptor, timestamp: 'now', label: address }]], WATCH_WALLET);
}

export interface ChainReceipt {
  txid: string;
  sats: number;
  confirmations: number;
}

/** The receipts of a watched address as the chain shows them (amount in satoshis, confirmations). */
export async function receiptsAt(address: string): Promise<ChainReceipt[]> {
  const unspent = await paymentsNodeRpc<{ txid: string; amount: number; confirmations: number }[]>(
    'listunspent',
    [0, 9999999, [address], true],
    WATCH_WALLET,
  );
  return unspent.map((u) => ({
    txid: u.txid,
    sats: Math.round(u.amount * SATS_PER_BTC),
    confirmations: u.confirmations,
  }));
}

/** BTC to satoshis, for comparing chain amounts with the API's float columns. */
export function btcToSats(btc: number): number {
  return Math.round(btc * SATS_PER_BTC);
}

// ---------------------------------------------------------------------------
// The bank's side: the loc stand-in of the bank's API inside api-payments (DFXswiss/backend#7162)
// ---------------------------------------------------------------------------

/** The DFX collection account of the stand-in bank (the CHF account the buy's payment instructions name). */
export const PAYMENTS_COLLECTION_IBAN = 'LI4200000FRICKCHF0001';

/** The lists of the stand-in, as a bare array or wrapped in an object (the first array-valued field). */
function standInList<T>(body: unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === 'object') {
    const list = Object.values(body as Record<string, unknown>).find((v) => Array.isArray(v));
    if (list) return list as T[];
  }
  throw new Error(`the bank stand-in answered no list: ${JSON.stringify(body)}`);
}

export interface IncomingBankCredit {
  /** The remittance info of the buy's payment instructions (PUT /v1/buy/paymentInfos, remittanceInfo). */
  remittanceInfo: string;
  /** The amount the customer transfers, in `currency`. */
  amount: number;
  currency: string;
  /** The DFX collection account the instructions name (paymentInfos iban). */
  accountIban: string;
  /** The sender: the customer's own IBAN and name. */
  senderIban: string;
  senderName: string;
}

/**
 * Books the customer's incoming credit at the stand-in bank (POST /v1/bank/frick/loc/bookedTransactions, loc only, an
 * Admin session): the act of the customer's bank, not of DFX. It writes no row of the API: the API's own BankTx job
 * reads the booking from the stand-in's transaction list as it reads the real bank's, and the buy jobs take it from
 * there. Returns the stand-in's transaction number of the booking.
 */
export async function feedIncomingBankCredit(credit: IncomingBankCredit): Promise<string> {
  const booked = await paymentsApi<{ transactionNr?: string | number }>(
    'POST',
    'bank/frick/loc/bookedTransactions',
    await preparedAdminJwt(),
    {
      accountIban: credit.accountIban,
      amount: credit.amount,
      currency: credit.currency,
      remittanceInfo: credit.remittanceInfo,
      debtorIban: credit.senderIban,
      debtorName: credit.senderName,
    },
  );
  if (booked?.transactionNr == null) {
    throw new Error(`the bank stand-in booked no transaction: ${JSON.stringify(booked)}`);
  }
  return String(booked.transactionNr);
}

export interface BankPaymentOrder {
  /** DFX's own id of the order (fiat_output.frickCustomId), also the end-to-end id of the debit the bank books. */
  customId: string;
  /** The recipient of the outgoing transfer. */
  iban: string;
  name?: string;
  bic?: string;
  currency: string;
  amount: number;
  /** The reference the bank echoes. */
  reference?: string;
  /** The order's state at the bank (BOOKED once the stand-in executed the approved order). */
  state: string;
}

interface StandInPaymentOrder {
  customId?: string;
  amount?: number | string;
  currency?: string;
  reference?: string;
  state?: string;
  creditor?: { iban?: string; name?: string; bic?: string };
}

/**
 * The outgoing payment order of a fiat output as the stand-in bank received it (GET /v1/bank/frick/loc/paymentOrders,
 * an Admin read): recipient, currency, amount and state come from the bank's side, not from the API's rows. The
 * order is found by the ids the API gave it (fiat_output.frickCustomId and frickReference, read from db-payments).
 * Undefined while the API has not transmitted the order. Reads only: the stand-in executes an approved order itself.
 */
export async function readBankPaymentOrder(fiatOutputId: number): Promise<BankPaymentOrder | undefined> {
  const output = await paymentsRow<{ customId: string | null; reference: string | null }>(
    `SELECT "frickCustomId" AS "customId", "frickReference" AS reference FROM fiat_output WHERE id = $1`,
    [fiatOutputId],
  );
  if (!output?.customId && !output?.reference) return undefined;

  const orders = standInList<StandInPaymentOrder>(
    await paymentsApi<unknown>('GET', 'bank/frick/loc/paymentOrders', await preparedAdminJwt()),
  );
  const order = orders.find(
    (o) =>
      (output.customId != null && o.customId === output.customId) ||
      (output.reference != null && o.reference === output.reference),
  );
  if (!order) return undefined;
  return {
    customId: order.customId ?? '',
    iban: order.creditor?.iban ?? '',
    name: order.creditor?.name,
    bic: order.creditor?.bic,
    currency: order.currency ?? '',
    amount: Number(order.amount),
    reference: order.reference,
    state: order.state ?? '',
  };
}
