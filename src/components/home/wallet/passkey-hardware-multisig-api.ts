import type { WalletUltraWallet } from '@dfx.swiss/core';
import type { WalletReceiveMissing } from '@dfx.swiss/core';
import { MultisigWallet, walletReceiveAddress } from '@dfx.swiss/wallet';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import {
  PASSKEY_ERROR_KEY_ORIGIN_TEST,
  PASSKEY_ERROR_MULTISIG_ONLY,
  PASSKEY_ERROR_NOT_IN_WALLET,
  PASSKEY_ERROR_WALLET_NOT_LOADED,
} from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import { DEVICE_ERROR_TEXT, DeviceTransportError, deviceError } from '../../../hardware/device-transport';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';

// What the own-key views of /wallet/ultra share: the 2-of-3 multisig wallets ("key sets") of wallet-api's Ultra account
// view, their descriptor as @dfx.swiss/wallet reads it on this device, and the sentences of their errors.

/** One key set of the Ultra account view. */
export type KeySet = WalletUltraWallet;

export const HARDWARE_OFFLINE = 'Your own-key wallets are not available offline.';
export const RECEIVE_ADDRESS_MOVED = 'The previous address was used. This is your new address.';
export const RECEIVE_SCANNING = 'This account has no address yet. Try again in a moment.';
export const RECEIVE_ADDRESS_CAP =
  'This wallet account already watches as many addresses as it can. No receive address is shown for this wallet.';
export const RECEIVE_SYNC_ERROR = 'No receive address is available for this wallet right now.';
export const REMOVE_PENDING = 'A payment of this wallet is not final yet. Please try again later.';

/** `code` of a refusal of wallet-api or an error of the wallet package. */
export function errorCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/** An error the wallet's table knows by its code. */
export function coded(code: string): Error {
  return Object.assign(new Error(code), { code });
}

// The longest wait of setTimeout, about 24 days: a longer one overflows and would end at once.
const LONGEST_TIMER = 2 ** 31 - 1;

/** Whether the end of a lifetime wallet-api named has passed on this device; a time that cannot be read has none. */
export function isOver(end: string): boolean {
  return Date.parse(end) <= Date.now();
}

/**
 * Runs `then` once, at the end of a lifetime wallet-api named, and answers what stops the wait. A time that cannot be read
 * has no end. It waits for a moment the view knows, and asks nobody for news. Only a proof request has such a lifetime: a
 * prepared payment has no time limit, so no view reads a clock for it (CONTRIBUTING.md).
 */
export function atEnd(end: string, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    const left = Date.parse(end) - Date.now();
    if (left <= 0) then();
    else if (left > 0) timer = setTimeout(wait, Math.min(LONGEST_TIMER, left));
  };
  timer = setTimeout(wait, 0);
  return () => clearTimeout(timer);
}

/** What the Receive view shows of a key set: its address, or the line that says why there is none. */
export type NamedReceive = { address: string; index: number } | { line: string };

const MISSING_LINES: Partial<Record<WalletReceiveMissing, string>> = {
  scanning: RECEIVE_SCANNING,
  'address-cap': RECEIVE_ADDRESS_CAP,
};

/**
 * The receive address `wallet` names: the one the wallet package derives on this device from the registered public keys
 * and finds equal to wallet-api's, or the line that says why there is none.
 */
export function namedReceive(wallet: KeySet, network: PasskeyBitcoinNetwork): NamedReceive {
  let answer: ReturnType<typeof walletReceiveAddress>;
  try {
    answer = walletReceiveAddress(wallet, network);
  } catch {
    return { line: PASSKEY_ERROR_WALLET_NOT_LOADED };
  }
  if (answer.missing !== undefined) return { line: MISSING_LINES[answer.missing] ?? RECEIVE_SYNC_ERROR };
  return { address: answer.address, index: answer.index };
}

/** The key set as this device reads it, or undefined for a descriptor the package does not support. */
export function readKeySet(descriptor: string, network: PasskeyBitcoinNetwork): MultisigWallet | undefined {
  try {
    return MultisigWallet.parse(descriptor, network);
  } catch {
    return undefined;
  }
}

/** A key with its origin as other coordinators take it: `[fingerprint/48h/0h/0h/2h]xpub…`. */
export function originKey({ fingerprint, path, xpub }: MultisigDeviceKey): string {
  return `[${fingerprint}${path.slice(1).replace(/'/g, 'h')}]${xpub}`;
}

// The sentence of a device error, else the one of the wallet's error table.
function hardwareErrorText(error: unknown): string {
  if (error instanceof DeviceTransportError || errorCode(error)?.startsWith('hardware-')) {
    return DEVICE_ERROR_TEXT[deviceError(error).code];
  }
  return passkeyMessage(error);
}

/** The sentence of an error of these views; the example of a missing origin names the coin type of the open network. */
export function multisigErrorText(error: unknown, network: PasskeyBitcoinNetwork): string {
  const code = errorCode(error);
  if (code === 'multisig-key-origin-missing' && network !== 'mainnet') return PASSKEY_ERROR_KEY_ORIGIN_TEST;
  if (code === 'hardware-account-mismatch') return PASSKEY_ERROR_NOT_IN_WALLET;
  if (code === 'DescriptorInvalid') return PASSKEY_ERROR_MULTISIG_ONLY;
  return hardwareErrorText(error);
}

export const SECOND_DECLINED = 'You declined on the BitBox02. The first signature stays.';
export const SECOND_FAILED = 'This BitBox02 did not sign. The first signature stays.';

/** Why a signer gave no signature after another key has signed: no sentence may say then that nothing was signed. */
export function secondSignerText(error: unknown, network: PasskeyBitcoinNetwork): string {
  const text = multisigErrorText(error, network);
  if (!text.includes('Nothing was signed')) return text;
  return deviceError(error).code === 'declined' ? SECOND_DECLINED : SECOND_FAILED;
}
