import { randomBytes, randomInt } from 'node:crypto';

/**
 * Test-only BIP39 mnemonic for signature-login wallets (testWallet / loginAs).
 * Distinct from E2E_EVM_DEPOSIT_SEED (used only for deposit-address seeding in global.setup).
 * This is a well-known throwaway phrase for local ephemeral stacks — not a secret.
 */
export const TEST_WALLET_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

/**
 * Fixed, non-overlapping HD wallet indices per elevated role.
 * Index 0 is reserved for the default testWallet() / signatureLogin() used by smoke and authedPage.
 * Source of role string values: api/src/shared/auth/user-role.enum.ts (UserRole enum).
 */
export const ROLE_WALLET_INDEX = {
  User: 1,
  Admin: 2,
  Compliance: 3,
  Support: 4,
  Marketing: 5,
  RealUnit: 6,
  // 7 is free: it belonged to a role the API no longer has (DFXswiss/backend#7348).
  Debug: 8,
  SuperAdmin: 9,
  // The role of the onboarding-fee dashboard.
  VipPartner: 10,
} as const;

/**
 * HD wallet indices of hardware-key.spec.ts with the staff role of their case, one account per case. global.setup
 * gives them that role and a verified name, so the API's staff KYC clearance (rebuilt every minute from the staff
 * accounts with a verified name) keeps them.
 */
