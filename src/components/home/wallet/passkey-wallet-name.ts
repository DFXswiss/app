// Name of a new passkey wallet. WalletApiAuth.register({ walletName }) of @dfx.swiss/wallet sets it as the
// WebAuthn user name and display name, so it is what the device shows for the saved passkey. The default
// carries the product name: "DFX Web Wallet <yyyy-mm-dd hh:mm>" in local time (the package's own default,
// used only without a name, is "DFX Wallet <yyyy-mm-dd hh:mm>").
export const PASSKEY_WALLET_NAME_MAX = 64;
// The wallet package also caps the name at 64 UTF-8 bytes, so a name of accented letters or emoji can be
// too long although it has fewer than 64 characters.
export const PASSKEY_WALLET_NAME_MAX_BYTES = 64;

export const PASSKEY_WALLET_NAME_EMPTY = 'Please enter a wallet name.';
export const PASSKEY_WALLET_NAME_TOO_LONG = 'The wallet name can have at most {{max}} characters.';
export const PASSKEY_WALLET_NAME_TOO_MANY_BYTES =
  'The wallet name is too long. Use fewer special characters or emoji.';
export const PASSKEY_WALLET_NAME_CONTROL = 'The wallet name cannot contain control characters.';
export const PASSKEY_WALLET_NAME_REJECTED = 'This wallet name cannot be used. Please choose another name.';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function defaultPasskeyWalletName(now: Date): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `DFX Web Wallet ${date} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// C0 controls, DEL and C1 controls, line and paragraph separators, and the bidirectional marks, overrides
// and isolates: none of them belongs in a name the device lists, and the bidi characters could reorder what
// the passkey sheet shows. The wallet package refuses the same characters.
function isControl(code: number): boolean {
  if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  if (code === 0x2028 || code === 0x2029) return true;
  if (code === 0x061c || code === 0x200e || code === 0x200f) return true;
  return (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

// UTF-8 length of one code point. A lone surrogate is encoded as U+FFFD, which also takes three bytes.
function utf8Bytes(code: number): number {
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code < 0x10000) return 3;
  return 4;
}

export function normalizePasskeyWalletName(raw: string): string {
  return raw.trim();
}

// Translation key of the first rule the name breaks, or undefined for a valid name. Length counts code
// points of the trimmed name, so an emoji counts once; the byte limit counts its UTF-8 encoding.
export function passkeyWalletNameError(raw: string): string | undefined {
  const name = normalizePasskeyWalletName(raw);
  const codes = Array.from(name, (point) => point.codePointAt(0) as number);
  if (codes.length === 0) return PASSKEY_WALLET_NAME_EMPTY;
  if (codes.some(isControl)) return PASSKEY_WALLET_NAME_CONTROL;
  if (codes.length > PASSKEY_WALLET_NAME_MAX) return PASSKEY_WALLET_NAME_TOO_LONG;
  const bytes = codes.reduce((sum, code) => sum + utf8Bytes(code), 0);
  if (bytes > PASSKEY_WALLET_NAME_MAX_BYTES) return PASSKEY_WALLET_NAME_TOO_MANY_BYTES;
  return undefined;
}

// WalletApiAuth.register() checks the wallet name before the passkey ceremony and throws a WalletError with
// an invalid-name code. Any error code that names the wallet name counts, so the welcome step can show it
// on the name field instead of the generic error.
export function passkeyWalletNameRejected(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') return false;
  const normalized = code.toLowerCase().replace(/[-_\s]/g, '');
  return normalized.includes('walletname');
}
