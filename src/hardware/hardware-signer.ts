import type { OpenDevice } from './device-transport';

// The thin adapter to the hardware signers of @dfx.swiss/wallet/hardware (DFXswiss/packages#312). That package is
// not released yet; these types are the API shape of its branch, and the app builds against them. The release is a
// dependency of this feature, not something the app replaces: until the version that exports the signers is
// installed and handed to installHardwareSigners below, every signer request fails with HardwareSignerMissing and the
// screens say so. No key, no seed and no private key ever reaches this app: the device signs, the signer hands back
// the signed PSBT.

/** The public account of a device: the account xpub with its origin. Never a private key. */
export interface HardwareAccount {
  /** The extended public key of the account (depth 3). */
  xpub: string;
  /** Hex master fingerprint of the device (4 bytes). */
  fingerprint: string;
  /** The account path, for example `m/84'/0'/0'`. */
  path: string;
  scriptType: 'wpkh';
}

export type HardwareNetwork = 'mainnet' | 'testnet';

/** `BitcoinPsbtSigner` of @dfx.swiss/wallet/hardware: every signature happens on the device. */
export interface BitcoinPsbtSigner {
  /** Reads the public account from the device. */
  account(): Promise<HardwareAccount>;
  /** Shows the receive (0) or change (1) address at `index` on the device and answers what the device shows. */
  displayAddress(chain: 0 | 1, index: number): Promise<string>;
  /** Signs every input of `psbt` (base64) that carries a BIP-32 derivation of this device; answers the signed PSBT. */
  signPsbt(psbt: string): Promise<string>;
}

export type HardwareSignerFactory = (device: OpenDevice, network: HardwareNetwork) => BitcoinPsbtSigner;

export const HARDWARE_SIGNER_MISSING =
  'Signing with a hardware wallet needs the next release of the DFX wallet package. Your device was not used.';

export class HardwareSignerMissing extends Error {
  constructor() {
    super(HARDWARE_SIGNER_MISSING);
    this.name = 'HardwareSignerMissing';
  }
}

let factory: HardwareSignerFactory | undefined;

export function installHardwareSigners(next: HardwareSignerFactory | undefined): void {
  factory = next;
}

export function hardwareSignersAvailable(): boolean {
  return factory !== undefined;
}

export function hardwareSigner(device: OpenDevice, network: HardwareNetwork): BitcoinPsbtSigner {
  if (!factory) throw new HardwareSignerMissing();
  return factory(device, network);
}

// A public extended key of a Bitcoin account (xpub, ypub, zpub and their test network forms). A private one (xprv,
// tprv, …) or anything else is refused before it can be sent anywhere.
const PUBLIC_EXTENDED_KEY = /^[xyztuv]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/;
const FINGERPRINT = /^[0-9a-f]{8}$/i;
const ACCOUNT_PATH = /^m(\/\d+')+$/;

export const NOT_A_PUBLIC_ACCOUNT = 'The device did not answer a public account key. Nothing was sent.';

/**
 * The account key wallet-api registers for a device account (`POST wallet/wallets/xpub`), with its origin. Refuses
 * anything that is not a public account key with a hardened account path, so no private key can leave the app.
 */
export function accountKey(account: HardwareAccount): string {
  if (
    !PUBLIC_EXTENDED_KEY.test(account.xpub) ||
    !FINGERPRINT.test(account.fingerprint) ||
    !ACCOUNT_PATH.test(account.path)
  ) {
    throw new Error(NOT_A_PUBLIC_ACCOUNT);
  }
  const origin = account.path.replace(/^m\//, '').replace(/'/g, 'h');
  return `[${account.fingerprint.toLowerCase()}/${origin}]${account.xpub}`;
}
