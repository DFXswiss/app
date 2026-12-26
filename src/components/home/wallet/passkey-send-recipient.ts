import { bitcoinOutputScript } from '@dfx.swiss/wallet';
import { parseBtc, type PasskeyBitcoinNetwork } from './passkey-bitcoin';

// What the recipient of a send may be: a bare Bitcoin address or a BIP21 URI (`bitcoin:<address>?amount=…`), typed,
// pasted or scanned. Every way in goes through parseRecipient() before the amount step opens, so the amount step and
// wallet-api only ever see the bare address of the wallet's network. The address is decoded by the wallet SDK's
// bitcoinOutputScript(), the check it runs again when it builds the payment (@scure/btc-signer: Base58Check and
// Bech32/Bech32m checksums, BIP173/BIP350 encodings, program lengths, the network's prefixes). That later check and
// wallet-api's stay the last safety net; they are never the first to find a wrong address.

// The texts of a refused recipient. The first two are wallet-api's sentences for the same refusals (paymentErrorText),
// so the wallet says the same thing wherever the address is caught.
export const RECIPIENT_INVALID = 'This is not a valid Bitcoin address.';
export const RECIPIENT_WRONG_NETWORK = 'This address belongs to another Bitcoin network.';
export const RECIPIENT_LIGHTNING = 'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.';
export const RECIPIENT_REQUEST_INVALID = 'This payment request is not valid.';
export const RECIPIENT_REQUEST_UNSUPPORTED = 'This payment request needs something this wallet does not support.';
// The amount step, below the dust limit of the recipient's output type ({{amount}} in the unit the user chose).
export const AMOUNT_BELOW_DUST = 'This amount is too small to send. The minimum is {{amount}}.';

export type RecipientType = 'p2pkh' | 'p2sh' | 'p2wpkh' | 'p2wsh' | 'p2tr';

// The dust limits of Bitcoin Core's standardness policy (dustRelayFee of 3 sat/vB): an output below them is not
// relayed, so it cannot be sent.
export const DUST_LIMIT: Record<RecipientType, number> = {
  p2pkh: 546,
  p2sh: 540,
  p2wpkh: 294,
  p2wsh: 330,
  p2tr: 330,
};

export type Recipient = { address: string; type: RecipientType; amount?: string };
export type RecipientResult = { ok: true; recipient: Recipient } | { ok: false; error: string };

const NETWORKS: PasskeyBitcoinNetwork[] = ['mainnet', 'testnet4', 'regtest', 'mutinynet'];

// The output type of an output script, read from its standard template; undefined for any other script.
export function scriptType(script: Uint8Array): RecipientType | undefined {
  const [first, second, third] = script;
  if (script.length === 25 && first === 0x76 && second === 0xa9 && third === 0x14) return 'p2pkh';
  if (script.length === 23 && first === 0xa9 && second === 0x14) return 'p2sh';
  if (script.length === 22 && first === 0x00 && second === 0x14) return 'p2wpkh';
  if (script.length === 34 && first === 0x00 && second === 0x20) return 'p2wsh';
  if (script.length === 34 && first === 0x51 && second === 0x20) return 'p2tr';
  return undefined;
}

function outputType(address: string, network: PasskeyBitcoinNetwork): RecipientType | undefined {
  try {
    return scriptType(bitcoinOutputScript(address, network));
  } catch {
    return undefined;
  }
}

// A bare address of `network`. A Bech32 address is case-insensitive and a QR code often carries it in capitals
// (BIP173): an all-capital one is stored in lower case. Base58 is case-sensitive and stays as it is. An address that
// only another network accepts is named as such; testnet4 and regtest share the Base58 versions.
export function parseAddress(text: string, network: PasskeyBitcoinNetwork): RecipientResult {
  const address = text === text.toUpperCase() && /^(BC|TB|BCRT)1/.test(text) ? text.toLowerCase() : text;
  const type = outputType(address, network);
  if (type !== undefined) return { ok: true, recipient: { address, type } };
  if (NETWORKS.some((other) => other !== network && outputType(address, other) !== undefined)) {
    return { ok: false, error: RECIPIENT_WRONG_NETWORK };
  }
  if (/^(lnbc|lntb|lnbcrt|lntbs|lnurl)/i.test(address)) return { ok: false, error: RECIPIENT_LIGHTNING };
  return { ok: false, error: RECIPIENT_INVALID };
}

