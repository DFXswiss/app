/**
 * The starting states of page-visits.json: `data` of an entry names a function of PAGE_DATA. It makes the synthetic rows
 * the page shows for `customer`, a new customer of this run, and gives the values of the placeholders in the entry.
 * cleanupCreatedData removes the rows with their customer.
 */

import { createHash } from 'node:crypto';
import { loginAs } from './auth';
import { queryOne, queryRows } from './db';
import {
  createBankAccount,
  createBankTx,
  createBuy,
  createCallQueueEntry,
  createKycStep,
  createMrosCase,
  createPaymentLink,
  createSupportIssue,
  createTransaction,
  createUser,
  syntheticSwissIban,
  trackRow,
  type CreateTransactionOptions,
  type CreateUserResult,
} from './factories';
import { DASHBOARD_ORIGIN } from './hardware-key-dashboard';
import { tokenClaims } from './hardware-key-proof';
import { FakeYubiKey } from './hardware-key-webauthn';
import { mailLoginCode, requestMailLogin } from './mail';
import { lnurlEncode } from './third-party';

type Values = Record<string, string>;

const TAG = 'response-times';
/** The secret of the links in the mails about a transaction; the database holds its hash. */
const ACTION_SECRET = 'ab'.repeat(32);
/** One pixel. */
const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function insert(table: string, row: Record<string, unknown>): Promise<number> {
  const columns = Object.keys(row);
  const inserted = await queryOne<{ id: number }>(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join()})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join()}) RETURNING id`,
    Object.values(row),
  );
  if (!inserted) throw new Error(`no row was written to ${table}`);
  trackRow(table, inserted.id);
  return inserted.id;
}

/** A new customer with KYC level 50, which a bank quote needs. */
export async function createCustomer(): Promise<CreateUserResult> {
  const user = await createUser({ tag: TAG, kycLevel: 50, completePersonalData: true, language: 'EN' });
  // Without a limit of its own the account may trade nothing at this level, so no quote would be made (buy.spec.ts).
  await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
  return user;
}

async function transactionOf(
  { userId, userDataId, jwt }: CreateUserResult,
  state: CreateTransactionOptions['state'],
): Promise<{ uid: string; transactionId: number; bankTxId: number }> {
  const options = { tag: TAG, userId, userDataId, jwt, amount: 187, inputAsset: 'CHF' };
  const { uid, transactionId, bankTxId } = await createTransaction({ ...options, state });
  if (!transactionId || !bankTxId) throw new Error(`the transaction in the state ${state} has no bank transaction`);
  const hash = createHash('sha256').update(ACTION_SECRET).digest('hex');
  await queryRows(`UPDATE transaction SET "actionSecretHash" = $1 WHERE id = $2`, [hash, transactionId]);
  return { uid, transactionId, bankTxId };
}

/** A payment link with an open payment, as the app reads it from the QR code of a shop. */
async function paymentLink({ jwt }: CreateUserResult): Promise<{ lightning: string; paymentLinkId: number }> {
  const { uniqueId, paymentLinkId } = await createPaymentLink(jwt, { tag: TAG, amount: 10 });
  // The app loads a pay request only from the API it is built against (compose.yml, page-stack.sh).
  return { lightning: lnurlEncode(`http://localhost:3000/v1/lnurlp/${uniqueId}`), paymentLinkId };
}

/** The REALU token of the local configuration of the API. */
async function realuAsset(): Promise<number> {
  const asset = await queryOne<{ id: number }>(
    `SELECT id FROM asset WHERE name = 'REALU' AND blockchain = 'Sepolia' AND type = 'Token' ORDER BY id LIMIT 1`,
  );
  if (!asset) throw new Error('the assets hold no REALU token on Sepolia');
  return asset.id;
}

/** A bank payment the RealUnit customer announced for shares, and its transaction where the payment is there. */
async function realUnitBuy({ userId }: CreateUserResult, transactionId?: number): Promise<number> {
  const uid = `RQ${Date.now().toString(36)}${userId}`;
  return insert('transaction_request', {
    ...{ type: 'Buy', isComplete: !!transactionId, isValid: true, uid, userId, routeId: 0, sourceId: 0 },
    ...{ status: transactionId ? 'Completed' : 'WaitingForPayment', targetId: await realuAsset() },
    ...{ amount: 100, estimatedAmount: 10, exchangeRate: 1, rate: 1 },
    ...{ sourcePaymentMethod: 'Bank', targetPaymentMethod: 'Crypto' },
  });
}

