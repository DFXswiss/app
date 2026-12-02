import { RP_IDS, type PlatformReport, type WalletEnv } from '@dfx.swiss/wallet';

// DEV and STG are not subdomains of the production relying party app.dfx.swiss. A page on a test host
// therefore cannot ask the browser for the production passkey (WebAuthn only accepts an RP ID that is the
// page host or a parent of it), so it cannot derive a production seed.
const DEV_HOST = 'dev-app.dfx.swiss';
const STG_HOST = 'stg-app.dfx.swiss';

export const PASSKEY_PLATFORM_BLOCK = 'This browser has no passkey support';
export const PASSKEY_GENERIC_ERROR = 'Something went wrong. Please try again.';
export const PASSKEY_LOGIN_HEADING = 'Log in with your device';
export const PASSKEY_PREPARING = 'Preparing your login…';
export const PASSKEY_CHOICE_HEADING = 'Do you already have an account?';
export const PASSKEY_EXISTING = 'Log in with existing account';
export const PASSKEY_CREATE = 'Open a new account';
export const PASSKEY_RETRY = 'Try again';
export const PASSKEY_UNKNOWN_HEADING = 'This passkey is not an account';
export const PASSKEY_UNKNOWN_BODY =
  'This device offered a passkey that DFX does not recognize. Open a new account. If the device offers that same passkey again, delete the saved DFX passkey in your password settings, then try again.';
export const PASSKEY_IN_APP_HEADING = 'Open this page in your browser';
export const PASSKEY_IN_APP_BODY =
  'Passkeys do not work inside Telegram or other in-app browsers. Open this page in Safari or Chrome to log in.';
export const PASSKEY_IN_APP_IOS = "On iPhone, you'll find the compass or Safari icon at the top right.";
export const PASSKEY_OPEN_BROWSER = 'Open in browser';
export const PASSKEY_COPY_LINK = 'Copy link';
export const PASSKEY_LINK_COPIED = 'Copied';
export const PASSKEY_PRF_UNSUPPORTED = 'This passkey cannot hold a wallet on this device.';
// The browser reports before any ceremony that it does not pass the PRF extension (`extension:prf` false).
export const PASSKEY_PRF_BLOCK = 'This browser cannot use a passkey for the wallet.';
// What the person does when the passkey returns no PRF output: the wallet keys come from that output, so
// only a passkey store that returns it can hold the wallet. The intro and the list name stores that return
// it; the closing sentence names stores that do not (the password manager built into Edge returns it when
// the passkey is created but not when it is used, so a wallet created there could never be opened).
export const PASSKEY_PRF_HINTS = [
  'Your wallet keys come from your passkey, and not every passkey store can provide them. Use one of these:',
  'Chrome: in the passkey dialog choose Google Password Manager, not the Chrome profile.',
  'iPhone, iPad and Mac: iCloud Keychain, from iOS 18 or macOS 15.',
  'Windows: Windows Hello only on Windows 11 (24H2 or 25H2) with the update of February 2026, in Chrome or Edge 147 or later or Firefox 148 or later. Windows 10 does not work.',
];
export const PASSKEY_PRF_NOT_WORKING =
  'Dashlane, NordPass and the password manager built into Edge do not provide the keys, and Bitwarden not on every device.';
// The account already holds addresses of another seed than this passkey derives (WalletApiAuth state
// `seed-mismatch`). The wallet does not open on the wrong seed.
export const PASSKEY_SEED_MISMATCH =
  'This passkey does not match the addresses of this account. The wallet was not opened.';

export function passkeySeedMismatch(error: unknown): boolean {
  return error instanceof Error && error.message === PASSKEY_SEED_MISMATCH;
}

// The page host is not the relying party of its environment (for example a DEV or STG host while the installed
// wallet package still names the retired hosts): the browser would refuse the ceremony, so none starts.
export const PASSKEY_WRONG_HOST = 'The wallet is not available on this host.';

export type PasskeyPlatformView = 'pending' | 'in-app' | 'os-old' | 'wrong-host' | 'no-prf' | 'blocked' | 'ready';

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return error as Record<string, unknown>;
}

