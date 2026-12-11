import { browserStorage } from './passkey-cache-legacy';

// wallet-api stores no name of a watch-only wallet (address or extended public key): the client keeps it on the
// device (wallet-api README, "Wallets"). Only these names live here, keyed by the wallet id, never a key or an address.
// A private-key or seed wallet carries its name inside its ciphertext instead.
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