async function makeRealUnitCustomer({ userDataId }: CreateUserResult): Promise<void> {
  await queryRows(`UPDATE user_data SET "serviceProviders" = 'RealUnit' WHERE id = $1`, [userDataId]);
}

/**
 * The volume of /hardware-key/approve, an upper bound of what one staff account can realistically have: a key waits only
 * between its registration on the dashboard and its approval or revocation, and one person holds a main YubiKey and a
 * spare. The API reads every key the account ever had, so as many earlier ones are there, and the keys of all other
 * staff accounts share the table. docs/response-time-inventory.md holds the reasoning.
 */
export const WAITING_DASHBOARD_KEYS = 10;
const EARLIER_DASHBOARD_KEYS = 10;
const KEYS_OF_OTHERS = 200;
/** As long as the PEM of an attestation certificate, which the API reads with the key. */
const CERTIFICATE = 'e2e placeholder '.repeat(64);

/** Signs the admin in, whose account gets the keys of the dashboard; the keys of the others belong to `customer`. */
export async function adminWithDashboardKeys(customer: CreateUserResult): Promise<{ jwt: string; account: number }> {
  // First: the sign-in plants the key that proves the session only while the account has no active one.
  const { jwt } = await loginAs('Admin');
  const { account } = tokenClaims(jwt);
  if (account == null) throw new Error('the token of the admin has no account');

  const certificates = { attestation: CERTIFICATE, attestationIntermediate: CERTIFICATE };
  for (let index = 0; index < EARLIER_DASHBOARD_KEYS + WAITING_DASHBOARD_KEYS; index++) {
    const key = new FakeYubiKey();
    const isEarlier = index < EARLIER_DASHBOARD_KEYS;
    await insert('hardware_key', {
      ...{ userDataId: account, method: 'WebAuthn', origin: DASHBOARD_ORIGIN, signCount: 0, ...certificates },
      ...{ fingerprint: key.fingerprint, publicKey: key.publicKeyLine, credentialId: key.id },
      status: isEarlier && index % 2 ? 'Revoked' : 'Active',
      approvedAt: isEarlier ? new Date() : null,
    });
  }
  await queryRows(
    `INSERT INTO hardware_key
       ("userDataId", fingerprint, "publicKey", firmware, serial, attestation, "attestationIntermediate", status, "approvedAt")
     SELECT $1, 'SHA256:${TAG}-' || n, 'ssh-ed25519 ${TAG}', '5.7.4', n, $2, $2, 'Active', now()
     FROM generate_series(1, ${KEYS_OF_OTHERS}) AS n`,
    [customer.userDataId, CERTIFICATE],
  );
  await queryRows('ANALYZE hardware_key');
  return { jwt, account };
}

