import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { waystoneStandard } from './waystone-standard';

/**
 * wallet-api in the harness (compose.yml): the service, its own database, its sync service, front-api that
 * forwards `/v1/wallet/*` to it (through wallet-link) and the price mock its sync service reads.
 *
 * Tests use these helpers to set up a starting state and to check where a function left its outcome: the rows
 * wallet-api wrote, the transaction its sync service sent. The function itself always runs through the screen.
 * Reading wallet-api directly here is not a wallet client (the wallet client rule of CONTRIBUTING.md binds the
 * app's wallet code, not this harness).
 *
 * The helpers that name a wallet-api take an optional environment: `loc` (the default) is the wallet-api of the loc
 * app, `dev` the one in DEV (`wallet-api-dev`, `wallet-sync-dev`, `wallet-db-dev` and `wallet-link-dev` in
 * compose.yml) behind front-api-dev, which the DEV build of the app calls. Both sync services read the same regtest
 * chain and the same price mock.
 */

const PRICE_MOCK_CONTROL_URL = process.env.E2E_PRICE_MOCK_CONTROL_URL ?? 'http://price-mock:8081';

/**
 * The wallet-api of the loc app, the one of DEV's profile behind the DEV build, or the process of DEV's profile behind
 * the isolated loc build (`locdev`, compose.yml wallet-api-locdev): it shares DEV's database and sync service, so its
 * database, chain tip and sync are DEV's; only its API and its link are its own.
 */
export type WalletApiEnv = 'loc' | 'dev' | 'locdev';

type WalletApiServices = {
  /** wallet-api itself, past front-api. */
  readonly api: string;
  /** Its sync service's health port. */
  readonly sync: string;
  /** The control port of the link between front-api and wallet-api. */
  readonly linkControl: string;
  /** Its database, as the schema owner. */
  readonly pg: string;
};

const SERVICES: Readonly<Record<WalletApiEnv, WalletApiServices>> = Object.freeze({
  loc: {
    api: process.env.E2E_WALLET_API_URL ?? 'http://wallet-api:3000',
    sync: process.env.E2E_WALLET_SYNC_URL ?? 'http://wallet-sync:3001',
    linkControl: process.env.E2E_WALLET_LINK_CONTROL_URL ?? 'http://wallet-link:3999',
    pg: process.env.E2E_WALLET_PG_URL ?? 'postgres://wallet:wallet@wallet-db:5432/wallet',
  },
  dev: {
    api: process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000',
    sync: process.env.E2E_WALLET_SYNC_DEV_URL ?? 'http://wallet-sync-dev:3001',
    linkControl: process.env.E2E_WALLET_LINK_DEV_CONTROL_URL ?? 'http://wallet-link-dev:3999',
    pg: process.env.E2E_WALLET_PG_DEV_URL ?? 'postgres://wallet:wallet@wallet-db-dev:5432/wallet',
  },
  locdev: {
    api: process.env.E2E_WALLET_API_LOCDEV_URL ?? 'http://wallet-api-locdev:3000',
    sync: process.env.E2E_WALLET_SYNC_DEV_URL ?? 'http://wallet-sync-dev:3001',
    linkControl: process.env.E2E_WALLET_LINK_LOCDEV_CONTROL_URL ?? 'http://wallet-link-locdev:3999',
    pg: process.env.E2E_WALLET_PG_DEV_URL ?? 'postgres://wallet:wallet@wallet-db-dev:5432/wallet',
  },
});

/** The blockchain id the app uses on the loc relying party (`@dfx.swiss/wallet` walletApiBitcoinNetwork). */
export const REGTEST = 'BitcoinRegtest';

/** A GET of wallet-api itself, past front-api; `path` starts with `/v1/wallet/`. */
export async function walletApiGet(
  path: string,
  env: WalletApiEnv = 'loc',
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${SERVICES[env].api}${path}`);
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Plain-text answers (for example the Esplora tip height) stay text.
  }
  return { status: response.status, body };
}

/** The features a wallet-api really runs with: `features` of its GET /v1/wallet/config. */
export async function walletApiFeatures(env: WalletApiEnv = 'loc'): Promise<Readonly<Record<string, boolean>>> {
  const { status, body } = await walletApiGet('/v1/wallet/config', env);
  const features = (body as { features?: unknown } | null)?.features;
  if (status !== 200 || features === null || typeof features !== 'object') {
    throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${status}, no features`);
  }
  return Object.freeze({ ...(features as Record<string, boolean>) });
}

