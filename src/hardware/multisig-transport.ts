import type { BitBox02MultisigSigner as PackageSigner } from '@dfx.swiss/wallet/hardware/bitbox02';
import { deviceError, DeviceTransportError, type OpenDeviceOptions } from './device-transport';
import { NOT_A_PUBLIC_ACCOUNT } from './hardware-signer';

// The connection to a BitBox02 as one key of a 2-of-3 multisig wallet of own keys (/wallet/ultra). As for every device
// here the signer of @dfx.swiss/wallet/hardware opens it, loads only with the click that connects it, and hands this app
// public keys and signatures only.

/** A connected BitBox02 as one key of a 2-of-3 multisig wallet. */
export type MultisigDeviceSigner = Pick<
  PackageSigner,
  'connect' | 'key' | 'multisigKey' | 'register' | 'showAddress' | 'signPsbt' | 'signKeyProof' | 'disconnect'
>;

/** The key a device adds to a multisig wallet: its master fingerprint, its account path and its public account key. */
export type MultisigDeviceKey = Awaited<ReturnType<MultisigDeviceSigner['connect']>>;

// The canonical form of a multisig account key: 111 Base58 characters for the public version and nothing else, at a
// BIP-48 account path for native segwit. The package checks the key itself; this keeps any other spelling of it, and
// every private key, out of a wallet the app builds.
const MULTISIG_XPUB = /^[xt]pub[1-9A-HJ-NP-Za-km-z]{107}$/;
const MULTISIG_PATH = /^m\/48'\/\d+'\/\d+'\/2'$/;

/** The key a device answered for a new multisig wallet, passed on only when it is a public BIP-48 account key. */
export function multisigAccountKey(key: MultisigDeviceKey | undefined): MultisigDeviceKey {
  if (
    !key ||
    !/^[0-9a-f]{8}$/.test(key.fingerprint) ||
    !MULTISIG_PATH.test(key.path) ||
    !MULTISIG_XPUB.test(key.xpub)
  ) {
    throw new Error(NOT_A_PUBLIC_ACCOUNT);
  }
  return key;
}

export interface OpenMultisigOptions extends OpenDeviceOptions {
  /** Gives the connect up: its signer is closed at once, asks the browser for no device and never reaches the page. */
  signal?: AbortSignal;
}

/** Opens a BitBox02 as one key of a 2-of-3 multisig wallet and reads that key; the signer stays connected. */
export async function openMultisigTransport(options: OpenMultisigOptions): Promise<MultisigDeviceSigner> {
  const { signal } = options;
  let signer: MultisigDeviceSigner | undefined;
  const stop = () => {
    if (signer) void closeMultisigTransport(signer);
  };
  const goOn = () => {
    if (signal?.aborted) throw new DeviceTransportError('cancelled', 'The connect of the bitbox02 was given up');
  };
  signal?.addEventListener('abort', stop);
  try {
    const { BitBox02MultisigSigner } = await import('@dfx.swiss/wallet/hardware/bitbox02');
    goOn();
    signer = new BitBox02MultisigSigner({
      bitcoinNetwork: options.bitcoinNetwork,
      gate: options.env ? { env: options.env } : undefined,
      onPairingCode: options.onPairingCode,
      onClose: options.onClose,
    });
    await signer.connect();
    goOn();
    return signer;
  } catch (error) {
    if (signer) await closeMultisigTransport(signer);
    throw deviceError(error);
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

// Closing never throws: a device that was unplugged is closed already.
export async function closeMultisigTransport(signer: Pick<MultisigDeviceSigner, 'disconnect'>): Promise<void> {
  try {
    await signer.disconnect();
  } catch {
    // Already closed.
  }
}