export const PAGE_DATA = {
  /** The list of /hardware-key/approve, on the account of the admin who opens the page. */
  dashboardKeys: async (customer) => {
    await adminWithDashboardKeys(customer);
    return {};
  },

  account: async ({ userDataId }) => ({ id: `${userDataId}` }),

  accountKycStep: async ({ userDataId }) => {
    const step = await createKycStep(userDataId, { name: 'PersonalData', status: 'InProgress' });
    return { id: `${userDataId}`, stepId: `${step.kycStepId}` };
  },

  accountSupportIssue: async ({ jwt, userDataId }) => {
    const { supportIssueId } = await createSupportIssue(jwt, { tag: TAG });
    return { id: `${userDataId}`, issueId: `${supportIssueId}` };
  },

  /** A support ticket by the number staff open it with. */
  supportIssueOfStaff: async (customer) => {
    await makeRealUnitCustomer(customer);
    return { id: `${(await createSupportIssue(customer.jwt, { tag: TAG })).supportIssueId}` };
  },

  /** The page shows what the search before it left in the session; the API gives no single bank payment. */
  bankTx: async () => {
    const { bankTxId } = await createBankTx({ tag: TAG, type: 'BuyCrypto' });
    const found = { id: bankTxId, accountServiceRef: TAG, amount: 187, currency: 'CHF', type: 'BuyCrypto' };
    return { id: `${bankTxId}`, found: JSON.stringify(found) };
  },

  /** The page takes the transaction of the bank payment. */
  bankTxToReturn: async (customer) => ({ id: `${(await transactionOf(customer, 'pending_buy')).transactionId}` }),

  mrosCase: async ({ userDataId }) => ({ id: `${(await createMrosCase({ userDataId })).mrosId}` }),

  callQueue: async ({ userId, userDataId, jwt }) => {
    await createCallQueueEntry({ tag: TAG, userId, userDataId, jwt });
    return { queue: 'UnavailableSuspicious', userDataId: `${userDataId}` };
  },

  /** What the API writes about the balances every minute, which it does not do on the test stack. */
  financialLog: async () => {
    const asset = await queryOne<{ id: number }>(`SELECT id FROM asset WHERE name = 'ETH' ORDER BY id LIMIT 1`);
    const balance = { plusBalance: 200, plusBalanceChf: 500_000, minusBalance: 100, minusBalanceChf: 250_000 };
    const message = {
      assets: { [`${asset?.id}`]: { priceChf: 2500, plusBalance: { total: 200 }, minusBalance: { total: 100 } } },
      tradings: {},
      balancesByFinancialType: { ETH: balance },
      balancesTotal: { plusBalanceChf: 500_000, minusBalanceChf: 250_000, totalBalanceChf: 250_000 },
    };
    await insert('log', {
      ...{ system: 'LogService', subsystem: 'FinancialDataLog', severity: 'Info', valid: true },
      message: JSON.stringify(message),
    });
    return {};
  },

  realUnitCustomer: async (customer) => {
    await makeRealUnitCustomer(customer);
    return { id: `${customer.userDataId}` };
  },

  realUnitQuote: async (customer) => ({ id: `${await realUnitBuy(customer)}` }),

  realUnitTransaction: async (customer) => {
    const { transactionId } = await transactionOf(customer, 'completed_buy');
    const requestId = await realUnitBuy(customer, transactionId);
    await queryRows(`UPDATE transaction SET "requestId" = $1 WHERE id = $2`, [requestId, transactionId]);
    return { id: `${transactionId}` };
  },

  /** The first holder of page-stack-indexer.js. */
  realUnitHolder: async () => ({ address: `0x${'1'.repeat(40)}` }),

  realUnitPromo: async (customer) => {
    await makeRealUnitCustomer(customer);
    const now = Date.now();
    const promoCodeId = await insert('real_unit_promo_code', {
      ...{ code: `E2E${customer.userId}`, minBuyRealu: 1, redemptionCap: 1, redemptionCount: 1 },
      ...{ validFrom: new Date(now - 24 * 60 * 60 * 1000), validUntil: new Date(now + 24 * 60 * 60 * 1000) },
    });
    const id = await insert('real_unit_code_binding', {
      ...{ userId: customer.userId, kind: 'Promo', promoCodeId, consumedAt: new Date(now) },
      ...{ credited: false, reviewStatus: 'Pending' },
    });
    return { id: `${id}` };
  },

  realUnitReferral: async (customer) => {
    const { userId, userDataId } = customer;
    await makeRealUnitCustomer(customer);
    const host = await createCustomer();
    await makeRealUnitCustomer(host);
    const invite = { hostId: host.userId, userDataId: host.userDataId, guestName: 'E2E Guest', code: `E2E${userId}` };
    const inviteId = await insert('real_unit_invite', { ...invite, status: 'Bound', kind: 'Personal' });
    const binding = { userId, kind: 'Invite', inviteId, consumedAt: new Date(), credited: false };
    return {
      id: `${await insert('real_unit_code_binding', { ...binding, reviewStatus: 'Pending' })}`,
      userDataId: `${userDataId}`,
    };
  },

  /** The account the safe makes gets the next referral code, so there has to be one before. */
  safe: async ({ userId }) => {
    await queryRows(
      `UPDATE "user" SET ref = '000-001' WHERE id = $1 AND NOT EXISTS (SELECT FROM "user" WHERE ref IS NOT NULL)`,
      [userId],
    );
    return {};
  },

  /** The second factor by mail, given within the last hours from the address the customer signs in from. */
  secondFactor: async ({ userId, userDataId }) => {
    const user = await queryOne<{ ip: string }>(`SELECT ip FROM "user" WHERE id = $1`, [userId]);
    await insert('kyc_log', { type: 'TfaLog', comment: 'Basic (Mail)', ipAddress: user?.ip, userDataId });
    return {};
  },

  /** An account that never gave a mail, so the verification asks for it. */
  withoutContactData: async ({ userDataId }) => {
    await queryRows(`UPDATE user_data SET "kycLevel" = 0, mail = NULL WHERE id = $1`, [userDataId]);
    await queryRows(
      `UPDATE kyc_step SET status = 'InProgress', result = NULL WHERE "userDataId" = $1 AND name = 'ContactData'`,
      [userDataId],
    );
    return {};
  },

  /** An account that gave its mail only, so the verification asks for the person. */
  withoutPersonalData: async ({ userDataId }) => {
    const columns = ['accountType', 'firstname', 'surname', 'street', 'location', 'zip', 'phone', 'countryId'];
    const empty = columns.map((column) => `"${column}" = NULL`).join();
    await queryRows(`UPDATE user_data SET "kycLevel" = 10, ${empty} WHERE id = $1`, [userDataId]);
    return {};
  },

  bankAccount: async ({ jwt }) => {
    const iban = syntheticSwissIban();
    await createBankAccount(jwt, { iban });
    return { iban };
  },

  paymentLink: async (customer) => ({ lightning: (await paymentLink(customer)).lightning }),

  /** A printed QR code no shop has taken yet. */
  unassignedPaymentLink: async (customer) => {
    const { lightning, paymentLinkId } = await paymentLink(customer);
    await queryRows(`DELETE FROM payment_link_payment WHERE "linkId" = $1`, [paymentLinkId]);
    await queryRows(`UPDATE payment_link SET status = 'Unassigned' WHERE id = $1`, [paymentLinkId]);
    return { lightning };
  },

  /** A bank payment that waits for its check. */
  pendingBuy: async (customer) => {
    const { uid } = await transactionOf(customer, 'pending_buy');
    return { id: uid, secret: ACTION_SECRET };
  },

  /** A bank payment no route of the customer took, from their own verified account. */
  unassignedPayment: async (customer) => {
    const iban = syntheticSwissIban();
    const { bankAccountId } = await createBankAccount(customer.jwt, { iban });
    await queryRows(`UPDATE bank_data SET approved = true, status = 'Completed' WHERE id = $1`, [bankAccountId]);
    await createBuy(customer.jwt);
    const { uid, transactionId, bankTxId } = await transactionOf(customer, 'bank_tx_only');
    await queryRows(
      `UPDATE bank_tx SET "senderAccount" = $1, "txAmount" = 187, "txCurrency" = 'CHF', type = 'Unknown' WHERE id = $2`,
      [iban, bankTxId],
    );
    return { id: `${transactionId}`, uid, secret: ACTION_SECRET };
  },

  supportIssue: async ({ jwt }) => {
    const { uid } = await createSupportIssue(jwt, { tag: TAG, message: 'Where is my payment?' });
    return { id: uid };
  },

  /** A document the customer handed in for the verification. */
  kycFile: async ({ userDataId }) => {
    const { kycStepId } = await createKycStep(userDataId, { name: 'AdditionalDocuments', sequenceNumber: 900 });
    const user = await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [userDataId]);
    const api = process.env.E2E_API_URL ?? 'http://api:3000';
    const response = await fetch(`${api}/v2/kyc/data/additional/${kycStepId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-kyc-code': `${user?.kycHash}` },
      body: JSON.stringify({ file: `data:image/png;base64,${IMAGE}`, fileName: `${TAG}.png` }),
    });
    if (!response.ok) throw new Error(`the document was refused: ${response.status} ${await response.text()}`);
    const file = await queryOne<{ id: number; uid: string }>(
      `SELECT id, uid FROM kyc_file WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [userDataId],
    );
    if (!file) throw new Error('the API stored no document');
    trackRow('kyc_file', file.id);
    return { id: file.uid };
  },

  /** A second account with the same mail, whose merge the customer has to confirm. */
  accountMerge: async ({ userDataId }) => {
    const second = await createUser({ tag: TAG, language: 'EN' });
    const code = `response-times-${userDataId}`;
    const expiration = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await insert('account_merge', {
      masterId: userDataId,
      slaveId: second.userDataId,
      code,
      expiration,
      reason: 'Mail',
    });
    return { code };
  },

  /** The code of the link in the login mail, good for one sign-in. */
  mailLogin: async ({ mail }) => {
    if (!mail) throw new Error('the customer has no mail address');
    await requestMailLogin(mail);
    return { code: await mailLoginCode(mail) };
  },
} satisfies Record<string, (customer: CreateUserResult) => Promise<Values>>;
