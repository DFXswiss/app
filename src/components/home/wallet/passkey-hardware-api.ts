import type { WalletListEntry, WalletListQuery, WalletReceiveMissing } from '@dfx.swiss/core';
import { hardwareCanShowAddress, walletReceiveAddress } from '@dfx.swiss/wallet';
import type { PasskeyBitcoinBlockchain, PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { PASSKEY_ERROR_PROOF_REQUIRED, PASSKEY_ERROR_WALLET_NOT_LOADED } from './passkey-error-text';

// What the hardware wallet screens read from wallet-api's wallet list (useWalletApi of @dfx.swiss/react). The screens
// offer a function only when the answer carries its field: `receive` for the next receive address and `device` for a
// device account that can prove its key and send. A field that is absent is a wallet-api without that function, no error.

/** One wallet of `GET wallet/wallets`, as wallet-api answers it. */
export type HardwareWalletEntry = WalletListEntry;

/** The device accounts of the open blockchain: wallet-api answers only its xpub wallets of that blockchain. */
export function deviceAccountQuery(blockchain: PasskeyBitcoinBlockchain): WalletListQuery {
  return { kind: 'xpub', blockchain };
}

export const HARDWARE_NOT_AVAILABLE = 'Hardware wallets are not available for this wallet right now.';
export const HARDWARE_OFFLINE = 'Your own-key wallets are not available offline.';
export const HARDWARE_ACCOUNT_REGISTERED = 'This account is already in your wallet.';
export const HARDWARE_ACCOUNT_REFUSED = 'The account could not be added. Try again.';

// The account can send no more: said on its overview, and of a payment that ended for it before its submit.
export const SEND_NOT_AVAILABLE = 'This account cannot send with your BitBox02 right now.';
export const SEND_WITHDRAWN = 'This account can no longer send with your BitBox02. Nothing was sent.';

export const RECEIVE_ADDRESS_MOVED = 'The previous address was used. This is your new address.';
export const RECEIVE_SCANNING = 'This account has no address yet. Try again in a moment.';
export const RECEIVE_ADDRESS_CAP =
  'This wallet account already watches as many addresses as it can. No receive address is shown for this wallet.';
export const RECEIVE_SYNC_ERROR = 'No receive address is available for this wallet right now.';

/** `code` of a refusal of wallet-api or an error of the wallet package. */
export function errorCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

// wallet-api's refusal of `POST wallet/wallets/xpub` for an account key this wallet account holds in another form
// (README of wallet-api, "Wallets"): the passkey wallet, an imported seed or an xpub wallet with another descriptor on
// that blockchain. The same key as an xpub wallet with the same descriptor is no refusal: wallet-api answers that
// wallet (200, wallet-api#117), and the page connects the device to it like to a new one.
const ALREADY_REGISTERED = 'DescriptorRegisteredInAccount';

/** The text of wallet-api's refusal of a registration, by its documented code. */
export function registrationErrorText(error: unknown): string {
  return errorCode(error) === ALREADY_REGISTERED ? HARDWARE_ACCOUNT_REGISTERED : HARDWARE_ACCOUNT_REFUSED;
}

/**
 * Whether wallet-api lets this account send: its key is confirmed for this wallet account, and its coins of the one
 * script type the BitBox02 signs here can be spent. Asked of the newest list only.
 */
export function sendsFromDevice(wallet: HardwareWalletEntry | undefined): boolean {
  return wallet?.device?.bound === true && wallet.spendableScriptTypes.includes('wpkh');
}

/** The sentences of {@link withdrawnSendText}. */
export const WITHDRAWN_SEND_TEXTS: readonly string[] = [SEND_NOT_AVAILABLE, PASSKEY_ERROR_PROOF_REQUIRED];

/** Why an account that could send does so no more, by what the newest list says of it. */
export function withdrawnSendText(wallet: HardwareWalletEntry): string {
  return wallet.device?.bound === true ? SEND_NOT_AVAILABLE : PASSKEY_ERROR_PROOF_REQUIRED;
}

/** The master fingerprint of an account descriptor (`wpkh([f23a9c01/84h/0h/0h]xpub…/<0;1>/*)`), for the label. */
export function descriptorFingerprint(descriptor: string | null): string | undefined {
  return descriptor ? /\[([0-9a-f]{8})\//i.exec(descriptor)?.[1]?.toLowerCase() : undefined;
}

/** What the Receive view shows of a wallet: its address, or the line that says why there is none. */
export type HardwareReceive = { address: string; index: number; checkable: boolean } | { line: string };

const MISSING_LINES: Partial<Record<WalletReceiveMissing, string>> = {
  scanning: RECEIVE_SCANNING,
  'address-cap': RECEIVE_ADDRESS_CAP,
};

/**
 * The receive address of a wallet: the one the wallet package derives on this device from the registered public key and
 * finds equal to wallet-api's. A wallet-api without `receive` names none: the page then shows the first address of the
 * account, as it did before that field.
 */
export function hardwareReceive(wallet: HardwareWalletEntry, network: PasskeyBitcoinNetwork): HardwareReceive {
  if (wallet.receive === undefined) {
    const first = wallet.addresses.find((entry) => entry.chain === 0 && entry.index === 0);
    return first ? { address: first.address, index: 0, checkable: true } : { line: RECEIVE_SCANNING };
  }
  let answer: ReturnType<typeof walletReceiveAddress>;
  try {
    answer = walletReceiveAddress(wallet, network);
  } catch {
    return { line: PASSKEY_ERROR_WALLET_NOT_LOADED };
  }
  if (answer.missing !== undefined) return { line: MISSING_LINES[answer.missing] ?? RECEIVE_SYNC_ERROR };
  return { address: answer.address, index: answer.index, checkable: hardwareCanShowAddress(wallet, network) };
}
