import { Client } from 'pg';

/**
 * wallet-api in the harness (compose.yml): the service, its own database, its sync service, the gateway that
 * forwards `/v1/wallet/*` to it (front-api's role) and the price mock its sync service reads.
 *
 * Tests use these helpers to set up a starting state and to check where a function left its outcome: the rows
 * wallet-api wrote, the transaction its sync service sent. The function itself always runs through the screen.
 * Reading wallet-api directly here is not a wallet client (the wallet client rule of CONTRIBUTING.md binds the
 * app's wallet code, not this harness).
 */

const WALLET_API_URL = process.env.E2E_WALLET_API_URL ?? 'http://wallet-api:3000';
const WALLET_SYNC_URL = process.env.E2E_WALLET_SYNC_URL ?? 'http://wallet-sync:3001';
const GATEWAY_CONTROL_URL = process.env.E2E_GATEWAY_CONTROL_URL ?? 'http://gateway:3999';
const PRICE_MOCK_CONTROL_URL = process.env.E2E_PRICE_MOCK_CONTROL_URL ?? 'http://price-mock:8081';
const WALLET_PG_URL = process.env.E2E_WALLET_PG_URL ?? 'postgres://wallet:wallet@wallet-db:5432/wallet';

/** The blockchain id the app uses on the loc relying party (`@dfx.swiss/wallet` walletApiBitcoinNetwork). */
export const REGTEST = 'BitcoinRegtest';

/** The BTC prices of the price mock (images/price-mock/server.mjs). */
export const MOCK_BTC_PRICES = Object.freeze({ chf: 72514.31, eur: 77810.2, usd: 90233.5 });

/** A GET of wallet-api itself, past the gateway; `path` starts with `/v1/wallet/`. */
export async function walletApiGet(path: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${WALLET_API_URL}${path}`);
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Plain-text answers (for example the Esplora tip height) stay text.
  }
  return { status: response.status, body };
}

/** Runs one query against wallet-api's database as its schema owner. */
export async function walletDb<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> {
  const client = new Client({ connectionString: WALLET_PG_URL, ssl: false });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

/** Polls `read` until `matches` holds or the timeout ends; the error names `what` and the last value. */
export async function waitFor<T>(
  what: string,
  read: () => Promise<T>,
  matches: (value: T) => boolean,
  timeoutMs = 60_000,
): Promise<T> {
  const started = Date.now();
  let last: T | undefined;
  while (Date.now() - started < timeoutMs) {
    last = await read();
    if (matches(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}; last value: ${JSON.stringify(last)}`);
}

export type WalletSyncHealth = {
  status: string;
  jobs: { job: string; lastSuccessAt: string | null; lastError: string | null; healthy: boolean }[];
};

/** The sync service's own health answer (`ok`, `degraded` or `unhealthy`, with its jobs and checks). */
export async function walletSyncHealth(): Promise<WalletSyncHealth> {
  const response = await fetch(`${WALLET_SYNC_URL}/health`);
  return (await response.json()) as WalletSyncHealth;
}

/** Waits until the sync job `job` (for example `price-quotes`) has failed its latest run. */
export async function waitForSyncJobError(job: string, timeoutMs = 90_000): Promise<void> {
  await waitFor(
    `the sync job ${job} to fail`,
    walletSyncHealth,
    (health) => health.jobs.some((entry) => entry.job === job && entry.lastError !== null),
    timeoutMs,
  );
}

/** Waits until the sync service reports `ok`: every job ran and electrs caught up with bitcoind's tip. */
export async function waitForWalletSync(timeoutMs = 60_000): Promise<void> {
  await waitFor('the wallet sync service to report ok', walletSyncHealth, (health) => health.status === 'ok', timeoutMs);
}

/** Waits until wallet-api's chain index holds at least `height` (the sync service wrote that tip). */
export async function waitForChainTip(height: number, timeoutMs = 60_000): Promise<void> {
  await waitFor(
    `wallet-api's chain tip to reach ${height}`,
    async () => {
      const rows = await walletDb<{ height: number }>(`SELECT height FROM btc_chain_tip WHERE blockchain = $1`, [REGTEST]);
      return rows[0]?.height ?? -1;
    },
    (tip) => tip >= height,
    timeoutMs,
  );
}

