/**
 * Playwright 1.56 project-dependency setup project pattern:
 * playwright.config.ts declares projects[name=setup] with testMatch: /global\.setup\.ts/
 * and the chromium project depends on it. Seeding logic below does not use expect();
 * only the thin `setup(...)` wrapper is required by the project-as-test convention.
 */
import { createHmac } from 'node:crypto';
import { test as setup } from '@playwright/test';
import { ethers } from 'ethers';
import { Client } from 'pg';
import type { ClientConfig } from 'pg';
import { loginAs, signatureLogin, testWallet } from './fixtures/auth';
import { HARDWARE_KEY_STAFF_WALLETS, ROLE_WALLET_INDEX } from './fixtures/test-data';
import { queryOne, withDb } from './fixtures/db';
import { runSwitchSet } from './fixtures/feature-switches';
import { checkSwitchSetOfTheBuilds } from './fixtures/switch-set-of-builds';
import { ensurePasskeyPage } from './passkey-virtual-authenticator';

const EVM_BLOCKCHAINS = 'Ethereum;Sepolia;BinanceSmartChain;Arbitrum;Optimism;Polygon;Base;Gnosis;Haqq';

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

function depositMnemonic(): string {
  const seed = process.env.E2E_EVM_DEPOSIT_SEED;
  if (!seed) {
    throw new Error(
      'E2E_EVM_DEPOSIT_SEED is not set (expected a dedicated, deterministic test mnemonic set via compose.tests.yml — not the well-known public Hardhat/Anvil test mnemonic)',
    );
  }
  return seed;
}

function dbConfig(): ClientConfig {
  return {
    host: process.env.E2E_PG_HOST ?? 'sql-dfx-api-loc',
    port: Number(process.env.E2E_PG_PORT ?? '5432'),
    user: process.env.E2E_PG_USER ?? 'sa',
    password: process.env.E2E_PG_PASSWORD ?? 'LocalDev2026',
    database: process.env.E2E_PG_DATABASE ?? 'dfx',
    ssl: false as const,
  };
}

/**
 * Number of EVM deposit addresses to seed. api/scripts/setup.js seeds only 5 (indices 0..4),
 * enough for manual local dev, but that pool is shared read/write by every spec file in a single
 * e2e run — 11 suites, several calling createSell/createSwap, each of which consumes one unused
 * deposit via requireUnusedDeposit() — and 5 is exhausted after a handful of calls. Each address
 * costs one HD derivation plus one idempotent INSERT, so 200 is still cheap up front and takes
 * "ran out of deposits mid-suite" off the table for the foreseeable size of this suite.
 */
const DEPOSIT_ADDRESS_POOL_SIZE = 200;

/**
 * Mirrors api/scripts/setup.js:256-339, with one deliberate difference:
 * 1) Signature-login an admin wallet derived from E2E_EVM_DEPOSIT_SEED at index 0
 * 2) UPDATE "user" SET role = 'Admin' for that address
 * 3) Idempotently insert deposit addresses for indices 0..DEPOSIT_ADDRESS_POOL_SIZE-1 — the api
 *    script only seeds 5 (enough for manual local dev); this harness seeds a much larger pool
 *    (see DEPOSIT_ADDRESS_POOL_SIZE) because 11 e2e suites share one pool in a single run.
 */
async function seedDepositAddresses(): Promise<void> {
  const mnemonic = depositMnemonic();
  const adminWallet = ethers.Wallet.fromMnemonic(mnemonic, "m/44'/60'/0'/0/0");
  const base = apiBase();

  const signRes = await fetch(`${base}/v1/auth/signMessage?address=${encodeURIComponent(adminWallet.address)}`);
  if (!signRes.ok) {
    throw new Error(`global.setup signMessage failed: ${signRes.status} ${await signRes.text()}`);
  }
  const { message } = (await signRes.json()) as { message: string };
  const signature = await adminWallet.signMessage(message);

  const authRes = await fetch(`${base}/v1/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: adminWallet.address, signature }),
  });
  if (!authRes.ok) {
    throw new Error(`global.setup POST /v1/auth failed: ${authRes.status} ${await authRes.text()}`);
  }

  const client = new Client(dbConfig());
  await client.connect();
  try {
    await client.query('UPDATE "user" SET role = $1 WHERE address = $2', ['Admin', adminWallet.address]);

    for (let i = 0; i < DEPOSIT_ADDRESS_POOL_SIZE; i++) {
      const hdPath = `m/44'/60'/0'/0/${i}`;
      const wallet = ethers.Wallet.fromMnemonic(mnemonic, hdPath);
      await client.query(
        `INSERT INTO deposit (address, blockchains, "accountIndex", created, updated)
         SELECT $1::text, $2::text, $3::int, NOW(), NOW()
         WHERE NOT EXISTS (SELECT 1 FROM deposit WHERE address = $1)`,
        [wallet.address, EVM_BLOCKCHAINS, i],
      );
    }
  } finally {
    await client.end();
  }
}

