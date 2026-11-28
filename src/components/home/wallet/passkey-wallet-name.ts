// Name of a new passkey wallet. It is what the device shows for the saved passkey (WebAuthn user name and
// display name), so it follows the default the wallet package uses: "DFX Wallet <yyyy-mm-dd hh:mm>" in
// local time.
export const PASSKEY_WALLET_NAME_MAX = 64;

export const PASSKEY_WALLET_NAME_EMPTY = 'Please enter a wallet name.';
export const PASSKEY_WALLET_NAME_TOO_LONG = 'The wallet name can have at most {{max}} characters.';
export const PASSKEY_WALLET_NAME_CONTROL = 'The wallet name cannot contain control characters.';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function defaultPasskeyWalletName(now: Date): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `DFX Wallet ${date} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// C0 controls, DEL and C1 controls, line and paragraph separators, and the bidirectional overrides and
// isolates: none of them belongs in a name the device lists, and the bidi marks could reorder what the
// passkey sheet shows.
function isControl(code: number): boolean {
  if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  if (code === 0x2028 || code === 0x2029) return true;
  return (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

export function normalizePasskeyWalletName(raw: string): string {
  return raw.trim();
}

// Translation key of the first rule the name breaks, or undefined for a valid name. Length counts code
// points of the trimmed name, so an emoji counts once.
export function passkeyWalletNameError(raw: string): string | undefined {
  const name = normalizePasskeyWalletName(raw);
  const points = Array.from(name);
  if (points.length === 0) return PASSKEY_WALLET_NAME_EMPTY;
  if (points.some((point) => isControl(point.codePointAt(0) as number))) return PASSKEY_WALLET_NAME_CONTROL;
  if (points.length > PASSKEY_WALLET_NAME_MAX) return PASSKEY_WALLET_NAME_TOO_LONG;
  return undefined;
}
