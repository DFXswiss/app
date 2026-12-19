import { browserStorage } from './passkey-cache-legacy';

// The names of watch-only wallets (address or extended public key) on this device, a known violation of "The device
// never stores wallet data" (CONTRIBUTING.md). Only while the switch walletDataCentral is off: then the names live
// here, keyed by the wallet id, never a key or an address. While it is on, wallet-api stores the name with the wallet
// (its feature walletNames: the name of a create request, POST /v1/wallet/wallets/:id/name, `name` of the list), the
// app reads and writes nothing here, and forgetWalletLabels removes what an earlier build kept (owner decision of
// 2026-12-12: deleted, not uploaded). A private-key or seed wallet carries its name inside its ciphertext instead.
export const WALLET_LABELS_KEY = 'dfx.wallet.labels.v1';

function readAll(storage: Storage | undefined): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(WALLET_LABELS_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

function writeAll(storage: Storage | undefined, labels: Record<string, string>): void {
  try {
    storage?.setItem(WALLET_LABELS_KEY, JSON.stringify(labels));
  } catch {
    // Best effort: without storage the wallet shows its kind instead of the name.
  }
}

export function walletLabels(storage: Storage | undefined = browserStorage()): Record<string, string> {
  return readAll(storage);
}

export function storeWalletLabel(id: string, name: string, storage: Storage | undefined = browserStorage()): void {
  writeAll(storage, { ...readAll(storage), [id]: name });
}

export function dropWalletLabel(id: string, storage: Storage | undefined = browserStorage()): void {
  const labels = readAll(storage);
  delete labels[id];
  writeAll(storage, labels);
}

// Removes every name this device kept (switch walletDataCentral on). Best effort: a storage that refuses keeps them.
export function forgetWalletLabels(storage: Storage | undefined = browserStorage()): void {
  try {
    storage?.removeItem(WALLET_LABELS_KEY);
  } catch {
    // Nothing reads them while the switch is on; the next start tries again.
  }
}