/**
 * Staff KYC clearance is seeded for the eight harness roles listed below and for the staff wallets of
 * hardware-key.spec.ts (HARDWARE_KEY_STAFF_WALLETS). A Partner does not need it on the Partner routes;
 * an Admin or SuperAdmin does (the API's staff path there answers STAFF_KYC_REQUIRED and reports
 * canManagePartnerOnboardingFee as false without it), so SuperAdmin is seeded as well.
 *
 * Elevated endpoints (Admin/Compliance/Support/RealUnit/Debug) require both a non-empty
 * user_data.verifiedName (set by loginAs) AND the account's user_data.id in the in-memory
 * HasStaffKycClearance set. That set is populated by ProcessService.resyncStaffKycClearance
 * every ~30s from the staffKycClearance setting row, in each API process for itself. We write that
 * setting ourselves (instead of waiting for the once-a-minute
 * StaffKycClearanceService.syncStaffKycClearance cron) and then wait until every seeded account
 * of a gated role is cleared in every API process the specs use (waitForStaffKycClearance). One
 * cleared account does not speak for the others: the cron can run in the middle of this seeding and
 * store a list of only the accounts that exist by then.
 */
async function seedStaffKycClearance(): Promise<void> {
  const roles = ['User', 'Admin', 'SuperAdmin', 'Compliance', 'Support', 'Marketing', 'RealUnit', 'Debug'] as const;
  const userDataIds = new Set<number>();
  const accounts: ClearanceAccount[] = [];

  for (const role of roles) {
    const { userId, wallet } = await loginAs(role);
    const row = await queryOne<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE id = $1`,
      [userId],
    );
    if (!row?.userDataId) {
      throw new Error(`seedStaffKycClearance: no userDataId for role ${role} (user id ${userId}) after loginAs`);
    }
    userDataIds.add(row.userDataId);
    if (KYC_GATED_ROLES.has(role)) {
      accounts.push({
        name: `wallet ${ROLE_WALLET_INDEX[role]} (${role}, user_data ${row.userDataId})`,
        token: clearanceProbeToken(wallet.address, userId, row.userDataId),
      });
    }
  }

  // hardware-key.spec.ts gives each case its own staff wallet (the keys of an account outlive a case - an account adds
  // any number of active keys - so each case starts from the key state of its own account);
  // those accounts need the clearance as well. They get their staff role and a verified name here, because the
  // API's clearance job rebuilds the list every minute from exactly those accounts.
  for (const [index, role] of Object.entries(HARDWARE_KEY_STAFF_WALLETS)) {
    const wallet = testWallet(Number(index));
    await signatureLogin(wallet);
    await withDb(async (client) => {
      await client.query('UPDATE "user" SET role = $1 WHERE address = $2', [role, wallet.address]);
      await client.query(
        `UPDATE user_data SET "verifiedName" = $1 WHERE id = (SELECT "userDataId" FROM "user" WHERE address = $2)`,
        ['E2E Test Staff', wallet.address],
      );
    });
    const row = await queryOne<{ id: number; userDataId: number }>(
      `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [wallet.address],
    );
    if (!row?.userDataId) {
      throw new Error(`seedStaffKycClearance: no userDataId for hardware-key wallet ${index} after its login`);
    }
    userDataIds.add(row.userDataId);
    if (KYC_GATED_ROLES.has(role)) {
      accounts.push({
        name: `wallet ${index} (${role}, user_data ${row.userDataId})`,
        token: clearanceProbeToken(wallet.address, row.id, row.userDataId),
      });
    }
  }

  const clearanceValue = JSON.stringify([...userDataIds]);
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO setting (key, value) VALUES ('staffKycClearance', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [clearanceValue],
    );
  });

  await waitForStaffKycClearance(accounts);
}

