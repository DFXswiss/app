import type { HardwareBitcoinSigner } from '@dfx.swiss/wallet/hardware';

// The thin adapter to the hardware signers of @dfx.swiss/wallet/hardware (DFXswiss/packages#312, released in
// 1.0.0-beta.9). The signers open the device themselves (device-transport.ts picks and builds the one of a device): the
// device keeps its keys, `connect` reads the public account, `showAddress` has the device show an address and compares
// it with the address the account derives, and `signPsbt` has the device sign. No key, no seed and no private key ever
// reaches this app.

/**
 * A connected signer of @dfx.swiss/wallet/hardware. Only the BitBox02 signer has `signKeyProof`: it has the device sign
 * wallet-api's proof request, after the package checked that the message is one for the connected account.
 */
export type DeviceSigner = HardwareBitcoinSigner & { signKeyProof?: (message: string) => Promise<string> };

// The account key with its origin as the package writes it (`originKey()` of the signer's `BitcoinWatchAccount`):
// `[fingerprint/84'/coin'/account']xpub…`, a 4-byte master fingerprint, a hardened account path and a public extended
// key of the BIP-84 account (xpub, or tpub on a test network). A private key (xprv, tprv, …), a seed or anything else
// is refused before it can be sent anywhere.
const ORIGIN_KEY = /^\[[0-9a-fA-F]{8}(\/\d+'){1,6}\][xt]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/;

export const NOT_A_PUBLIC_ACCOUNT = 'The device did not answer a public account key. Nothing was sent.';

/**
 * The account key wallet-api registers for a device account (`extendedKey` of `POST wallet/wallets/xpub`): the
 * package's `originKey()`, passed on only when it is a public account key with a hardened account path, so no private
 * key can leave the app, also when a signer answered something else than the package checks.
 */
export function accountKey(originKey: string | undefined): string {
  if (!originKey || !ORIGIN_KEY.test(originKey)) throw new Error(NOT_A_PUBLIC_ACCOUNT);
  return originKey;
}

/**
 * Whether the connected device holds the account of a wallet: its public account key with its origin is the one of the
 * wallet's descriptor (`wpkh([f23a9c01/84h/0h/0h]xpub…/<0;1>/*)`), whatever way the hardened steps are written.
 */
export function holdsAccount(signer: DeviceSigner, descriptor: string | null): boolean {
  const originKey = signer.account()?.originKey();
  // Only the origin has more than one spelling; the key itself is Base58, where case counts.
  const plain = (text: string) => text.replace(/\[[^\]]*\]/, (origin) => origin.toLowerCase().replace(/'/g, 'h'));
  return Boolean(originKey && descriptor && plain(descriptor).includes(`${plain(originKey)}/`));
}
