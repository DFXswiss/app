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

/**
 * The entries of `GET wallet/wallets` this screen shows: the xpub wallets of the open blockchain. This only selects what
 * to display from wallet-api's answer, by two fields it returns; it computes nothing. wallet-api takes the filter
 * (`kind`, `blockchain`, wallet-api#117), but `getWallets` of the released client sends no query yet
 * (docs/hardware-wallets.md, "Required API work"); once it does, the screen asks for these entries instead.
 */
export function deviceAccounts(
  entries: HardwareWalletEntry[],
  blockchain: PasskeyBitcoinBlockchain,
): HardwareWalletEntry[] {
  return entries.filter((entry) => entry.kind === 'xpub' && entry.blockchains.includes(blockchain));
}

// wallet-api's refusal of `POST wallet/wallets/xpub` for an account key this wallet account holds in another form
// (README of wallet-api, "Wallets"): the passkey wallet, an imported seed or an xpub wallet with another descriptor on
// that blockchain. The same key as an xpub wallet with the same descriptor is no refusal: wallet-api answers that
// wallet (200, wallet-api#117), and the page connects the device to it like to a new one.
const ALREADY_REGISTERED = 'DescriptorRegisteredInAccount';

export const HARDWARE_ACCOUNT_REGISTERED = 'This account is already in your wallet.';
export const HARDWARE_ACCOUNT_REFUSED = 'The account could not be added. Try again.';

/** The text of wallet-api's refusal of a registration, by its documented code. */
export function registrationErrorText(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === ALREADY_REGISTERED ? HARDWARE_ACCOUNT_REGISTERED : HARDWARE_ACCOUNT_REFUSED;
}

/** The master fingerprint of an account descriptor (`wpkh([f23a9c01/84h/0h/0h]xpub…/<0;1>/*)`), for the label. */
export function descriptorFingerprint(descriptor: string | null): string | undefined {
  return descriptor ? /\[([0-9a-f]{8})\//i.exec(descriptor)?.[1]?.toLowerCase() : undefined;
}
