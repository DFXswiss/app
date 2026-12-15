// The earlier backend-passkey app wrote its passkeys into the same localStorage key the wallet SDK's
// CredentialCache reads (`<prefix>.<rpId>`), but in its own shape: next to credentialId, rpId and state
// it carried `seedCheckAddress` and a `publicData` block with EVM, Spark and testnet4 Bitcoin data.
// With such an entry present, "Open a new account" failed before register/finish was called. This
// module runs before the CredentialCache is built and moves those entries out of the SDK's way.
//
// Only entries that are recognisably not the SDK's are dropped: anything that is not an object with a
// non-empty string credentialId, and anything carrying the old app's publicData. Every other entry is
// kept as it was. While the switch walletDataCentral is off, the original value is copied to
// `<key>.legacy-<timestamp>` before the key is changed; while it is on, no copy is written (owner decision of
// 2026-12-12: the copies are not required) and dropLegacyArchives removes the copies an earlier build wrote.
// Unparseable JSON is dropped as a whole. A second run finds nothing to do.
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

// `keepCopy` false (switch walletDataCentral on) drops the entries without writing a copy.
export function dropLegacyCredentialEntries(
  storage: Storage | undefined,
  key: string,
  now: () => number = Date.now,
  keepCopy = true,
): CredentialCacheCleanup {
  if (!storage) return 'unavailable';
  try {
    const raw = storage.getItem(key);
    if (raw === null) return 'clean';

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (keepCopy) archive(storage, key, raw, now);
      storage.removeItem(key);
      return 'cleared';
    }

    // A value that parses but is not a list is not the old app's either; it is left to the SDK.
    if (!Array.isArray(parsed)) return 'clean';

    const kept = parsed.filter(isCurrentCredentialEntry);
    if (kept.length === parsed.length) return 'clean';

    if (keepCopy) archive(storage, key, raw, now);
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

// The copies dropLegacyCredentialEntries wrote while it kept them: `<prefix>.<rpId>.legacy-<timestamp>`, for every
// relying party and environment key under `prefix`.
const LEGACY_COPY = /\.legacy-\d+$/;

// Removes every such copy under `prefix` (switch walletDataCentral on; owner decision of 2026-12-12, nothing is kept or
// uploaded) and answers how many it removed. The keys are collected first, as removing one renumbers the storage. No
// step ever throws: a storage that cannot be read or written answers 'unavailable' and keeps what it has.
export function dropLegacyArchives(storage: Storage | undefined, prefix: string): number | 'unavailable' {
  if (!storage) return 'unavailable';
  try {
    const copies: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(`${prefix}.`) && LEGACY_COPY.test(key)) copies.push(key);
    }
    for (const key of copies) storage.removeItem(key);
    return copies.length;
  } catch {
    return 'unavailable';
  }
}

export type CredentialCacheMove = 'unavailable' | 'clean' | 'moved' | 'merged';

function credentialIdOfEntry(entry: unknown): string | undefined {
  return isRecord(entry) && typeof entry.credentialId === 'string' && entry.credentialId
    ? entry.credentialId
    : undefined;
}

function readList(storage: Storage, key: string): unknown[] | null | 'invalid' {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : 'invalid';
  } catch {
    return 'invalid';
  }
}

// A STG or DEV build on localhost kept its cache under the key of the environment's app host until its cache got a
// key of its own (`<prefix>.<env>.localhost`, wallet-client.ts). This moves those entries to the new key, so their
// credential ids stay in `excludeCredentials`: entries already under the new key win, the others are added, and the
// old key is removed. A value at either key that is not a JSON list is left as it is, and so is the old key then.
// No step ever throws: a storage that cannot be read or written leaves both keys to the SDK as they are.
export function moveCredentialEntries(storage: Storage | undefined, from: string, to: string): CredentialCacheMove {
  if (!storage) return 'unavailable';
  try {
    const moving = readList(storage, from);
    if (moving === null || moving === 'invalid') return 'clean';
    const present = readList(storage, to);
    if (present === 'invalid') return 'clean';

    const kept = present ?? [];
    const keptIds = new Set(kept.map(credentialIdOfEntry).filter((id): id is string => id !== undefined));
    const added = moving.filter((entry) => {
      const id = credentialIdOfEntry(entry);
      return id === undefined || !keptIds.has(id);
    });
    storage.setItem(to, JSON.stringify([...kept, ...added]));
    storage.removeItem(from);
    return present === null ? 'moved' : 'merged';
  } catch {
    return 'unavailable';
  }
}