/**
 * Waits until the sync service has read every address the account asked wallet-api about since that request
 * (wallet-api answers such an address as `syncing`, and `prepare` refuses it with 409 AccountSyncPending, until
 * then). A visitor who sends right after a new address appeared meets that refusal; a test that is not about
 * it waits here first.
 */
export async function waitForAccountSynced(walletAccountId: string, timeoutMs = 60_000): Promise<void> {
  await waitFor(
    'the sync service to read every requested address of the account',
    async () => {
      const rows = await walletDb<{ pending: number }>(
        `SELECT count(*)::int AS pending
           FROM btc_address_request r
           LEFT JOIN btc_watched_address w ON w.blockchain = r.blockchain AND w.address = r.address
          WHERE r.wallet_account_id = $1 AND r.blockchain = $2
            AND (w.synced_at IS NULL OR w.synced_at < r.first_requested_at)`,
        [walletAccountId, REGTEST],
      );
      return rows[0]?.pending ?? -1;
    },
    (pending) => pending === 0,
    timeoutMs,
  );
}

async function control(url: string, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`PUT ${url}: HTTP ${response.status} ${await response.text()}`);
}

/**
 * Switches the gateway's `/v1/wallet/*` route off (`false`) or on (`true`). Off, the gateway's connection to
 * wallet-api is refused and the browser gets 502, as from front-api while wallet-api is down. The DFX API route
 * stays on.
 */
export async function setWalletApiReachable(reachable: boolean): Promise<void> {
  await control(`${GATEWAY_CONTROL_URL}/wallet-api`, { reachable });
}

/** Runs `run` while wallet-api is unreachable through the gateway, and always switches it back on. */
export async function whileWalletApiUnreachable<T>(run: () => Promise<T>): Promise<T> {
  await setWalletApiReachable(false);
  try {
    return await run();
  } finally {
    await setWalletApiReachable(true);
  }
}

export type PriceMockMode = 'ok' | 'malformed' | 'error' | 'rate-limited';

/** Sets the answer of the price mock: a valid price, a malformed answer, HTTP 500 or CoinGecko's 429. */
export async function setPriceMockMode(mode: PriceMockMode): Promise<void> {
  await control(`${PRICE_MOCK_CONTROL_URL}/mode`, { mode });
}

/** Runs `run` while the price source answers `mode`, and always restores valid answers. */
export async function whilePriceSource<T>(mode: Exclude<PriceMockMode, 'ok'>, run: () => Promise<T>): Promise<T> {
  await setPriceMockMode(mode);
  try {
    return await run();
  } finally {
    await setPriceMockMode('ok');
  }
}

/** The account wallet-api keeps for a passkey credential (base64url credential id). */
export async function walletAccountOfCredential(credentialId: string): Promise<
  | {
      wallet_account_id: string;
      revoked_at: Date | null;
      backup_eligible: boolean;
      transports: string;
    }
  | undefined
> {
  const rows = await walletDb<{
    wallet_account_id: string;
    revoked_at: Date | null;
    backup_eligible: boolean;
    transports: string;
  }>(
    `SELECT wallet_account_id, revoked_at, backup_eligible, transports FROM passkey_credential WHERE credential_id = $1`,
    [credentialId],
  );
  return rows[0];
}

/** The addresses an account registered (`PUT /v1/wallet/addresses`), by chain. */
export async function registeredAddresses(walletAccountId: string): Promise<Record<string, string>> {
  const rows = await walletDb<{ chain: string; address: string }>(
    `SELECT chain, address FROM passkey_address WHERE wallet_account_id = $1`,
    [walletAccountId],
  );
  return Object.fromEntries(rows.map((row) => [row.chain, row.address]));
}

export type OutgoingTransaction = {
  txid: string;
  status: 'queued' | 'broadcast' | 'rejected' | 'failed' | 'confirmed';
  amount: string;
  fee: string;
  destination: string;
  block_height: number | null;
};

/** The submitted transactions of an account in wallet-api's outbox, newest first. */
export async function outgoingTransactions(walletAccountId: string): Promise<OutgoingTransaction[]> {
  return walletDb<OutgoingTransaction>(
    `SELECT txid, status, amount::text, fee::text, destination, block_height
       FROM btc_outgoing_transaction WHERE wallet_account_id = $1 AND blockchain = $2 ORDER BY created_at DESC`,
    [walletAccountId, REGTEST],
  );
}
