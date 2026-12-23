/**
 * The payment chain of specs/payments-full-chain.spec.ts: api-payments, the DFX API of its own on its own database
 * db-payments, and front-api-payments in front of it (compose.yml). Nothing here touches the api service or `db`, and
 * nothing of the other fixtures (factories.ts, db.ts, auth.ts) touches db-payments, so the jobs that run on api-payments
 * never see a row another spec inserted, and the SQL of the other specs never meets a running job.
 *
 * What may be written with SQL here is the starting state of a case only (customer, KYC level, limits, personal data),
 * before the external payment is fed in; afterwards the helpers only read. Each starting state is listed in the reality
 * declaration of docs/test-architecture.md ("The payment chain ...").
 */
import { randomBytes } from 'node:crypto';
import { Client, type ClientConfig } from 'pg';
import type { Page, Route } from '@playwright/test';
import { ethers } from 'ethers';
import { regtestP2wpkhAddress } from './bip84';
import { bitcoinRpc, SATS_PER_BTC } from './regtest';

/** api-payments, for the sign-in and the API calls of the customer (never an admin call). */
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

export async function paymentsRow<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined> {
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
}

/**
 * Reads `read` until `accept` holds for its value, or throws after `timeoutMs` with the last value read. The only way
 * these cases wait: on a state the API or the chain shows, never for a fixed time.
 */
export async function waitForState<T>(
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  { what, timeoutMs, intervalMs = 1000 }: WaitOptions,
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
      throw new Error(`waitForState: ${what} not reached within ${timeoutMs} ms (${seen})`);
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

/** A customer call at api-payments with the customer's own token (never an admin token). */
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
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface PaymentsCustomer extends RegtestCustomerKey {
  jwt: string;
  userId: number;
  userDataId: number;
  mail: string;
  /** The name the customer's data carries (first name and surname), also the sender name of its bank credit. */
  name: string;
}

/** The trading limit of the starting state, far above the amounts of the cases. */
const PAYMENTS_DEPOSIT_LIMIT = 100000;

/**
 * A customer of one case on api-payments: signed up through POST /v1/auth with a new regtest key, its first mail set
 * through PUT /v2/user/mail and its language through PUT /v2/user (the customer's own calls). Then the starting state,
 * written with SQL because no public endpoint sets it without the whole KYC flow (reality declaration): KYC level 50,
 * a deposit limit, complete personal data with a Swiss address, and the verified name the AML check compares with the
 * bank sender.
 */
export async function createPaymentsCustomer(tag: string): Promise<PaymentsCustomer> {
  const key = newRegtestCustomerKey();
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
    const country = await client.query(`SELECT id FROM country WHERE symbol = 'CH'`);
    await client.query(
      `UPDATE user_data
       SET "kycLevel" = 50, "depositLimit" = $2, "accountType" = 'Personal', firstname = $3, surname = $4,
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
  });
  // A fresh token after the starting state, as a returning customer has.
  jwt = await paymentsLogin(key);

  return { ...key, jwt, userId: user.id, userDataId: user.userDataId, mail, name: `${firstname} ${surname}` };
}

/** The customer's own bank account (POST /v1/bankAccount at api-payments): the recipient of its sell payout. */
export async function createPaymentsBankAccount(jwt: string, iban: string): Promise<{ id: number }> {
  return paymentsApi<{ id: number }>('POST', 'bankAccount', jwt, { iban, label: 'E2E payments payout' });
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
// The regtest chain (read-back of the buy payout, feed-in of the sell pay-in)
// ---------------------------------------------------------------------------

/** A watch-only wallet of the tests that follows the payout addresses of the buy cases. */
const WATCH_WALLET = 'e2e-payments-watch';

async function ensureWatchWallet(): Promise<void> {
  const loaded = await bitcoinRpc<string[]>('listwallets');
  if (loaded.includes(WATCH_WALLET)) return;
  try {
    await bitcoinRpc('loadwallet', [WATCH_WALLET]);
  } catch {
    // createwallet name, disable_private_keys, blank
    await bitcoinRpc('createwallet', [WATCH_WALLET, true, true]);
  }
}

/** Follows `address` in the watch-only wallet, from the current tip on (no rescan of older blocks is needed). */
export async function watchAddress(address: string): Promise<void> {
  await ensureWatchWallet();
  const { descriptor } = await bitcoinRpc<{ descriptor: string }>('getdescriptorinfo', [`addr(${address})`]);
  await bitcoinRpc('importdescriptors', [[{ desc: descriptor, timestamp: 'now', label: address }]], WATCH_WALLET);
}

export interface ChainReceipt {
  txid: string;
  sats: number;
  confirmations: number;
}

/** The receipts of a watched address as the chain shows them (amount in satoshis, confirmations). */
export async function receiptsAt(address: string): Promise<ChainReceipt[]> {
  const unspent = await bitcoinRpc<{ txid: string; amount: number; confirmations: number }[]>(
    'listunspent',
    [0, 9999999, [address], true],
    WATCH_WALLET,
  );
  return unspent.map((u) => ({ txid: u.txid, sats: Math.round(u.amount * SATS_PER_BTC), confirmations: u.confirmations }));
}

/** BTC to satoshis, for comparing chain amounts with the API's float columns. */
export function btcToSats(btc: number): number {
  return Math.round(btc * SATS_PER_BTC);
}

// ---------------------------------------------------------------------------
// Hooks of the external systems (the bank side); interface of the backend pull request
// ---------------------------------------------------------------------------

/**
 * Whether the bank-side hooks below are wired to the backend's loc stand-ins. While false, the payment cases are
 * test.fixme: they would fail at the first hook, and the run must say why instead of failing a case.
 * TODO(payments-backend): set true with the implementation of both hooks.
 */
export const PAYMENTS_BANK_STAND_IN_READY = false;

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
 * Feeds the customer's incoming bank credit in where the bank's data enters the API: the bank statement or bank
 * webhook stand-in of the backend's loc environment, so the API's own jobs (bank import, assignment to the buy, ...)
 * take it from there. Never an SQL insert and never an admin call. Returns the stand-in's reference of the credit.
 * TODO(payments-backend): the interface of the backend's stand-in (endpoint or file of the bank stand-in, and which
 * process lines it needs in env/api-payments.env).
 */
export async function feedIncomingBankCredit(credit: IncomingBankCredit): Promise<string> {
  throw new Error(
    `feedIncomingBankCredit is not wired yet (backend stand-in pending): ${credit.amount} ${credit.currency} for ${credit.remittanceInfo}`,
  );
}

export interface BankPaymentOrder {
  /** The recipient IBAN of the outgoing transfer. */
  iban: string;
  currency: string;
  amount: number;
  /** The reference the bank echoes (remittance info or end-to-end id). */
  reference?: string;
}

/**
 * The outgoing bank payment order of a fiat output as the bank's stand-in received it (recipient IBAN, currency,
 * amount), read from the stand-in, not from the API's own rows. Undefined while the stand-in has none.
 * TODO(payments-backend): the read-back interface of the backend's bank stand-in.
 */
export async function readBankPaymentOrder(fiatOutputId: number): Promise<BankPaymentOrder | undefined> {
  throw new Error(`readBankPaymentOrder is not wired yet (backend stand-in pending): fiat output ${fiatOutputId}`);
}
