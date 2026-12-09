import type { PasskeyBitcoinBlockchain } from './passkey-bitcoin';

// The wallet-api calls the hardware wallet screens use: getWallets and createXpubWallet of useWalletApi
// (@dfx.swiss/react 1.12.0-beta.5, DFXswiss/packages#310; wallet-api#93, `wallet/wallets`), the fields these screens
// read. The screens take these calls from useWalletApi only, and say that hardware wallets are not available in this
// version when a client lacks them; nothing is called another way.

/** One address of a wallet (`GET wallet/wallets`); `chain` and `index` for an xpub wallet. */
export interface HardwareWalletAddress {
  blockchain: PasskeyBitcoinBlockchain;
  address: string;
  chain: 0 | 1 | null;
  index: number | null;
  syncing: boolean;
}

/** One wallet of `GET wallet/wallets` (`WalletListEntry`), the fields these screens show. */
export interface HardwareWalletEntry {
  id: string;
  kind: 'passkey' | 'seed' | 'private-key' | 'xpub' | 'address';
  blockchains: PasskeyBitcoinBlockchain[];
  watchOnly: boolean;
  spendableScriptTypes: string[];
  syncState: 'none' | 'syncing' | 'synced' | 'error';
  /** The account descriptor of an xpub wallet, else null. */
  descriptor: string | null;
  addresses: HardwareWalletAddress[];
}

/** `POST wallet/wallets/xpub` (`WalletXpubWalletRequest`): an account key with its origin, never a private key. */
export interface HardwareXpubRequest {
  blockchain: PasskeyBitcoinBlockchain;
  extendedKey: string;
  scriptType?: 'wpkh';
}

export interface HardwareWalletBackend {
  getWallets: () => Promise<{ items: HardwareWalletEntry[] }>;
  createXpubWallet: (request: HardwareXpubRequest) => Promise<HardwareWalletEntry>;
}

export const HARDWARE_BACKEND_MISSING = 'Hardware wallets are not available in this version of the wallet yet.';

// The calls of the released client, or undefined while the installed one lacks them.
export function hardwareBackend(walletApi: object): HardwareWalletBackend | undefined {
  const api = walletApi as Partial<HardwareWalletBackend>;
  if (typeof api.getWallets !== 'function' || typeof api.createXpubWallet !== 'function') return undefined;
  return { getWallets: api.getWallets, createXpubWallet: api.createXpubWallet };
}

/** The device accounts of the list: the xpub wallets of this blockchain. */
export function deviceAccounts(
  entries: HardwareWalletEntry[],
  blockchain: PasskeyBitcoinBlockchain,
): HardwareWalletEntry[] {
  return entries.filter((entry) => entry.kind === 'xpub' && entry.blockchains.includes(blockchain));
}

/**
 * The wallet a device account is already registered as on this blockchain (its descriptor names the public key of the
 * account key `[origin]xpub…`), if any. Until wallet-api answers the existing wallet itself (docs/hardware-wallets.md,
 * "Required API work"), this lookup keeps a second connect from registering the account again.
 */
export function registeredAccount(
  entries: HardwareWalletEntry[],
  extendedKey: string,
  blockchain: PasskeyBitcoinBlockchain,
): HardwareWalletEntry | undefined {
  const xpub = extendedKey.slice(extendedKey.indexOf(']') + 1);
  return deviceAccounts(entries, blockchain).find((entry) => entry.descriptor?.includes(xpub) === true);
}

/** The master fingerprint of an account descriptor (`wpkh([f23a9c01/84h/0h/0h]xpub…/<0;1>/*)`), for the label. */
export function descriptorFingerprint(descriptor: string | null): string | undefined {
  return descriptor ? /\[([0-9a-f]{8})\//i.exec(descriptor)?.[1]?.toLowerCase() : undefined;
}
