import type { WalletDestination } from '@dfx.swiss/core';
import {
  bindSparkScannedDestination,
  bolt11ExpiresAt,
  decodeBolt11,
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

/** A payment a scanned text alone fixes: the network it is paid on and what the package's `send` takes for it. */
export interface ScannedFixedPayment {
  network: 'Lightning' | 'Spark';
  request: { destination: string; amountSats?: number; amountFromCode?: boolean };
}

/**
 * The payment with a fixed amount that a scanned text can only mean, as the package reads it on this device: a BOLT11
 * invoice with its own amount, alone or in a BIP-21 code without an on-chain address, or the invoice without an amount
 * or the Spark address of such a code that names the amount itself (sent as the package's sendDestination sends it).
 * Undefined for everything else (a BIP-21 code with an address, where wallet-api decides which of the two is paid, an
 * LNURL, a destination without any amount, a text it cannot read).
 */
export function readScannedFixedPayment(input: string): ScannedFixedPayment | undefined {
  try {
    const read = readSparkScannedDestination(input, { env: walletEnvForHost(window.location.hostname) });
    const only = read.kind === 'bip21' && read.address === undefined ? read.lightning : read;
    if (only?.kind !== 'bolt11' && only?.kind !== 'sparkAddress') return undefined;
    if (only.kind === 'bolt11' && only.amountSats !== undefined) {
      return { network: 'Lightning', request: { destination: only.invoice } };
    }
    if (read.kind !== 'bip21' || read.amountSats === undefined) return undefined;
    const amount = { amountSats: read.amountSats, amountFromCode: true };
    return only.kind === 'bolt11'
      ? { network: 'Lightning', request: { destination: only.invoice, ...amount } }
      : { network: 'Spark', request: { destination: only.address, ...amount } };
  } catch {
    return undefined;
  }
}

/**
 * When the scanned invoice runs out (Unix milliseconds), as the package reads it on this device; undefined for anything
 * but an invoice, and for one whose expiry it cannot read beyond doubt.
 */
export function scannedInvoiceExpiresAt(paid: SparkBoundDestination['paid'] | undefined): number | undefined {
  return paid?.kind === 'bolt11' ? bolt11ExpiresAt(decodeBolt11(paid.invoice, paid.network)) : undefined;
}

/** The receiver the device read, in full: the invoice, the Spark or Bitcoin address, or the Lightning address or link. */
export function scannedReceiver(paid: SparkBoundDestination['paid']): string {
  if (paid.kind === 'bolt11') return paid.invoice;
  if (paid.kind === 'sparkAddress' || paid.kind === 'bitcoinAddress') return paid.address;
  return paid.address ?? paid.url;
}