interface ClearanceAccount {
  /** Wallet index, role and user_data id, for the message of a wait that ran out. */
  name: string;
  /** The probe token of the account (clearanceProbeToken). */
  token: string;
}

/**
 * The seeded roles whose accounts the API's clearance job keeps in the list (ClearanceRelevantRoles of
 * api/src/subdomains/generic/user/models/user/staff-kyc-clearance.service.ts). User and Marketing reach no gated
 * endpoint and drop out of the list with the next run of the job, so nothing waits for them.
 */
const KYC_GATED_ROLES: ReadonlySet<string> = new Set([
  'Admin',
  'SuperAdmin',
  'Compliance',
  'Support',
  'RealUnit',
  'Debug',
]);

/**
 * JWT_SECRET of env/api.env, the throwaway secret with which every API process of the harness signs and checks its
 * tokens. It MUST stay in sync with that file: with another value each probe answers 401 and the setup fails at once.
 */
const STACK_JWT_SECRET = 'e2e-stack-jwt-secret-not-a-real-secret';

/**
 * A token with which the clearance of an account can be asked, signed here instead of by a login. The API judges a
 * token by its claims alone (api/src/shared/auth/jwt.strategy.ts) and the clearance by the account it names, whatever
 * its role (role.guard.ts). Debug is the one gated role that needs no YubiKey proof, so it stands in the claim only:
 * the account keeps its own role and keys, and no login is made whose user POST /v1/auth would answer from its cache
 * for 10 s (userCache in api/src/subdomains/generic/user/models/auth/auth.service.ts).
 */
