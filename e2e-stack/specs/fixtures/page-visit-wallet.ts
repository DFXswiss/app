/**
 * The starting state of response-times.spec.ts for a page of the passkey wallet (`"as": "wallet"` in page-visits.json):
 * a new open wallet that holds one payment and some Lightning, signed in to DFX with an account that may trade.
 *
 * The small stack (scripts/page-stack.sh) runs wallet-api without its sync service, a chain and a price source, so the
 * rows the sync service writes in the background are written here, all synthetic. Every answer to the page itself comes
 * from wallet-api and the DFX API.
 */

import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Page } from '@playwright/test';
import { decodeJwtPayload } from './auth';
import { segwitV0Address } from './bip84';
import { queryRows } from './db';
import { createBankAccount, createSupportIssue, ensurePersonalDataComplete, trackRow } from './factories';
import {
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  openWallet,
  PASSKEY_PAGE_ORIGIN,
  registerWallet,
} from './passkey-wallet';
import { testEmail } from './test-data';
import { REGTEST, waitFor, walletAccountOfCredential, walletDb } from './wallet-api';

const CHAIN_SATS = 250_000;
const LIGHTNING_SATS = 100_000;
const PRICES = { chf: 80_000, eur: 85_000, usd: 90_000 };
const TIP = 200;
const PAID_AT = TIP - 10;
// The text of /wallet/support/ticket in page-visits.json.
const TICKET_MESSAGE = 'Where is my payment?';
// The sync service writes these rows again and again; written once, they have to stay fresh until the case is over.
const FRESH = `now() + interval '10 minutes'`;
// The chart periods with their steps and points (wallet-api, src/portfolio/portfolio-model.ts).
const PERIODS = `(VALUES ('1d', interval '15 minutes', 96), ('1w', interval '2 hours', 84), ('1m', interval '8 hours', 90),
  ('1y', interval '4 days', 91), ('all', interval '32 days', 100)) AS p(name, step, points)`;

const hex = (bytes: number): string => randomBytes(bytes).toString('hex');
const sha256 = (data: Buffer): Buffer => createHash('sha256').update(data).digest();

interface Account {
  receiveAddress: string;
  history: { historyId?: string }[];
}

/** wallet-api's next answer about the Bitcoin account of the open wallet, which names all its addresses. */
async function nextAccount(page: Page): Promise<Account> {
  const response = await page.waitForResponse((answer) => answer.url().endsWith(`/bitcoin/${REGTEST}/account`));
  return (await response.json()) as Account;
}

async function writeChainAndPrices(): Promise<void> {
  await walletDb(
    `INSERT INTO btc_chain_tip (blockchain, height, hash, node_height, synced_at) VALUES ($1, $2, $3, $2, ${FRESH})
     ON CONFLICT (blockchain) DO UPDATE SET synced_at = ${FRESH}`,
    [REGTEST, TIP, hex(32)],
  );
  await walletDb(
    `INSERT INTO btc_fee_estimate (blockchain, estimates, synced_at)
     VALUES ($1, '{"1": 4, "3": 3, "6": 2, "144": 1}', ${FRESH})
     ON CONFLICT (blockchain) DO UPDATE SET synced_at = ${FRESH}`,
    [REGTEST],
  );
  for (const [currency, price] of Object.entries(PRICES)) {
    await walletDb(
      `INSERT INTO price_quote (asset, currency, price, source_time, synced_at) VALUES ('btc', $1, $2, now(), ${FRESH})
       ON CONFLICT (asset, currency) DO UPDATE SET synced_at = ${FRESH}`,
      [currency, price],
    );
    await walletDb(
      `INSERT INTO price_point (asset, currency, resolution, time, price, synced_at)
       SELECT 'btc', $1, p.name, now() - n * p.step, $2::float8 * (1 + 0.02 * sin(n)), ${FRESH}
       FROM ${PERIODS}, generate_series(0, p.points - 1) n`,
      [currency, price],
    );
  }
}

/**
 * Ends every comparison with the source a page orders (wallet-api, POST wallet/balances/reload and, where it serves it,
 * wallet/prices/reload) together with its request: the sync service does it once it has read the source, and the page
 * says that it compares until then. wallet-api clears the end in a trigger of its own; triggers of one event run in the
 * order of their names, so this one runs after it. The time a source takes is not in the measured time, as with the
 * other stand-ins of the stack.
 */