export const HARDWARE_KEY_STAFF_WALLETS = {
  80: 'Compliance',
  81: 'Compliance',
  82: 'Admin',
  83: 'Compliance',
  84: 'Admin',
  85: 'Compliance',
  86: 'Admin',
  87: 'Compliance',
  88: 'Support',
  89: 'Compliance',
  90: 'Compliance',
  91: 'Admin',
  92: 'Compliance',
  93: 'Compliance',
  94: 'Compliance',
  95: 'Compliance',
  96: 'Compliance',
  97: 'Compliance',
  98: 'Compliance',
  99: 'Compliance',
  // 100 and above belong to the factory wallets (factories.ts)
  70: 'Compliance',
  71: 'Compliance',
  72: 'Compliance',
  73: 'Admin',
  74: 'Compliance',
  75: 'Compliance',
  76: 'Admin',
  77: 'Compliance',
  78: 'RealUnit',
  79: 'Compliance',
  // 50 to 61 belong to auth.spec.ts
  62: 'Compliance',
  63: 'Compliance',
  64: 'Compliance',
  65: 'Compliance',
  66: 'Compliance',
  67: 'Compliance',
  68: 'Compliance',
  69: 'Compliance',
  // 17 to 19 and 32 to 34: a computer with an outdated helper (its status lists no registration namespace, or it
  // refuses that namespace): the own Pending YubiKey on the sign-in (17), a further YubiKey on /hardware-key/add (18,
  // 19), the sign-in with a key of the account (32) and the first YubiKey of an account (33, 34)
  17: 'Compliance',
  18: 'Compliance',
  19: 'Compliance',
  32: 'Compliance',
  33: 'Compliance',
  34: 'Compliance',
  // 35: an account whose keys are WebAuthn credentials only, on a computer with the helper
  35: 'Compliance',
  // 36 and 37: a pending admin session on /buy and on /account goes to the staff sign-in and comes back (describe
  // 'pending session')
  36: 'Admin',
  37: 'Admin',
  // 38 and 39: the switch-off cases of a client-side navigation from the sitemap (api-switch-off)
  38: 'Admin',
  39: 'Admin',
  // 40 and 41 belong to cross-cutting.spec.ts
  42: 'Compliance',
  43: 'Compliance',
  44: 'Compliance',
  45: 'Compliance',
  46: 'Compliance',
  // 47 and 48: the switch-off cases (api-switch-off), next to 88
  47: 'Compliance',
  48: 'Admin',
  // 49: a WebAuthn case (api-webauthn)
  49: 'Compliance',
  // 20 to 31: the first YubiKey of every covered role from the home page, through the helper (20 to 25) and through
  // WebAuthn (26 to 31) (describe 'first YubiKey of every staff role')
  20: 'Admin',
  21: 'SuperAdmin',
  22: 'Compliance',
  23: 'Support',
  24: 'RealUnit',
  25: 'Marketing',
  26: 'Admin',
  27: 'SuperAdmin',
  28: 'Compliance',
  29: 'Support',
  30: 'RealUnit',
  31: 'Marketing',
  // 9400 to 9438: the approval by an admin (describe 'approval by an admin'): the waiting key of another account that an
  // admin approves on the admin page (9400, admin 9401), an admin's own key (9402), the wait on the helper path (9403)
  // and after a WebAuthn registration (9405), both approved by the admin 9404, the wait after a helper registration
  // (9406), a key without approval while the switch is off (9407), /hardware-key/add through the helper (9408) and in
  // the browser (9409), the mixed keys: an approved WebAuthn key next to a waiting helper key (9410) and an approved
  // helper key next to a new browser credential (9411), the admin page: a key that the admin 9404 approved meanwhile
  // (9412, admin 9413), a waiting browser key (9414, admin 9415) and a refusal without its own text (9416, admin 9417),
  // the registration of an account whose only key is revoked, without the helper (9418), /hardware-key/add through the
  // helper whose status read fails (9419), the end of the wait after a signed sign-in of the new YubiKey by the
  // approval (9420) and by the revocation (9421) of the admin 9404, a YubiKey that is no key of an account with an
  // approved WebAuthn key and a waiting helper key (9422), the admin page whose admin's proof no longer counts at the
  // decision (9423, admin 9424), a revoked helper key of an account with an approved WebAuthn key and a waiting
  // helper key (9425), the own Pending helper key of such an account, activated on /hardware-key/add (9426), a helper
  // key of the account approved by the admin 9404 between the refused challenge and the keys (9427), the cancelled
  // touch of a waiting WebAuthn credential next to an approved one, without the helper, and its sign-in once the admin
  // 9404 approved it (9428), a revoked helper key of an account with an approved WebAuthn key and no active helper key
  // (9429), a cancelled touch of an account with an approved WebAuthn credential only (9430), a YubiKey that is no
  // key of an account whose only active key waits (status Approval, 9431), and the wait of an outdated helper's browser
  // registration, which looks again without the helper and leads to the touch once the admin 9404 approved it (9432),
  // that wait after the helper was quit and "Check again" was pressed, whose touch names no outdated helper (9433), that
  // wait whose status reads get no answer, by itself and on "Check again" (9434), the wait on the helper path whose
  // held status read answers after the sign-in ran out (9435), and /hardware-key/add through the helper whose held
  // status read answers after the sign-in ran out (9436), the wait of an outdated helper's browser registration after
  // the helper was quit, whose "Check again" status read gets no answer (9437), and an approved PIV key next to the own
  // Pending PIV key in an outdated helper, whose step loses the login options (9438)
  9400: 'Compliance',
  9401: 'Admin',
  9402: 'Admin',
  9403: 'Compliance',
  9404: 'Admin',
  9405: 'Compliance',
  9406: 'Compliance',
  9407: 'Compliance',
  9408: 'Compliance',
  9409: 'Compliance',
  9410: 'Compliance',
  9411: 'Compliance',
  9412: 'Compliance',
  9413: 'Admin',
  9414: 'Compliance',
  9415: 'Admin',
  9416: 'Compliance',
  9417: 'Admin',
  9418: 'Compliance',
  9419: 'Compliance',
  9420: 'Compliance',
  9421: 'Compliance',
  9422: 'Compliance',
  9423: 'Compliance',
  9424: 'Admin',
  9425: 'Compliance',
  9426: 'Compliance',
  9427: 'Compliance',
  9428: 'Compliance',
  9429: 'Compliance',
  9430: 'Compliance',
  9431: 'Compliance',
  9432: 'Compliance',
  9433: 'Compliance',
  9434: 'Compliance',
  9435: 'Compliance',
  9436: 'Compliance',
  9437: 'Compliance',
  9438: 'Compliance',
  // 9439: the prompt of the WebAuthn path that starts by itself, on a page in the background that comes to the front
  9439: 'Compliance',
  // 9440: the page that approves a YubiKey registered on the dashboard (/hardware-key/approve)
  9440: 'Compliance',
  // 9441 to 9443: the approval there of a key registered on the dashboard, with two touches in the browser (9441), with
  // one in a session proven in the browser (9442) and with a helper that signs it (9443); 9444: the unproven role token
  // of api-switch-off, which that page leads to the staff sign-in
  9441: 'Compliance',
  9442: 'Compliance',
  9443: 'Compliance',
  9444: 'Compliance',
  // 9445: the approval there after "Check again"
  9445: 'Compliance',
  // 9446: a key for the helper only, whose page registers in the browser at the api service, which refuses its origin
  9446: 'Compliance',
} as const;