function clearanceProbeToken(address: string, user: number, account: number): string {
  const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  // Valid for 10 minutes, longer than this setup step may take.
  const claims = { role: 'Debug', address, user, account, ip: '127.0.0.1', iat: issuedAt, exp: issuedAt + 600 };
  const content = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${content}.${createHmac('sha256', STACK_JWT_SECRET).update(content).digest('base64url')}`;
}

/**
 * The API processes whose gated endpoints the specs call; each holds a clearance list of its own. compose.tests.yml
 * names the three further ones of hardware-key.spec.ts; scripts/page-stack.sh starts the api process alone.
 */
function clearanceProcesses(): [name: string, base: string][] {
  const further: [string, string | undefined][] = [
    ['api-webauthn', process.env.E2E_WEBAUTHN_API_URL],
    ['api-switch-off', process.env.E2E_SWITCH_OFF_API_URL],
    ['api-approval', process.env.E2E_APPROVAL_API_URL],
  ];
  return [['api', apiBase()], ...further.filter((entry): entry is [string, string] => !!entry[1])];
}

// The list can be stale until the clearance job ran again (every 60 s, up to 30 s jitter) and each process loaded it
// (every 30 s, up to 15 s jitter): 135 s and some room.
const CLEARANCE_TIMEOUT_MS = 150_000;
const CLEARANCE_POLL_INTERVAL_MS = 2_500;

/**
 * Waits until every account is cleared in every API process: GET /v1/support/0/scorechain (entry roles Compliance and
 * Debug) answers 200 instead of 403 STAFF_KYC_REQUIRED. It lists the screenings of the account in the path; there is no
 * account 0, so the list is empty and no row is read or written. Any other answer fails at once. The one deadline bounds
 * every request with its body and every pause, so a request that hangs ends the wait too. A wait that runs out names
 * every probe still outstanding: the account with its role, the process, and what became of it.
 */
async function waitForStaffKycClearance(accounts: ClearanceAccount[]): Promise<void> {
  const deadline = Date.now() + CLEARANCE_TIMEOUT_MS;

  const outstanding = await Promise.all(
    clearanceProcesses().map(async ([apiProcess, base]) => {
      const name = (list: ClearanceAccount[], state: string) =>
        list.map((account) => `${account.name} at ${apiProcess}: ${state}`);
      let waiting = accounts;
      for (;;) {
        const refused: ClearanceAccount[] = [];
        for (const [index, account] of waiting.entries()) {
          const isAccountCleared = await isCleared(account, apiProcess, base, deadline);
          if (isAccountCleared === undefined) {
            return [
              ...name(refused, 'STAFF_KYC_REQUIRED'),
              ...name([account], 'no answer in time'),
              ...name(waiting.slice(index + 1), 'not asked any more in the last round'),
            ];
          }
          if (!isAccountCleared) refused.push(account);
        }
        waiting = refused;
        if (!waiting.length) return [];
        const pause = Math.min(CLEARANCE_POLL_INTERVAL_MS, Math.max(0, deadline - Date.now()));
        await new Promise((r) => setTimeout(r, pause));
        if (Date.now() >= deadline) return name(waiting, 'STAFF_KYC_REQUIRED');
      }
    }),
  ).then((lists) => lists.flat());

  if (outstanding.length) {
    throw new Error(
      `waitForStaffKycClearance: after ${CLEARANCE_TIMEOUT_MS / 1000} s these probes are outstanding: ` +
        `${outstanding.join(', ')}. "no answer in time": that request was still open at the end. STAFF_KYC_REQUIRED: the ` +
        'setting staffKycClearance was written by global.setup and is rebuilt every minute by StaffKycClearanceService.syncStaffKycClearance; ProcessService.resyncStaffKycClearance should load it into ' +
        'each API process every ~30 s. One of the two did not run, or the account lost its staff role or verified name.',
    );
  }
}

/** Whether the account is cleared; undefined when the deadline passed before the whole answer was there. */
async function isCleared(
  account: ClearanceAccount,
  apiProcess: string,
  base: string,
  deadline: number,
): Promise<boolean | undefined> {
  const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  let res: Response;
  let body: string;
  try {
    res = await fetch(`${base}/v1/support/0/scorechain`, {
      headers: { Authorization: `Bearer ${account.token}` },
      signal,
    });
    body = await res.text();
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  }
  if (res.status === 200) return true;
  if (res.status === 403 && body.includes('STAFF_KYC_REQUIRED')) return false;
  throw new Error(
    `waitForStaffKycClearance: GET /v1/support/0/scorechain at ${apiProcess} answered ${res.status} for ${account.name}: ${body}`,
  );
}

/**
 * Works around a gap in the API's own master-data seed: the fee table has Base rows but never
 * a ChargebackBase row, so GET /transaction/:id/refund always 500s with "Chargeback base fee
 * is missing" (see api/src/subdomains/supporting/payment/services/fee.service.ts). If the API
 * seed ever adds its own ChargebackBase row, this insert becomes a harmless no-op (WHERE NOT
 * EXISTS) and may then be deleted.
 */
async function seedChargebackBaseFee(): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO fee (label, type, rate, fixed, "blockchainFactor", "payoutRefBonus", active, usages, "txUsages")
       SELECT 'E2E-ChargebackBase', 'ChargebackBase', 0.01, 0, 1, true, true, 0, 0
       WHERE NOT EXISTS (SELECT 1 FROM fee WHERE type = 'ChargebackBase')`,
    );
  });
}

/**
 * Works around a gap in the API's own master-data seed: migration/seed/seed.js's column
 * whitelist for price_rule omits priceTimestamp and referenceId even though both are present
 * in the seed CSV, so every seeded price is born already "stale" (currentPrice set,
 * priceTimestamp NULL). PriceRule.isPriceValid then fails, PricingService falls through to a
 * live external fetch (e.g. Kraken GET /0/public/AssetPairs) that the sandboxed test network
 * cannot reach — which made PUT /v1/buy/paymentInfos hang/fail with "No valid price found".
 *
 * priceTimestamp is set a few hours in the FUTURE rather than now(): Util.secondsDiff returns
 * (Date.now() - from.getTime()) / 1000, so a future timestamp yields a negative elapsed value
 * that always satisfies isPriceValid's `<= priceValiditySeconds + 15` window. That is safe
 * because this setup project runs once fresh per separate `docker compose run --rm tests
 * <file>` process, so the timestamp is renewed at the start of every spec-file invocation
 * and comfortably outlives that run without any mid-suite refresh.
 *
 * referenceId is also backfilled (not just priceTimestamp) for correctness of multi-hop
 * cross-rate chains in PricingService.getPriceRules — a missing referenceId can silently
 * produce a wrong joined rate for pairs that need the chain, not merely slow/fail the
 * request. Values match migration/seed/price_rule.csv exactly (53 of 61 priced rows have a
 * reference; the other 8 are terminal USD→USDT anchors with no further hop).
 *
 * If migration/seed/seed.js is ever fixed to include these columns, this function becomes
 * redundant (idempotent refresh of already-seeded values) and may then be deleted.
 */