// Host of this page, mapped onto the wallet package's relying-party environments. DEV and STG are their own
// relying party only when the installed package lists exactly that host as their RP ID. An older package
// lists no STG entry, or still the retired hosts dev.app.dfx.swiss / stg.app.dfx.swiss; the host then stays
// on the production check, and the browser refuses the production RP ID on that host, so no ceremony runs.
export function walletEnvForHost(hostname: string): WalletEnv {
  if (hostname === RP_IDS.loc || hostname === '127.0.0.1') return 'loc';
  if (hostname === DEV_HOST && RP_IDS.dev === DEV_HOST) return 'dev';
  if (hostname === STG_HOST && RP_IDS['stg' as WalletEnv] === STG_HOST) return 'stg' as WalletEnv;
  return 'prd';
}

export function passkeyOsTooOld(os: string | undefined): { key: string; version?: string } {
  const trimmed = (os ?? '').trim();
  if (trimmed === '') return { key: 'This operating system cannot sign in with a passkey.' };
  return { key: 'This operating system ({{version}}) cannot sign in with a passkey.', version: trimmed };
}

export function passkeyDismissed(error: unknown): boolean {
  const record = errorRecord(error);
  if (!record) return false;
  return record.name === 'NotAllowedError' || record.name === 'AbortError' || record.code === 'ceremony-cancelled';
}

// Lower-cased codes that mean "this passkey has no account here". wallet-api answers authenticate/finish
// for a passkey it never registered with HTTP 404 {"code":"PasskeyCredentialNotFound"}.
const UNKNOWN_CREDENTIAL_CODES = ['unknown credential', 'unknowncredential', 'passkeycredentialnotfound'];
// Where an SDK error may carry the wallet-api body or the error it wraps.
const WRAPPED_ERROR_KEYS = ['cause', 'body', 'data', 'error', 'response'];
// Bounds the walk through wrapped errors so a self-referencing error cannot loop.
const MAX_WRAP_DEPTH = 3;

function unknownCredentialRecord(record: Record<string, unknown>, depth: number): boolean {
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  const code = typeof record.code === 'string' ? record.code.toLowerCase() : '';
  if (UNKNOWN_CREDENTIAL_CODES.some((known) => code.includes(known) || message.includes(known))) return true;
  if (depth >= MAX_WRAP_DEPTH) return false;
  return WRAPPED_ERROR_KEYS.some((key) => {
    const inner = errorRecord(record[key]);
    return inner !== undefined && unknownCredentialRecord(inner, depth + 1);
  });
}

export function passkeyUnknownCredential(error: unknown): boolean {
  const record = errorRecord(error);
  if (!record) return false;
  return unknownCredentialRecord(record, 0);
}

// wallet-api authenticated the passkey, but the assertion carried no PRF output, so the SDK returned a locked
// session without keys (WalletApiAuth.login, state `locked`). That is the same case as a registration
// without PRF output, so it shows the same sentence and hints.
export function passkeyPrfMissing(): Error {
  return Object.assign(new Error(PASSKEY_PRF_UNSUPPORTED), { code: 'prf-unavailable' });
}

export function passkeyPrfUnsupported(error: unknown): boolean {
  const record = errorRecord(error);
  if (!record) return false;
  if (record.code === 'prf-unavailable') return true;
  return typeof record.message === 'string' && record.message.toLowerCase().includes('no prf');
}

export function passkeyShowIosHint(userAgent: string): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent);
}

export function passkeyPlatformView(report: PlatformReport | undefined): PasskeyPlatformView {
  if (report === undefined) return 'pending';
  if (report.reason === 'in-app-browser') return 'in-app';
  if (report.reason === 'os-too-old') return 'os-old';
  if (report.reason === 'wrong-origin') return 'wrong-host';
  if (report.reason === 'no-prf') return 'no-prf';
  if (!report.available) return 'blocked';
  return 'ready';
}

export function passkeyMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return PASSKEY_GENERIC_ERROR;
}
