import { RP_IDS, type PlatformReport, type WalletEnv } from '@dfx.swiss/wallet';
import {
  PASSKEY_ERROR_SEED_MISMATCH,
  PASSKEY_ERROR_UNKNOWN_PASSKEY,
  passkeyErrorCode,
  passkeyErrorMessage,
} from './passkey-error-text';

// DEV and STG are not subdomains of the production relying party app.dfx.swiss. A page on a test host
// therefore cannot ask the browser for the production passkey (WebAuthn only accepts an RP ID that is the
// page host or a parent of it), so it cannot derive a production seed.
const DEV_HOST = 'dev-app.dfx.swiss';
const STG_HOST = 'stg-app.dfx.swiss';

export const PASSKEY_PLATFORM_BLOCK = 'This browser has no passkey support';
export const PASSKEY_LOGIN_HEADING = 'Log in with your passkey';
export const PASSKEY_PREPARING = 'Preparing your login…';
// The entry speaks of the wallet, not of an account (M-14 of the passkey wallet gap analysis).
export const PASSKEY_CHOICE_HEADING = 'Do you already have a DFX Web Wallet?';
export const PASSKEY_EXISTING = 'Log in with existing wallet';
export const PASSKEY_CREATE = 'Create a new wallet';
export const PASSKEY_RETRY = 'Try again';
export const PASSKEY_UNKNOWN_HEADING = PASSKEY_ERROR_UNKNOWN_PASSKEY;
export const PASSKEY_UNKNOWN_BODY =
  'This device offered a passkey that DFX does not recognize. Create a new wallet. If the device offers that same passkey again, delete the saved DFX passkey in your password settings, then try again.';
export const PASSKEY_IN_APP_HEADING = 'Open this page in your browser';
export const PASSKEY_IN_APP_BODY =
  'Passkeys do not work inside Telegram or other in-app browsers. Open this page in Safari or Chrome to log in.';
export const PASSKEY_IN_APP_IOS = "On iPhone, you'll find the compass or Safari icon at the top right.";
export const PASSKEY_OPEN_BROWSER = 'Open in browser';
export const PASSKEY_COPY_LINK = 'Copy link';
export const PASSKEY_LINK_COPIED = 'Copied';
export const PASSKEY_PRF_UNSUPPORTED = 'This passkey cannot hold a wallet on this device.';
// The account already holds addresses of another seed than this passkey derives (WalletApiAuth state
// `seed-mismatch`). The wallet does not open on the wrong seed.
export const PASSKEY_SEED_MISMATCH = PASSKEY_ERROR_SEED_MISMATCH;

export function passkeySeedMismatch(error: unknown): boolean {
  return error instanceof Error && error.message === PASSKEY_SEED_MISMATCH;
}

// wallet-api's config names a Spark network this device refuses (an unknown value, or regtest where the environment
// does not allow it). The wallet package then fails the sign-in closed instead of going on without Lightning, and the
// app shows that as a state of its own: nothing was derived, read or registered.
export const PASSKEY_NETWORK_REFUSED =
  'The wallet service runs on a network this app does not accept. The wallet was not opened.';
const NETWORK_REFUSED_CODES = ['invalid-network', 'network-not-allowed'];

export function passkeyNetworkRefused(error: unknown): boolean {
  const code = errorRecord(error)?.code;
  return typeof code === 'string' && NETWORK_REFUSED_CODES.includes(code);
}

// The page host is not the relying party of its environment (a host the installed wallet package does not name):
// the browser would refuse the ceremony, so none starts.
export const PASSKEY_WRONG_HOST = 'The wallet is not available on this host.';
// The way back of a view the wallet cannot go on from (no passkey support, an operating system too old, the wrong host).
export const PASSKEY_BACK_TO_DFX = 'Back to DFX';

export type PasskeyPlatformView = 'pending' | 'in-app' | 'os-old' | 'wrong-host' | 'blocked' | 'ready';

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return error as Record<string, unknown>;
}