async function seedFreshPrices(): Promise<void> {
  // price_rule.id -> asset.id referenceId from migration/seed/price_rule.csv (rows that have one)
  const referenceByPriceRuleId: Record<number, number> = {
    2: 123,
    3: 251,
    6: 123,
    7: 123,
    8: 123,
    9: 123,
    10: 123,
    11: 123,
    12: 123,
    13: 123,
    14: 123,
    16: 123,
    17: 123,
    18: 123,
    19: 123,
    20: 123,
    21: 123,
    22: 123,
    23: 123,
    24: 123,
    25: 123,
    26: 123,
    27: 123,
    28: 123,
    29: 123,
    30: 123,
    31: 123,
    32: 123,
    33: 123,
    34: 123,
    36: 123,
    37: 123,
    39: 123,
    41: 123,
    42: 123,
    43: 123,
    44: 123,
    45: 123,
    46: 123,
    47: 123,
    48: 123,
    49: 334,
    50: 123,
    51: 337,
    52: 123,
    53: 123,
    54: 123,
    55: 123,
    56: 123,
    57: 123,
    58: 123,
    61: 251,
    63: 123,
  };

  await withDb(async (client) => {
    await client.query(
      `UPDATE price_rule
       SET "priceTimestamp" = now() + interval '4 hours'
       WHERE "currentPrice" IS NOT NULL`,
    );

    for (const [id, referenceId] of Object.entries(referenceByPriceRuleId)) {
      await client.query(`UPDATE price_rule SET "referenceId" = $1 WHERE id = $2`, [referenceId, Number(id)]);
    }
  });
}

/**
 * Every app image built with the switch set of the run (E2E_SWITCH_SET, scripts/up.sh): each serves
 * the name of the set it used as /e2e-switch-set.txt (images/frontend/Dockerfile for frontend, frontend-stg,
 * frontend-dev, frontend-locdev and frontend-locstg; images/frontend-widget/Dockerfile; images/frontend-pages/build-all.sh
 * for every build of frontend-pages, so the live one answers). A prebuilt image of another set (E2E_FRONTEND_IMAGE,
 * E2E_WIDGET_IMAGE) would test other positions than the run names, so the run stops here instead.
 */
const APP_BUILDS: Readonly<Record<string, string>> = {
  frontend: process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
  'frontend-widget': process.env.E2E_WIDGET_URL ?? 'http://frontend-widget',
  'frontend-stg': 'http://frontend-stg',
  'frontend-dev': 'http://frontend-dev',
  'frontend-locdev': 'http://frontend-locdev',
  'frontend-locstg': 'http://frontend-locstg',
  'frontend-pages': 'http://frontend-pages',
};

setup('every app image built with the switch set of the run', async () => {
  setup.skip(!!process.env.E2E_MEASURE_PAGES, 'scripts/page-stack.sh serves one build, always the set test');
  await checkSwitchSetOfTheBuilds(APP_BUILDS, runSwitchSet());
});

/**
 * The stack's app at http://localhost:3001, the passkey relying party of the stack's wallet-api. The ci-only passkey
 * specs start this forwarder themselves (openWallet of fixtures/passkey-wallet.ts); a shared spec with a passkey
 * (shared/wallet-z-sell.spec.ts) may start no process, so it is up before any spec runs. It connects on a request only.
 */
setup('the app at the address of the passkey relying party', async () => {
  await ensurePasskeyPage();
});

setup('seed deposit addresses for e2e stack', async () => {
  await seedDepositAddresses();
});

setup('seed staff KYC clearance for e2e roles', async () => {
  setup.skip(process.env.E2E_NO_STAFF === '1', 'scripts/response-times/measure.js: the page needs no staff account');
  // The logins and the whole wait, so that the wait ends with its own message and not with Playwright's.
  setup.setTimeout(CLEARANCE_TIMEOUT_MS + 90_000);
  await seedStaffKycClearance();
});

setup('seed ChargebackBase fee row for refunds', async () => {
  await seedChargebackBaseFee();
});

setup('seed fresh price_rule timestamps for e2e stack', async () => {
  await seedFreshPrices();
});
