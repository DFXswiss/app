import type { WalletDestination } from '@dfx.swiss/core';
import {
  bindSparkScannedDestination,
  readSparkScannedDestination,
  type SparkBoundDestination,
} from '@dfx.swiss/wallet';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { PASSKEY_ERROR_DESTINATION_NOT_SCANNED } from './passkey-error-text';
import { walletEnvForHost } from './passkey-host';

// The device pays the destination that was scanned, not the one wallet-api names (README of @dfx.swiss/wallet,
// "Scanned destination"). wallet-api's destination answer (POST /v1/wallet/destination) says what a scanned, pasted or
// typed text is; the package reads the same text on this device and accepts the answer only when it names exactly
// what it read: the same invoice, Spark address, Bitcoin address or pay request, and the amount of the code and no
// other. The path of the payment (a plain send, a lookup of the DFX API with the direct check, or the device's own
// fetch of a third-party server) and the receiver the page shows come from the device's read, never from the answer.
// The package reads and compares only; it sends nothing.

export const DESTINATION_NOT_SCANNED = PASSKEY_ERROR_DESTINATION_NOT_SCANNED;

/**
 * wallet-api's answer bound to the scanned text, as the package read it (`paid`: what is paid, `uriAmountSats`: the
 * amount of a BIP-21 URI); throws `spark-destination-mismatch` when the answer names anything else. `network` is the
 * Bitcoin network of the open wallet; without it a Bitcoin address of any network is read.
 */
export function bindScannedDestination(
  input: string,
  answer: WalletDestination,
  network?: PasskeyBitcoinNetwork,
): SparkBoundDestination {
  return bindSparkScannedDestination(input, answer, {
    env: walletEnvForHost(window.location.hostname),
    ...(network ? { bitcoinNetwork: network } : {}),
  });
}

/**
 * The BOLT11 invoice with its own amount that a scanned text can only mean, as the package reads it on this device: the
 * text is that invoice, or a BIP-21 code that carries it and no on-chain address. Undefined for everything else (a
 * BIP-21 code with an address, where wallet-api decides which of the two is paid, a Spark address, an LNURL, an invoice
 * without an amount, a text it cannot read).
 */
export function readScannedFixedInvoice(input: string): string | undefined {
  try {
    const read = readSparkScannedDestination(input, { env: walletEnvForHost(window.location.hostname) });
    const only = read.kind === 'bip21' && read.address === undefined ? read.lightning : read;
    return only?.kind === 'bolt11' && only.amountSats !== undefined ? only.invoice : undefined;
  } catch {
    return undefined;
  }
}

/** The receiver the device read, in full: the invoice, the Spark or Bitcoin address, or the Lightning address or link. */
export function scannedReceiver(paid: SparkBoundDestination['paid']): string {
  if (paid.kind === 'bolt11') return paid.invoice;
  if (paid.kind === 'sparkAddress' || paid.kind === 'bitcoinAddress') return paid.address;
  return paid.address ?? paid.url;
}