async function endReloads(): Promise<void> {
  // `result` is a column of the prices alone; a key that is no column of the table is ignored.
  await walletDb(
    `CREATE OR REPLACE FUNCTION page_visit_reload_done() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN
       RETURN jsonb_populate_record(NEW, jsonb_build_object('done_at', clock_timestamp(), 'result', 'unchanged'));
     END $$`,
  );
  const tables = await walletDb<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = current_schema() AND tablename IN ('balance_reload', 'asset_price_reload')`,
  );
  for (const { name } of tables) {
    await walletDb(
      `CREATE OR REPLACE TRIGGER page_visit_reload_done BEFORE INSERT OR UPDATE OF requested_at ON ${name}
       FOR EACH ROW EXECUTE FUNCTION page_visit_reload_done()`,
    );
  }
}

/** A confirmed payment of CHAIN_SATS to `address`, a P2WPKH address of regtest, from an output that never existed. */
async function writePayment(accountId: string, address: string): Promise<void> {
  // Behind `bcrt1q`: the 20 bytes of the key hash as 32 characters of 5 bits each, then the checksum.
  const bits = Array.from(address.slice(6, 38), (char) =>
    'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.indexOf(char).toString(2).padStart(5, '0'),
  ).join('');
  const script = `0014${BigInt(`0b${bits}`).toString(16).padStart(40, '0')}`;
  const value = Buffer.alloc(8);
  value.writeBigUInt64LE(BigInt(CHAIN_SATS));
  const raw = `0200000001${hex(32)}0000000000ffffffff01${value.toString('hex')}16${script}00000000`;
  const txid = sha256(sha256(Buffer.from(raw, 'hex')))
    .reverse()
    .toString('hex');
  await walletDb(
    `INSERT INTO btc_transaction
       (blockchain, txid, raw_hex, block_height, block_hash, block_time, fee, vsize, status, synced_at)
     VALUES ($1, $2, $3, $4, $5, now() - interval '2 days', 500, $6, 'confirmed', now())`,
    [REGTEST, txid, raw, PAID_AT, hex(32), raw.length / 2],
  );
  await walletDb(
    `INSERT INTO btc_address_transaction (blockchain, address, txid, received, sent, block_height, block_time)
     VALUES ($1, $2, $3, $4, 0, $5, now() - interval '2 days')`,
    [REGTEST, address, txid, CHAIN_SATS, PAID_AT],
  );
  await walletDb(
    `INSERT INTO btc_utxo (blockchain, txid, vout, address, value, script, block_height, synced_at)
     VALUES ($1, $2, 0, $3, $4, $5, $6, now())`,
    [REGTEST, txid, address, CHAIN_SATS, script, PAID_AT],
  );
  await walletDb(`UPDATE btc_watched_address SET confirmed_balance = $3 WHERE blockchain = $1 AND address = $2`, [
    REGTEST,
    address,
    CHAIN_SATS,
  ]);
  // Its entry of the merged history (wallet-api, src/sync/dfx/history-matcher.ts).
  const id = `c-${REGTEST}-${txid}`;
  const time = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const leg = { assetId: `${REGTEST}:BTC`, amount: String(CHAIN_SATS / 1e8), direction: 'in' };
  const reference = { networkId: REGTEST, txId: txid };
  const [kind, state] = ['receive', 'completed'];
  await walletDb(
    `INSERT INTO wallet_history_entry (wallet_account_id, id, kind, state, time, entry, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      accountId,
      id,
      kind,
      state,
      time,
      { id, kind, state, time, legs: [leg], fiatLegs: [], chainTxIds: [reference], dfxReference: null },
      {
        fees: [],
        rates: [],
        paymentMethod: null,
        times: { created: time, updated: time, completed: time },
        chainTransactions: [{ ...reference, ...leg, synced: true, confirmed: true, blockTime: time }],
        dfx: null,
      },
    ],
  );
}

/** The addresses the wallet asked for so far, read from the chain. */
async function writeSyncedAddresses(accountId: string): Promise<void> {
  await walletDb(
    `UPDATE btc_watched_address w SET status = 'synced', synced_at = now(), synced_tip_height = $2
     FROM btc_address_request r
     WHERE r.wallet_account_id = $1 AND r.blockchain = w.blockchain AND r.address = w.address`,
    [accountId, TIP],
  );
}

/** The value of the wallet and its charts. A test coin does not count beside the Lightning balance. */
async function writePortfolio(accountId: string): Promise<void> {
  const [chain, lightning] = [CHAIN_SATS, LIGHTNING_SATS].map((sats) =>
    Object.values(PRICES).map((price) => Math.round((sats / 1e8) * price * 100) / 100),
  );
  // `wallets_key` as wallet-api reads it back (walletPartsSql): without it the wallet counts as not computed yet.
  await walletDb(
    `INSERT INTO portfolio_account (wallet_account_id, wallets_key, inputs_key, computed_at, checked_at, synced_at,
       total_chf, total_eur, total_usd)
     SELECT $1::uuid, md5(string_agg(part, '|' ORDER BY part)), 'page-visit', now(), ${FRESH}, now(), $2, $3, $4
     FROM (SELECT concat_ws(',', 'r', blockchain, address, extract(epoch FROM first_requested_at)) AS part
           FROM btc_address_request WHERE wallet_account_id = $1::uuid
           UNION ALL SELECT 'k') parts`,
    [accountId, ...lightning],
  );
  await walletDb(
    `INSERT INTO portfolio_holding (wallet_account_id, asset_id, source, state, balance, test_value,
       value_chf, value_eur, value_usd, decimals, price_asset)
     VALUES ($1, '${REGTEST}:BTC', 'chain', 'synced', $2, true, $3, $4, $5, 8, 'btc'),
            ($1, 'Spark:BTC', 'spark', 'synced', $6, false, $7, $8, $9, 8, 'btc')`,
    [accountId, CHAIN_SATS, ...chain, LIGHTNING_SATS, ...lightning],
  );
  await walletDb(
    `INSERT INTO portfolio_total_point (wallet_account_id, resolution, time, value_chf, value_eur, value_usd)
     SELECT $1, p.name, now() - n * p.step, $2::float8 * f, $3::float8 * f, $4::float8 * f
     FROM ${PERIODS}, generate_series(0, p.points - 1) n, LATERAL (SELECT 1 + 0.02 * sin(n) AS f) v`,
    [accountId, ...lightning],
  );
}