/**
 * Asks wallet-api itself, past front-api and without a session, for a route of a feature and returns its answer.
 * wallet-api's WalletFeatureGuard refuses a route of a feature that is off with 403 `WalletFeatureDisabled` before the
 * session and the validation, so the answer proves the position of the feature at that route.
 */
export async function walletApiAsk(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  env: WalletApiEnv = 'loc',
): Promise<{ status: number; code?: string }> {
  const response = await fetch(`${SERVICES[env].api}${path}`, {
    method,
    headers: method === 'GET' ? undefined : { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : '{}',
  });
  const text = await response.text();
  let code: string | undefined;
  try {
    const parsed = JSON.parse(text) as { code?: unknown };
    code = typeof parsed.code === 'string' ? parsed.code : undefined;
  } catch {
    code = undefined;
  }
  return { status: response.status, code };
}

/**
 * A POST of a JSON body to wallet-api itself, past front-api, without a session unless `authorization` names one; `path`
 * starts with `/v1/wallet/`.
 */
export async function walletApiPost(
  path: string,
  body: unknown,
  env: WalletApiEnv = 'loc',
  authorization?: string,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${SERVICES[env].api}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(authorization === undefined ? {} : { authorization }) },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: text };
  }
}

/** Runs one query against wallet-api's database as its schema owner. */
export async function walletDb<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
  env: WalletApiEnv = 'loc',
): Promise<T[]> {
  const client = new Client({ connectionString: SERVICES[env].pg, ssl: false });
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
export async function walletSyncHealth(env: WalletApiEnv = 'loc'): Promise<WalletSyncHealth> {
  const response = await fetch(`${SERVICES[env].sync}/health`);
  return (await response.json()) as WalletSyncHealth;
}

/** Waits until the latest run of the sync job `job` succeeded (its `lastError` is cleared by a success). */
export async function waitForSyncJobSuccess(
  job: string,
  timeoutMs = 200_000,
  env: WalletApiEnv = 'loc',
): Promise<void> {
  await waitFor(
    `the sync job ${job} of wallet-api ${env} to succeed`,
    () => walletSyncHealth(env),
    (health) =>
      health.jobs.some((entry) => entry.job === job && entry.lastError === null && entry.lastSuccessAt !== null),
    timeoutMs,
  );
}

/**
 * Waits until the latest run of the sync job `job` (for example `price-history-1d`) failed with an error other
 * than `previous`, and returns it. A failure stays in the job's state until the next success, so a test that
 * switches from one failure form to the next passes the error it saw last.
 */
export async function waitForSyncJobError(
  job: string,
  previous: string | null = null,
  timeoutMs = 200_000,
  env: WalletApiEnv = 'loc',
): Promise<string> {
  const health = await waitFor(
    `the sync job ${job} of wallet-api ${env} to fail with a new error`,
    () => walletSyncHealth(env),
    (current) =>
      current.jobs.some((entry) => entry.job === job && entry.lastError !== null && entry.lastError !== previous),
    timeoutMs,
  );
  return health.jobs.find((entry) => entry.job === job)?.lastError ?? '';
}

/** Waits until wallet-api's chain index holds at least `height` (the sync service wrote that tip). */
export async function waitForChainTip(height: number, timeoutMs = 60_000, env: WalletApiEnv = 'loc'): Promise<void> {
  await waitFor(
    `the chain tip of wallet-api ${env} to reach ${height}`,
    async () => {
      const rows = await walletDb<{ height: number }>(
        `SELECT height FROM btc_chain_tip WHERE blockchain = $1`,
        [REGTEST],
        env,
      );
      return rows[0]?.height ?? -1;
    },
    (tip) => tip >= height,
    timeoutMs,
  );
}

/**
 * Waits until wallet-api holds the coin of the mined payment `txid` to `address`. The sync service writes the chain tip
 * and the coins of an address apart, so neither waitForChainTip nor waitForAccountSynced says that a payment is there.
 */
export async function waitForConfirmedCoin(
  address: string,
  txid: string,
  timeoutMs = 60_000,
  env: WalletApiEnv = 'loc',
): Promise<void> {
  await waitFor(
    `wallet-api ${env} to store the confirmed coin of ${txid}`,
    () =>
      walletDb(
        `SELECT vout FROM btc_utxo
          WHERE blockchain = $1 AND address = $2 AND txid = $3 AND block_height IS NOT NULL`,
        [REGTEST, address, txid],
        env,
      ),
    (coins) => coins.length > 0,
    timeoutMs,
  );
}

/**
 * Waits until the sync service has read every address the account asked wallet-api about since that request
 * (wallet-api answers such an address as `syncing`, and `prepare` refuses it with 409 AccountSyncPending, until
 * then). A visitor who sends right after a new address appeared meets that refusal; a test that is not about
 * it waits here first.
 */
export async function waitForAccountSynced(
  walletAccountId: string,
  timeoutMs = 60_000,
  env: WalletApiEnv = 'loc',
): Promise<void> {
  await waitFor(
    `the sync service of wallet-api ${env} to read every requested address of the account`,
    async () => {
      const rows = await walletDb<{ pending: number }>(
        `SELECT count(*)::int AS pending
           FROM btc_address_request r
           LEFT JOIN btc_watched_address w ON w.blockchain = r.blockchain AND w.address = r.address
          WHERE r.wallet_account_id = $1 AND r.blockchain = $2
            AND (w.synced_at IS NULL OR w.synced_at < r.first_requested_at)`,
        [walletAccountId, REGTEST],
        env,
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
 * Switches the link between front-api and wallet-api off (`false`) or on (`true`). Off, front-api's connection to
 * wallet-api fails and the browser gets front-api's 503 `wallet-api unavailable`. The DFX API route stays on.
 */
export async function setWalletApiReachable(reachable: boolean, env: WalletApiEnv = 'loc'): Promise<void> {
  await control(`${SERVICES[env].linkControl}/wallet-api`, { reachable });
}

/** Runs `run` while wallet-api is unreachable behind front-api, and always switches it back on. */
export async function whileWalletApiUnreachable<T>(run: () => Promise<T>, env: WalletApiEnv = 'loc'): Promise<T> {
  await setWalletApiReachable(false, env);
  try {
    return await run();
  } finally {
    await setWalletApiReachable(true, env);
  }
}

/** The submit of a signed payment: `<api>/v1/wallet/bitcoin/<blockchain>/submit`. */
export const isSubmit = (url: URL): boolean => /\/v1\/wallet\/bitcoin\/[^/]+\/submit$/.test(url.pathname);

/**
 * Runs `run` and cuts wallet-api off the moment the page submits a signed payment: everything before it (the prepare,
 * the passkey confirmation of the payment while wallet-api has transactionPasskeyConfirmation on) reaches wallet-api, the submit and its
 * retries meet front-api's 503, so nobody can tell whether it was sent. Switches wallet-api back on at the end.
 */
export async function whileSubmitUnreachable<T>(
  page: import('@playwright/test').Page,
  run: () => Promise<T>,
  env: WalletApiEnv = 'loc',
): Promise<T> {
  let cut = false;
  const handler = async (route: import('@playwright/test').Route) => {
    if (!cut && route.request().method() === 'POST') {
      cut = true;
      await setWalletApiReachable(false, env);
    }
    await route.continue();
  };
  await page.route(isSubmit, handler);
  try {
    const result = await run();
    if (!cut) throw new Error('the page submitted no signed payment');
    return result;
  } finally {
    await setWalletApiReachable(true, env);
    await page.unroute(isSubmit, handler);
  }
}

/**
 * Whether the harness's wallet-api of `env` has the feature `name` on, as the app reads it: `features` of
 * GET /v1/wallet/config, an absent switch is off. A feature that spans wallet-api and the app has its switch only in
 * wallet-api (CONTRIBUTING.md, "A feature switch exists only once"), so a case reads it here, never from test.json.
 */
export async function walletApiFeature(name: string, env: WalletApiEnv = 'loc'): Promise<boolean> {
  const answer = await walletApiGet('/v1/wallet/config', env);
  if (answer.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${answer.status}`);
  return (answer.body as { features?: Record<string, unknown> } | null)?.features?.[name] === true;
}

/**
 * Every wallet-api of the harness whose GET /v1/wallet/config a case reads: those of {@link WalletApiEnv},
 * `wallet-api-stg` behind the STG build (`stg`, E2E_WALLET_API_STG_URL of compose.tests.yml) and `wallet-api-locstg`
 * behind the isolated loc build of STG's profile (`locstg`, compose.yml). The names `stg`, `dev`, `locdev` and `locstg`
 * are those of the builds (BuildPage of fixtures/hosted-wallet.ts) whose wallet-api they name.
 */
export type WalletApiConfigEnv = WalletApiEnv | 'stg' | 'locstg';

const CONFIG_URL: Readonly<Record<'stg' | 'locstg', string>> = Object.freeze({
  stg: `${process.env.E2E_WALLET_API_STG_URL ?? 'http://wallet-api-stg:3000'}/v1/wallet/config`,
  locstg: `${process.env.E2E_WALLET_API_LOCSTG_URL ?? 'http://wallet-api-locstg:3000'}/v1/wallet/config`,
});

/** GET /v1/wallet/config of the wallet-api of `env`, as the app of that wallet-api reads it. */
export async function walletApiConfig(env: WalletApiConfigEnv): Promise<unknown> {
  if (env !== 'stg' && env !== 'locstg') {
    const answer = await walletApiGet('/v1/wallet/config', env);
    if (answer.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${answer.status}`);
    return answer.body;
  }
  const response = await fetch(CONFIG_URL[env]);
  if (response.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${env}: HTTP ${response.status}`);
  return response.json();
}

/** Counts the passkey confirmations of a payment the page begins from now on (`prepare/:prepareId/confirm/begin`). */
export function countPaymentConfirmations(page: import('@playwright/test').Page): () => number {
  let begins = 0;
  page.on('request', (request) => {
    if (/\/prepare\/[^/]+\/confirm\/begin$/.test(new URL(request.url()).pathname)) begins += 1;
  });
  return () => begins;
}

/**
 * Runs `run` while the link in front of wallet-api of DEV's profile passes every request to the process of that profile
 * without the DFX link key, on the same database and session secret: wallet-api-dev-unlinked behind wallet-link-dev, or
 * wallet-api-locdev-unlinked behind wallet-link-locdev for the isolated loc build (compose.yml); always switches back.
 */
export async function whileWalletApiDevUnlinked<T>(run: () => Promise<T>, env: 'dev' | 'locdev' = 'dev'): Promise<T> {
  await control(`${SERVICES[env].linkControl}/wallet-api`, { upstream: 'alternate' });
  try {
    return await run();
  } finally {
    await control(`${SERVICES[env].linkControl}/wallet-api`, { upstream: 'primary' });
  }
}

/**
 * Runs `run` while the link between front-api-dev and wallet-api in DEV passes every request to the wallet-api process
 * in DEV in the shared Waystone mode (wallet-api-dev-waystone, compose.yml), the same image on the same database and
 * session secret; always switches back to wallet-api-dev.
 */
export async function whileWalletApiDevWaystone<T>(run: () => Promise<T>): Promise<T> {
  await control(`${SERVICES.dev.linkControl}/wallet-api`, { upstream: 'waystone' });
  try {
    return await run();
  } finally {
    await control(`${SERVICES.dev.linkControl}/wallet-api`, { upstream: 'primary' });
  }
}

/** The block height the starting condition of the Waystone network names (any height; nothing reads blocks here). */
const WAYSTONE_NETWORK_HEIGHT = 200;

type WaystoneNodeStateRow = {
  status: string;
  height: number | null;
  reason: string | null;
  checked_at: Date;
  rules_version?: number;
  rules_checked_at?: Date | null;
};

/** How often withWaystoneNetworkUp writes the row again: well within wallet-api's 60 s (NODE_STATE_MAX_AGE_SECONDS). */
const WAYSTONE_NETWORK_REFRESH_MS = 15_000;

/**
 * Runs `run` with the starting condition of a Waystone network that is up: the one row of `waystone_node_state` in
 * wallet-api's database in DEV says `ok`, checked now. In production the sync service writes that row from the node it
 * reads, every few seconds; the harness has no Waystone node and runs no sync service in the shared mode, so nothing else
 * writes it here. wallet-api admits a registration only while the row is younger than 60 s (NODE_STATE_MAX_AGE_SECONDS
 * of wallet-api src/waystone/live/live.service.ts), so the row is written before `run` and again every
 * WAYSTONE_NETWORK_REFRESH_MS while it runs, whatever the visitor's steps take. It is the visitor's starting condition,
 * never an outcome: the address, the grant and everything else the registration writes come from wallet-api. The timer
 * ends and the row as it was before (or its absence) is put back in a `finally`.
 *
 * A wallet-api with rules generations counts only a check of its own generation: `rules_version` of the standard
 * (`rulesVersion`, read from its pinned copy) and `rules_checked_at` equal to `checked_at`. The row carries them where the table has the columns; a wallet-api without
 * them reads the row as before.
 */
export async function withWaystoneNetworkUp<T>(run: () => Promise<T>): Promise<T> {
  const ruled =
    (
      await walletDb(
        `SELECT 1 FROM information_schema.columns
          WHERE "table_schema" = current_schema() AND "table_name" = 'waystone_node_state'
            AND "column_name" = 'rules_checked_at'`,
        [],
        'dev',
      )
    ).length === 1;
  const [before] = await walletDb<WaystoneNodeStateRow>(
    `SELECT "status", "height", "reason", "checked_at"${ruled ? ', "rules_version", "rules_checked_at"' : ''}
       FROM "waystone_node_state" WHERE "id" = 1`,
    [],
    'dev',
  );
  // One statement, so its two times are the same and no read finds the row between two writes.
  const networkUp = async () => {
    await walletDb(
      ruled
        ? `INSERT INTO "waystone_node_state" ("id", "status", "height", "reason", "checked_at", "rules_checked_at",
             "rules_version")
           VALUES (1, 'ok', $1, NULL, now(), now(), $2)
           ON CONFLICT ("id") DO UPDATE SET "status" = 'ok', "height" = $1, "reason" = NULL, "checked_at" = now(),
             "rules_checked_at" = now(), "rules_version" = $2`
        : `INSERT INTO "waystone_node_state" ("id", "status", "height", "reason", "checked_at")
           VALUES (1, 'ok', $1, NULL, now())
           ON CONFLICT ("id") DO UPDATE SET "status" = 'ok', "height" = $1, "reason" = NULL, "checked_at" = now()`,
      ruled ? [WAYSTONE_NETWORK_HEIGHT, waystoneStandard().rulesVersion] : [WAYSTONE_NETWORK_HEIGHT],
      'dev',
    );
  };
  await networkUp();
  // One write at a time: the next is set only after the last one ended.
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();
  // A write that failed fails the case once `run` ended (the row may have gone stale), never as an unhandled rejection.
  let failed: unknown;
  const schedule = () => {
    timer = setTimeout(() => {
      writing = networkUp()
        .catch((error: unknown) => {
          failed ??= error;
        })
        .finally(() => {
          if (!ended) schedule();
        });
    }, WAYSTONE_NETWORK_REFRESH_MS);
  };
  schedule();
  try {
    const result = await run();
    if (failed !== undefined) throw failed;
    return result;
  } finally {
    ended = true;
    clearTimeout(timer);
    await writing;
    if (before) {
      await walletDb(
        `UPDATE "waystone_node_state" SET "status" = $1, "height" = $2, "reason" = $3, "checked_at" = $4 WHERE "id" = 1`,
        [before.status, before.height, before.reason, before.checked_at],
        'dev',
      );
      if (ruled) {
        await walletDb(
          `UPDATE "waystone_node_state" SET "rules_version" = $1, "rules_checked_at" = $2 WHERE "id" = 1`,
          [before.rules_version, before.rules_checked_at],
          'dev',
        );
      }
    } else {
      await walletDb(`DELETE FROM "waystone_node_state" WHERE "id" = 1`, [], 'dev');
    }
  }
}

/**
 * Runs `run` while wallet-api's database in DEV refuses every new Waystone live address: a `CHECK (false) NOT VALID`
 * constraint on `waystone_live_address`, as the diagnostic case of passkey-wallet.spec.ts does on `passkey_diagnostic`.
 * The registration's transaction fails, so wallet-api answers 500 and writes neither the address nor a grant. The
 * constraint is dropped in a `finally`; one a case that timed out before its `finally` left behind (a stack used again)
 * is dropped first.
 */
export async function whileWaystoneAddressRefused<T>(run: () => Promise<T>): Promise<T> {
  await walletDb(
    `ALTER TABLE "waystone_live_address" DROP CONSTRAINT IF EXISTS "e2e_refuse_waystone_address"`,
    [],
    'dev',
  );
  await walletDb(
    `ALTER TABLE "waystone_live_address" ADD CONSTRAINT "e2e_refuse_waystone_address" CHECK (false) NOT VALID`,
    [],
    'dev',
  );
  try {
    return await run();
  } finally {
    await walletDb(
      `ALTER TABLE "waystone_live_address" DROP CONSTRAINT IF EXISTS "e2e_refuse_waystone_address"`,
      [],
      'dev',
    );
  }
}

/** The Waystone live address rows of a wallet account in DEV: what the registration wrote. */
export async function waystoneAddresses(
  walletAccountId: string,
): Promise<{ address: string; stable: boolean; key_type: string }[]> {
  return walletDb(
    `SELECT "address", "stable", "key_type" FROM "waystone_live_address" WHERE "wallet_account_id" = $1`,
    [walletAccountId],
    'dev',
  );
}

/** An earlier stable Waystone address of an account and its grant, as `withEarlierWaystoneAddress` wrote them. */
export interface EarlierWaystoneAddress {
  address: string;
  scriptPubKey: string;
  grantTxid: string;
}

/** The 32 characters of bech32 (BIP-173). */
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** `n` random bytes as lower-case hex. */
function randomHex(n: number): string {
  return randomBytes(n).toString('hex');
}

/**
 * Writes the starting state of an account from rules generation 2: the stable address of its triple key (key version
 * 0xa7, control block `c3`) in `waystone_live_address`, and its welcome grant, paid and confirmed, in `waystone_grant`.
 * That is what such an account holds in DEV after an earlier wallet registered its address and got its grant
 * (wallet-api#224); the harness has no node, so the grant's payment is a row too. The key type has the same name as
 * today's, so only the generation tells the two addresses apart: `rules_version` 2, the default of the column where
 * wallet-api has it. It is the visitor's starting state (CONTRIBUTING.md, "Real tests"), never the outcome: what the
 * visitor's next opening does with it (the current address, the archived earlier address, the grant of the new
 * generation) is written by wallet-api. The values are random per call, in the shapes wallet-api stores; nothing is ever
 * signed for them.
 */
export async function withEarlierWaystoneAddress(walletAccountId: string): Promise<EarlierWaystoneAddress> {
  // The prefixes of an output are the same in both generations.
  const { addressPrefix, scriptPubKeyPrefix } = waystoneStandard().output;
  const program = randomHex(32);
  // The three x-only keys of generation 2: secp256k1 (32), secp521r1 (66) and SHRINCS (48).
  const publicKey = randomHex(32 + 66 + 48);
  const earlier: EarlierWaystoneAddress = {
    // A regtest P2MR address in form only (bech32 characters): wallet-api stores the address it was given and never
    // decodes a stored one.
    address: `${addressPrefix}${[...randomBytes(56)].map((byte) => BECH32_CHARSET[byte % 32]).join('')}`,
    scriptPubKey: `${scriptPubKeyPrefix}${program}`,
    grantTxid: randomHex(32),
  };
  await walletDb(
    `INSERT INTO "waystone_live_address" ("wallet_account_id", "key_type", "public_key", "address", "script_pubkey",
       "leaf_script", "control_block", "key_version", "stable")
     VALUES ($1, 'secp256k1+secp521r1+shrincs', $2, $3, $4, $5, 'c3', 167, true)`,
    [walletAccountId, publicKey, earlier.address, earlier.scriptPubKey, `4c93a7${publicKey}ac`],
    'dev',
  );
  await walletDb(
    `INSERT INTO "waystone_grant" ("id", "wallet_account_id", "address", "script_pubkey", "status", "txid", "signed_tx",
       "fee_sats", "block_hash", "height", "signed_at", "submitted_at", "submit_count")
     VALUES (gen_random_uuid(), $1, $2, $3, 'confirmed', $4, $5, 1000, $6, 150, now(), now(), 1)`,
    [walletAccountId, earlier.address, earlier.scriptPubKey, earlier.grantTxid, randomHex(120), randomHex(32)],
    'dev',
  );
  return earlier;
}

/** The addresses of earlier generations wallet-api archived for an account when its current address replaced them. */
export async function waystoneRetiredAddresses(
  walletAccountId: string,
): Promise<{ address: string; key_type: string; stable: boolean; funded: boolean }[]> {
  return walletDb(
    `SELECT "address", "key_type", "stable", "funded" FROM "waystone_retired_address" WHERE "wallet_account_id" = $1`,
    [walletAccountId],
    'dev',
  );
}

/** The welcome grant rows of a wallet account in DEV: what the registration wrote. */
export async function waystoneGrants(
  walletAccountId: string,
): Promise<{ address: string; status: string; amount_sats: string }[]> {
  return walletDb(
    `SELECT "address", "status", "amount_sats" FROM "waystone_grant" WHERE "wallet_account_id" = $1`,
    [walletAccountId],
    'dev',
  );
}

/**
 * Puts the link of `env` back into its normal state: wallet-api reachable and the requests passed to its own wallet-api
 * (upstream `primary`). For the beforeEach of a case, so that a case that was ended before its own clean-up (a timeout
 * inside whileWalletApiUnreachable, whileWalletApiDevUnlinked or whileWalletApiDevWaystone) leaves no later case on an
 * unreachable, the unlinked or the Waystone wallet-api.
 */
export async function resetWalletLink(env: WalletApiEnv = 'loc'): Promise<void> {
  await control(`${SERVICES[env].linkControl}/wallet-api`, { reachable: true, upstream: 'primary' });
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

/** Makes the price source answer every price series as it answers the current price. */
export async function resetPriceSeries(): Promise<void> {
  await control(`${PRICE_MOCK_CONTROL_URL}/history-modes`, {});
}

/**
 * Runs `run` while the price source answers requests for the price series of the given lengths in days (as the sync
 * service asks for them: 1, 7, 30, 365) with a failure each, and always restores valid answers. Current prices stay
 * valid.
 */
export async function whilePriceSeries<T>(
  modes: Record<string, Exclude<PriceMockMode, 'ok'>>,
  run: () => Promise<T>,
): Promise<T> {
  await control(`${PRICE_MOCK_CONTROL_URL}/history-modes`, modes);
  try {
    return await run();
  } finally {
    await resetPriceSeries();
  }
}

/** The account wallet-api keeps for a passkey credential (base64url credential id). */
export async function walletAccountOfCredential(
  credentialId: string,
  env: WalletApiEnv = 'loc',
): Promise<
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
    env,
  );
  return rows[0];
}

/** The addresses an account registered (`PUT /v1/wallet/addresses`), by chain. */
export async function registeredAddresses(
  walletAccountId: string,
  env: WalletApiEnv = 'loc',
): Promise<Record<string, string>> {
  const rows = await walletDb<{ chain: string; address: string }>(
    `SELECT chain, address FROM passkey_address WHERE wallet_account_id = $1`,
    [walletAccountId],
    env,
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
export async function outgoingTransactions(
  walletAccountId: string,
  env: WalletApiEnv = 'loc',
): Promise<OutgoingTransaction[]> {
  return walletDb<OutgoingTransaction>(
    `SELECT txid, status, amount::text, fee::text, destination, block_height
       FROM btc_outgoing_transaction WHERE wallet_account_id = $1 AND blockchain = $2 ORDER BY created_at DESC`,
    [walletAccountId, REGTEST],
    env,
  );
}