// Hosted APIs a page on a developer's machine may run against, mapped onto their wallet environment. Running the app
// on localhost against STG (or DEV) is allowed: the hosted wallet-api accepts `http://localhost:<port>` as a second
// relying party with the RP ID `localhost` (its `PASSKEY_LOCAL_ORIGIN`), so the passkeys made there are separate
// local test passkeys. The login message prefix and the networks still follow the API's environment. Production
// never accepts localhost; a localhost page against the production API stays on the production check and shows
// "The wallet is not available on this host." instead of failing at CORS.
const HOSTED_API_ENVS: Readonly<Record<string, WalletEnv>> = Object.freeze({
  'stg.api.dfx.swiss': 'stg' as WalletEnv,
  'dev.api.dfx.swiss': 'dev',
  'api.dfx.swiss': 'prd',
});

function apiEnv(apiUrl: string | undefined): WalletEnv | undefined {
  if (!apiUrl) return undefined;
  try {
    const url = new URL(apiUrl);
    return url.protocol === 'https:' ? HOSTED_API_ENVS[url.hostname] : undefined;
  } catch {
    return undefined;
  }
}

// Host of this page, mapped onto the wallet package's relying-party environments. DEV and STG are their own
// relying party only when the installed package lists exactly that host as their RP ID. An older package
// lists no STG entry, or still the retired hosts dev.app.dfx.swiss / stg.app.dfx.swiss; the host then stays
// on the production check, and the browser refuses the production RP ID on that host, so no ceremony runs.
// On localhost the environment is the one of the API the app runs against (`REACT_APP_API_URL`), see above;
// a local API (or 127.0.0.1) is `loc`.
export function walletEnvForHost(
  hostname: string,
  apiUrl: string | undefined = process.env.REACT_APP_API_URL,
): WalletEnv {
  if (hostname === RP_IDS.loc) return apiEnv(apiUrl) ?? 'loc';
  if (hostname === '127.0.0.1') return 'loc';
  if (hostname === DEV_HOST && RP_IDS.dev === DEV_HOST) return 'dev';
  if (hostname === STG_HOST && RP_IDS['stg' as WalletEnv] === STG_HOST) return 'stg' as WalletEnv;
  return 'prd';
}

// The environment whose own host this page is on: dev-app, stg-app or app.dfx.swiss, exactly as the installed wallet
// package names it (`RP_IDS`). Unlike walletEnvForHost it has no fallback: an unknown host is no production host, and a
// local page is never the environment of the API it talks to.
export function hostedWalletEnv(hostname: string): WalletEnv | undefined {
  const env = walletEnvForHost(hostname, '');
  return env !== 'loc' && RP_IDS[env] === hostname ? env : undefined;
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

// "This passkey has no wallet here", decided by the code (CONTRIBUTING: handle each error by its `code`, never by its
// message). wallet-api answers authenticate/finish for a passkey it never registered with HTTP 404
// {"code":"PasskeyCredentialNotFound"}; @dfx.swiss/core raises it with that code, and @dfx.swiss/wallet wraps it as
// `passkey-refused` with the answer under `refusal`, which passkeyErrorCode follows.
export function passkeyUnknownCredential(error: unknown): boolean {
  return passkeyErrorCode(error) === 'PasskeyCredentialNotFound';
}

// The passkey cannot derive a seed: @dfx.swiss/wallet throws the code `prf-unavailable`.
export function passkeyPrfUnsupported(error: unknown): boolean {
  return passkeyErrorCode(error) === 'prf-unavailable';
}

// wallet-api refused to revoke the last active passkey without the confirmation (409 LastCredential); the SDK
// throws it as a WalletError with code `last-credential`.
export const PASSKEY_NOW_ONLY_ONE = 'This is now your only passkey. Read the warning and confirm again.';

export function passkeyLastCredential(error: unknown): boolean {
  return passkeyErrorCode(error) === 'last-credential';
}

export function passkeyShowIosHint(userAgent: string): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent);
}

export function passkeyPlatformView(report: PlatformReport | undefined): PasskeyPlatformView {
  if (report === undefined) return 'pending';
  if (report.reason === 'in-app-browser') return 'in-app';
  if (report.reason === 'os-too-old') return 'os-old';
  if (report.reason === 'wrong-origin') return 'wrong-host';
  if (!report.available) return 'blocked';
  return 'ready';
}

// The text for a failure: never the raw message of an error, only the text for its code, a text the wallet threw
// itself, or the fallback (passkey-error-text.ts).
export function passkeyMessage(error: unknown): string {
  return passkeyErrorMessage(error);
}
