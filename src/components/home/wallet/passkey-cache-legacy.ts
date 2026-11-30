// The earlier backend-passkey app wrote its passkeys into the same localStorage key the wallet SDK's
// CredentialCache reads (`<prefix>.<rpId>`), but in its own shape: next to credentialId, rpId and state
// it carried `seedCheckAddress` and a `publicData` block with EVM, Spark and testnet4 Bitcoin data.
// With such an entry present, "Open a new account" failed before register/finish was called. This
// module runs before the CredentialCache is built and moves those entries out of the SDK's way.
//
// Only entries that are recognisably not the SDK's are dropped: anything that is not an object with a
// non-empty string credentialId, and anything carrying the old app's publicData. Every other entry is
// kept as it was. The original value is copied to `<key>.legacy-<timestamp>` before the key is changed,
// so nothing is lost. Unparseable JSON is moved aside as a whole. A second run finds nothing to do.
// No step ever throws: a storage that cannot be read or written leaves the SDK to cope as before.

export type CredentialCacheCleanup = 'unavailable' | 'clean' | 'filtered' | 'cleared';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function carriesOldAppPublicData(entry: Record<string, unknown>): boolean {
  const data = entry.publicData;
  if (!isRecord(data)) return false;
  if ('evm' in data || 'spark' in data) return true;
  return isRecord(data.bitcoin) && data.bitcoin.network === 'testnet4';
}

export function isCurrentCredentialEntry(entry: unknown): boolean {
  if (!isRecord(entry)) return false;
  if (typeof entry.credentialId !== 'string' || !entry.credentialId) return false;
  return !carriesOldAppPublicData(entry);
}

export function credentialCacheStorageKey(prefix: string, rpId: string): string {
  return `${prefix}.${rpId}`;
}

export function browserStorage(read: () => Storage = () => window.localStorage): Storage | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

// Keeping a copy is best effort: when the copy cannot be written (quota), the entry is still dropped,
// because leaving it in place keeps registration broken.
function archive(storage: Storage, key: string, raw: string, now: () => number): void {
  try {
    storage.setItem(`${key}.legacy-${now()}`, raw);
  } catch {
    // dropped without a copy
  }
}

export function dropLegacyCredentialEntries(
  storage: Storage | undefined,
  key: string,
  now: () => number = Date.now,
): CredentialCacheCleanup {
  if (!storage) return 'unavailable';
  try {
    const raw = storage.getItem(key);
    if (raw === null) return 'clean';

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      archive(storage, key, raw, now);
      storage.removeItem(key);
      return 'cleared';
    }

    // A value that parses but is not a list is not the old app's either; it is left to the SDK.
    if (!Array.isArray(parsed)) return 'clean';

    const kept = parsed.filter(isCurrentCredentialEntry);
    if (kept.length === parsed.length) return 'clean';

    archive(storage, key, raw, now);
    if (kept.length === 0) {
      storage.removeItem(key);
      return 'cleared';
    }
    storage.setItem(key, JSON.stringify(kept));
    return 'filtered';
  } catch {
    return 'unavailable';
  }
}