function openInApp(page: Page, path: string): Promise<void> {
  return page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/**
 * Opens the wallet's buy page, which signs in to DFX, and gives that account what a quote needs; gives the token of the
 * session.
 */
async function makeTradeReady(page: Page): Promise<string> {
  await openInApp(page, '/wallet/buy');
  const jwt = await waitFor(
    'the DFX session of the wallet',
    () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken') ?? ''),
    (token) => token !== '',
  );
  const { account, user } = decodeJwtPayload(jwt);
  trackRow('user_data', account);
  await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [
    `${randomInt(36 ** 3)
      .toString(36)
      .padStart(3, '0')}-pvw`,
    user,
  ]);
  await queryRows(
    `UPDATE user_data SET "kycLevel" = 50, "tradeApprovalDate" = now(), "depositLimit" = 1000000, mail = $1 WHERE id = $2`,
    [testEmail('page-visit-wallet'), account],
  );
  await ensurePersonalDataComplete(account as number);
  await createBankAccount(jwt);
  // The address a sale is paid to; the DFX API of the stack has no deposit of this chain left over.
  const [deposit] = await queryRows<{ id: number }>(
    `INSERT INTO deposit (address, blockchains, created, updated) VALUES ($1, $2, now(), now()) RETURNING id`,
    [segwitV0Address('bcrt', randomBytes(20)), REGTEST],
  );
  trackRow('deposit', deposit.id);
  return jwt;
}

/** Chooses the only ticket in the list: the page of a ticket shows the one chosen last, and nothing without one. */
async function chooseTicket(page: Page): Promise<void> {
  await openInApp(page, '/wallet/support');
  await page.getByTestId('wallet-support-tickets').getByRole('button').click();
  // Not exact: the element of a message also holds its time.
  await page.getByText(TICKET_MESSAGE).waitFor();
}

/** The page a visit of the wallet page `name` starts on, with its `text` and `keeps` as in page-visits.json. */
export function walletOrigin(name: string): [path: string, text: string, keeps?: string] {
  // Without a pair to swap (wallet-api's feature `dfxSwap`) /wallet/swap leads to /wallet, so it starts elsewhere too.
  return ['/wallet', '/wallet/swap'].includes(name)
    ? ['/wallet/receive', glassOn() ? 'Copy' : 'Bank purchase']
    : ['/wallet', 'Your assets'];
}

/** Leaves `page` on the page `origin` of the new wallet; gives `path` with the payment it received as its `{txid}`
 *  and Bitcoin as its `{asset}`. */
export async function openPageVisitWallet(page: Page, origin: string, path: string): Promise<string> {
  await writeChainAndPrices();
  await endReloads();
  const device = await installPrfAuthenticator(page);
  await openWallet(page);
  const [created] = await Promise.all([nextAccount(page), registerWallet(page)]);
  const accountId = (await walletAccountOfCredential(await device.onlyCredentialId()))?.wallet_account_id as string;

  await writeSyncedAddresses(accountId);
  await writePayment(accountId, created.receiveAddress);
  await walletDb(
    `INSERT INTO spark_wallet_state (wallet_account_id, status, balance_sats, synced_at) VALUES ($1, 'ready', $2, now())
     ON CONFLICT (wallet_account_id) DO UPDATE SET status = 'ready', balance_sats = $2, synced_at = now()`,
    [accountId, LIGHTNING_SATS],
  );
  const jwt = await makeTradeReady(page);
  if (path.startsWith('/wallet/support'))
    await createSupportIssue(jwt, { tag: 'page-visit-wallet', message: TICKET_MESSAGE });

  // The app reads the bank accounts when a session starts. After the payment the wallet also asks for a further address.
  // Waited for only now that the old document is gone: the browser drops the body of an answer to that one.
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet`, { waitUntil: 'commit' });
  const reloaded = nextAccount(page);
  const login = page.getByRole('button', { name: 'Log in' });
  await login
    .or(page.getByRole('button', { name: 'Settings' }))
    .first()
    .waitFor();
  if (await login.isVisible()) await loginWallet(page);
  const { history } = await reloaded;
  await writeSyncedAddresses(accountId);
  await writePortfolio(accountId);
  if (path === '/wallet/support/ticket') await chooseTicket(page);
  await openInApp(page, origin);
  return path.replace('{txid}', history[0].historyId as string).replace('{asset}', 'BTC');
}
