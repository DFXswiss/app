import type { WalletBitcoinAccount, WalletBitcoinWalletSelector } from '@dfx.swiss/core';
import type {
  importPreview,
  ManagedWallet as PackageManagedWallet,
  recognizeWalletImport,
  WalletManagement as PackageWalletManagement,
} from '@dfx.swiss/wallet';

// The types of the further wallets (switch walletManagement) as the pinned @dfx.swiss/wallet 1.0.0-beta.35 and
// @dfx.swiss/core 1.0.0-beta.29 export them. Every wallet file takes them from here, so these imports are the only places that need
// those package versions for their types.

// The wallet management of a session: list, add, remove; it encrypts private keys on this device.
export type WalletManagement = PackageWalletManagement;

// One wallet of the list with the name this device can read.
export type ManagedWallet = PackageManagedWallet;

// The kinds wallet-api answers: passkey, seed, private-key, xpub, address.
export type ManagedWalletKind = ManagedWallet['wallet']['kind'];

// The name wallet-api lists for an address or xpub wallet (its feature walletNames; switch walletDataCentral). The
// pinned @dfx.swiss/core types the list entry without it (DFXswiss/packages#334 adds an optional `name`), so it is read
// here as an optional field: absent from an older wallet-api, null without a name.
export function listedWalletName(wallet: ManagedWallet['wallet']): string | undefined {
  const name: unknown = (wallet as { name?: unknown }).name;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

// One fixed address of a wallet of the list.
export type ManagedWalletAddress = ManagedWallet['wallet']['addresses'][number];

// The key of this passkey that opens and encrypts the account's secrets (WalletApiAuth hands it over with an unlocked
// login), and the session WalletManagement is built for.
export type WalletManagementSession = ConstructorParameters<typeof PackageWalletManagement>[1];
export type WalletSlotKey = WalletManagementSession['slotKey'];

// The wallet a balance read answers: `importId` names a wallet of the list other than the passkey wallet.
export type WalletSelector = WalletBitcoinWalletSelector;

// What the package recognised in a pasted, typed or scanned text (recognizeWalletImport): addresses, an extended
// public key, a descriptor, a private key, recovery words, or why it cannot be added. It may hold a secret, which stays
// in memory on this device.
export type WalletImportRecognition = ReturnType<typeof recognizeWalletImport>;

// A recognition that can be added: everything but `unsupported`.
export type WalletImportTarget = Exclude<WalletImportRecognition, { kind: 'unsupported' }>;

// Why a recognised text cannot be added.
export type WalletImportUnsupportedReason = Extract<WalletImportRecognition, { kind: 'unsupported' }>['reason'];

// The package's preview of a recognition: what it is, whether it is watch-only, and lines that never hold the secret.
export type WalletImportPreview = ReturnType<typeof importPreview>;

// wallet-api's answer for an extended public key whose script type the key does not tell: each script type with its
// descriptor, whether it has been used, its transaction count and balance, and `complete: false` while it still syncs.
export type XpubCandidates = Awaited<ReturnType<PackageWalletManagement['xpubCandidates']>>;
export type XpubCandidate = XpubCandidates['candidates'][number];

// What the sheet reads of such a balance: the total, and `complete: false` while wallet-api still syncs the wallet.
export type WalletBalanceAnswer = Pick<WalletBitcoinAccount, 'balance'> &
  Partial<Pick<WalletBitcoinAccount, 'complete'>>;
