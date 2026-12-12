import type { WalletBitcoinAccount, WalletBitcoinWalletSelector } from '@dfx.swiss/core';
import type {
  ManagedWallet as PackageManagedWallet,
  WalletManagement as PackageWalletManagement,
} from '@dfx.swiss/wallet';

// The types of the further wallets (switch walletManagement) as the pinned @dfx.swiss/wallet 1.0.0-beta.10 and
// @dfx.swiss/core 1.0.0-beta.5 export them. Every wallet file takes them from here, so these imports are the only places that need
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

// What the sheet reads of such a balance: the total, and `complete: false` while wallet-api still syncs the wallet.
export type WalletBalanceAnswer = Pick<WalletBitcoinAccount, 'balance'> &
  Partial<Pick<WalletBitcoinAccount, 'complete'>>;
