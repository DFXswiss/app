import type { PasskeyBitcoinBlockchain } from './passkey-bitcoin';

// The wallet-api calls the hardware wallet screens use, in the API shape of the wallet management client of
// DFXswiss/packages#310 (wallet-api#93, `wallet/wallets`). That client is not released yet; the installed
// @dfx.swiss/react has no getWallets or createXpubWallet. The screens take these calls from useWalletApi when it has
// them and say otherwise that hardware wallets are not available in this version; nothing is called another way.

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

/** The wallet a device account is already registered as (its descriptor names the account key), if any. */
export function registeredAccount(entries: HardwareWalletEntry[], xpub: string): HardwareWalletEntry | undefined {
  return entries.find((entry) => entry.kind === 'xpub' && entry.descriptor?.includes(xpub) === true);
}

/** The master fingerprint of an account descriptor (`wpkh([f23a9c01/84h/0h/0h]xpub…/<0;1>/*)`), for the label. */
export function descriptorFingerprint(descriptor: string | null): string | undefined {
  return descriptor ? /\[([0-9a-f]{8})\//i.exec(descriptor)?.[1]?.toLowerCase() : undefined;
}
