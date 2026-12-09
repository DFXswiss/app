import type { HardwareBitcoinSigner } from '@dfx.swiss/wallet/hardware';

// The thin adapter to the hardware signers of @dfx.swiss/wallet/hardware (DFXswiss/packages#312, released in
// 1.0.0-beta.9). The signers open the device themselves (device-transport.ts picks and builds the one of a device): the
// device keeps its keys, `connect` reads the public account, `showAddress` has the device show an address and compares
// it with the address the account derives, and `signPsbt` has the device sign. No key, no seed and no private key ever
// reaches this app.

/** A connected signer of @dfx.swiss/wallet/hardware. */
export type DeviceSigner = HardwareBitcoinSigner;

/** The public account of a device: the account xpub with its origin. Never a private key. */
export interface HardwareAccount {
  /** The extended public key of the account (depth 3). */
  xpub: string;
  /** Hex master fingerprint of the device (4 bytes). */
  fingerprint: string;
  /** The account path, for example `m/84'/0'/0'`. */
  path: string;
}

// A public extended key of a Bitcoin account (xpub, ypub, zpub and their test network forms). A private one (xprv,
// tprv, …) or anything else is refused before it can be sent anywhere.
const PUBLIC_EXTENDED_KEY = /^[xyztuv]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/;
const FINGERPRINT = /^[0-9a-f]{8}$/i;
const ACCOUNT_PATH = /^m(\/\d+')+$/;

export const NOT_A_PUBLIC_ACCOUNT = 'The device did not answer a public account key. Nothing was sent.';

/**
 * The account key wallet-api registers for a device account (`POST wallet/wallets/xpub`), with its origin. Refuses
 * anything that is not a public account key with a hardened account path, so no private key can leave the app, also
 * when a signer answered something else than the package checks.
 */
export function accountKey(account: HardwareAccount | undefined): string {
  if (
    !account ||
    !PUBLIC_EXTENDED_KEY.test(account.xpub) ||
    !FINGERPRINT.test(account.fingerprint) ||
    !ACCOUNT_PATH.test(account.path)
  ) {
    throw new Error(NOT_A_PUBLIC_ACCOUNT);
  }
  const origin = account.path.replace(/^m\//, '').replace(/'/g, 'h');
  return `[${account.fingerprint.toLowerCase()}/${origin}]${account.xpub}`;
}