export type HardwareKeyStaffWallet = keyof typeof HARDWARE_KEY_STAFF_WALLETS;

let testEmailCounter = 0;

/** Build a unique test email so concurrent calls and separate process runs against the same DB
 * do not collide. Combines an in-process counter (fast uniqueness within one process) with
 * crypto random entropy (uniqueness across processes/runs that would otherwise restart the
 * counter at 0 and synthesize the same address). */
export function testEmail(tag: string): string {
  testEmailCounter += 1;
  const safe = tag.replace(/[^a-zA-Z0-9_-]/g, '-');
  const entropy = randomBytes(3).toString('hex');
  return `e2e+${safe}-${testEmailCounter}-${entropy}@dfx.swiss`;
}

const SWISS_TEST_IBAN_PATTERN = /^CH\d{2}00000\d{12}$/;

function requireValidTestIban(name: 'TEST_IBAN' | 'TEST_COUNTERPARTY_IBAN'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set by the canonical tests-container entrypoint`);

  const rearranged = `${value.slice(4)}1217${value.slice(2, 4)}`;
  if (!SWISS_TEST_IBAN_PATTERN.test(value) || BigInt(rearranged) % 97n !== 1n) {
    throw new Error(`${name} must be a valid synthetic Swiss IBAN using clearing number 00000`);
  }

  return value;
}

/** Synthetic, per-container Swiss IBANs for payment-related specs. */
export const TEST_IBAN = requireValidTestIban('TEST_IBAN');
export const TEST_COUNTERPARTY_IBAN = requireValidTestIban('TEST_COUNTERPARTY_IBAN');

if (TEST_COUNTERPARTY_IBAN === TEST_IBAN) {
  throw new Error('TEST_COUNTERPARTY_IBAN must differ from TEST_IBAN');
}

/**
 * The IBAN of `country` (CH or LI) for a BBAN of 17 digits, with its valid check digits: the API draws the payment QR
 * code of a CHF quote from the IBAN, and the QR library refuses one whose check digits are wrong.
 */
export function ibanOf(country: 'CH' | 'LI', bban: string): string {
  if (!/^\d{17}$/.test(bban)) throw new Error(`a ${country} BBAN has 17 digits, got ${JSON.stringify(bban)}`);
  // ISO 13616: the country letters as numbers (A = 10), then 00 for the check digits
  const countryDigits = Array.from(country, (letter) => letter.charCodeAt(0) - 55).join('');
  const checkDigits = (98n - (BigInt(`${bban}${countryDigits}00`) % 97n)).toString().padStart(2, '0');
  return `${country}${checkDigits}${bban}`;
}

/**
 * A fresh synthetic Swiss IBAN with the non-bank clearing number 00000, for a case that approves its bank data:
 * an approved IBAN belongs to one account only, so such a case never uses the shared TEST_IBAN.
 */
export function syntheticSwissIban(): string {
  return ibanOf('CH', `00000${Array.from({ length: 12 }, () => randomInt(10)).join('')}`);
}

/**
 * Best-effort defaults from the standard API seed. A consuming test should confirm
 * buyable/sellable via GET /v1/asset and GET /v1/fiat at runtime rather than trusting
 * these constants blindly, since seed data can change.
 */
export const TEST_FIAT = 'CHF';
export const TEST_ASSET = 'ETH';