function decodeParam(value: string): string | undefined {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
}

// A BIP21 URI: `bitcoin:` in any case, the address, and optional parameters. `amount` is BTC with a `.` and at most 8
// decimals; it becomes whole sats. `label`, `message`, `lightning` (BIP21 with a Lightning fallback) and any other
// unknown parameter are ignored; a parameter that starts with `req-` is required by the payee, and since this wallet
// knows none, such a URI is refused (BIP21). A URI without an address that only carries `lightning=` can be paid over
// Lightning only.
function parseBip21(rest: string, network: PasskeyBitcoinNetwork): RecipientResult {
  const query = rest.indexOf('?');
  const path = query === -1 ? rest : rest.slice(0, query);
  const params = query === -1 ? [] : rest.slice(query + 1).split('&');
  let amount: string | undefined;
  let lightning = false;
  for (const param of params) {
    if (param === '') continue;
    const equals = param.indexOf('=');
    const key = (equals === -1 ? param : param.slice(0, equals)).toLowerCase();
    const value = decodeParam(equals === -1 ? '' : param.slice(equals + 1));
    if (value === undefined) return { ok: false, error: RECIPIENT_REQUEST_INVALID };
    if (key.startsWith('req-')) return { ok: false, error: RECIPIENT_REQUEST_UNSUPPORTED };
    if (key === 'lightning') lightning = true;
    if (key !== 'amount') continue;
    const sats = /^(\d+(\.\d*)?|\.\d+)$/.test(value) ? parseBtc(value) : undefined;
    if (amount !== undefined || sats === undefined || /^0+$/.test(sats)) {
      return { ok: false, error: RECIPIENT_REQUEST_INVALID };
    }
    amount = sats;
  }
  const address = decodeParam(path)?.trim();
  if (address === undefined) return { ok: false, error: RECIPIENT_REQUEST_INVALID };
  if (address === '') return { ok: false, error: lightning ? RECIPIENT_LIGHTNING : RECIPIENT_INVALID };
  const parsed = parseAddress(address, network);
  if (!parsed.ok || amount === undefined) return parsed;
  return { ok: true, recipient: { ...parsed.recipient, amount } };
}

// The recipient of what the user typed, pasted or scanned: a bare address of the wallet's network, a BIP21 URI with
// it, or the reason why it cannot be paid. Without a network it is the mainnet wallet's.
export function parseRecipient(input: string, network: PasskeyBitcoinNetwork = 'mainnet'): RecipientResult {
  const text = input.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):(.*)$/is.exec(text);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'bitcoin') return parseBip21(scheme[2], network);
    if (name === 'lightning') return { ok: false, error: RECIPIENT_LIGHTNING };
    return { ok: false, error: RECIPIENT_INVALID };
  }
  return parseAddress(text, network);
}

// The recipient of a value the recipient field has already taken (its check is parseRecipient); anything else throws
// with the reason, so a value that was not checked never becomes a destination.
export function recipientOf(input: string, network: PasskeyBitcoinNetwork = 'mainnet'): Recipient {
  const parsed = parseRecipient(input, network);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.recipient;
}

// The dust limit in sats of the recipient's output type, or undefined for an address parseAddress() refuses.
export function recipientDustLimit(address: string, network: PasskeyBitcoinNetwork = 'mainnet'): number | undefined {
  const parsed = parseAddress(address, network);
  return parsed.ok ? DUST_LIMIT[parsed.recipient.type] : undefined;
}

// True when whole `sats` are below the dust limit of the recipient. Send everything (`max`), no amount yet and an
// unknown recipient are no dust: wallet-api decides those.
export function belowDust(sats: string | undefined, limit: number | undefined): boolean {
  if (sats === undefined || limit === undefined || !/^\d+$/.test(sats)) return false;
  return BigInt(sats) < BigInt(limit);
}
