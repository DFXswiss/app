import {
  browserStorage,
  credentialCacheStorageKey,
  dropLegacyCredentialEntries,
  isCurrentCredentialEntry,
} from '../components/home/wallet/passkey-cache-legacy';

const KEY = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
const now = () => 1700000000000;
const LEGACY_KEY = `${KEY}.legacy-1700000000000`;

// The entry the earlier backend-passkey app left on the retired staging host stg.app.dfx.swiss, in the
// shape observed there; its rpId is kept as observed. Values the report elided are placeholders; the keys
// and nesting are the observed ones.
const oldAppEntry = {
  credentialId: 'b2xkLWFwcC1jcmVkZW50aWFs',
  rpId: 'stg.app.dfx.swiss',
  state: 'active',
  seedCheckAddress: '0x0000000000000000000000000000000000000001',
  publicData: {
    seedCheckAddress: '0x0000000000000000000000000000000000000001',
    evm: [{ index: 0, address: '0x0000000000000000000000000000000000000001' }],
    bitcoin: {
      network: 'testnet4',
      xpub: 'tpubPlaceholder',
      fingerprint: '00000000',
      receive0: 'tb1qplaceholder',
    },
    spark: { address: 'sparkplaceholder' },
  },
};

// An entry the current SDK may write: a credential id with the relying party and its state, no old-app data.
const currentEntry = { credentialId: 'Y3VycmVudC1jcmVkZW50aWFs', rpId: 'stg-app.dfx.swiss', state: 'active' };

function snapshot(): Record<string, string | null> {
  const items: Record<string, string | null> = {};
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i) as string;
    items[key] = window.localStorage.getItem(key);
  }
  return items;
}

function storageStub(overrides: Partial<Storage>): Storage {
  return {
    length: 0,
    clear: jest.fn(),
    key: jest.fn(),
    getItem: jest.fn(() => null),
    setItem: jest.fn(),
    removeItem: jest.fn(),
    ...overrides,
  } as Storage;
}

describe('isCurrentCredentialEntry', () => {
  it('rejects the old app entry and anything without a credential id', () => {
    expect(isCurrentCredentialEntry(oldAppEntry)).toBe(false);
    expect(isCurrentCredentialEntry(null)).toBe(false);
    expect(isCurrentCredentialEntry('entry')).toBe(false);
    expect(isCurrentCredentialEntry([currentEntry])).toBe(false);
    expect(isCurrentCredentialEntry({ rpId: 'stg-app.dfx.swiss' })).toBe(false);
    expect(isCurrentCredentialEntry({ credentialId: '' })).toBe(false);
    expect(isCurrentCredentialEntry({ credentialId: 42 })).toBe(false);
  });

  it('rejects each old-app publicData marker on its own', () => {
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: { evm: [] } })).toBe(false);
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: { spark: {} } })).toBe(false);
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: { bitcoin: { network: 'testnet4' } } })).toBe(false);
  });

  it('keeps entries without old-app data', () => {
    expect(isCurrentCredentialEntry(currentEntry)).toBe(true);
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: 'opaque' })).toBe(true);
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: { bitcoin: 'opaque' } })).toBe(true);
    expect(isCurrentCredentialEntry({ ...currentEntry, publicData: { bitcoin: { network: 'mainnet' } } })).toBe(true);
  });
});

describe('credentialCacheStorageKey', () => {
  it('joins the prefix and the relying party the way the observed key does', () => {
    expect(credentialCacheStorageKey('dfx.wallet.credentials.v1', 'stg-app.dfx.swiss')).toBe(KEY);
  });
});

describe('browserStorage', () => {
  it('returns window.localStorage by default', () => {
    expect(browserStorage()).toBe(window.localStorage);
  });

  it('returns undefined when the storage cannot be reached', () => {
    expect(
      browserStorage(() => {
        throw new Error('SecurityError');
      }),
    ).toBeUndefined();
  });
});

describe('dropLegacyCredentialEntries', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('moves the exact old-app entry aside and clears the key', () => {
    const raw = JSON.stringify([oldAppEntry]);
    window.localStorage.setItem(KEY, raw);

    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('cleared');
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(window.localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('keeps a current-shape entry untouched', () => {
    const raw = JSON.stringify([currentEntry]);
    window.localStorage.setItem(KEY, raw);

    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('clean');
    expect(window.localStorage.getItem(KEY)).toBe(raw);
    expect(window.localStorage.length).toBe(1);
  });

  it('drops only the old-app entry next to a current one and keeps a copy of the original', () => {
    const raw = JSON.stringify([oldAppEntry, currentEntry]);
    window.localStorage.setItem(KEY, raw);

    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('filtered');
    expect(JSON.parse(window.localStorage.getItem(KEY) as string)).toEqual([currentEntry]);
    expect(window.localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('moves unparseable JSON aside', () => {
    window.localStorage.setItem(KEY, '[{"credentialId":');

    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('cleared');
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(window.localStorage.getItem(LEGACY_KEY)).toBe('[{"credentialId":');
  });

  it('is idempotent: a second run changes nothing', () => {
    window.localStorage.setItem(KEY, JSON.stringify([oldAppEntry, currentEntry]));
    dropLegacyCredentialEntries(window.localStorage, KEY, now);
    const after = snapshot();

    expect(dropLegacyCredentialEntries(window.localStorage, KEY, () => 1800000000000)).toBe('clean');
    expect(snapshot()).toEqual(after);
  });

  it('leaves a missing key and a value that is not a list alone', () => {
    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('clean');
    window.localStorage.setItem(KEY, '{"credentialId":"x"}');
    expect(dropLegacyCredentialEntries(window.localStorage, KEY, now)).toBe('clean');
    expect(window.localStorage.getItem(KEY)).toBe('{"credentialId":"x"}');
    expect(window.localStorage.length).toBe(1);
  });

  it('stamps the copy with the current time by default', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1234);
    window.localStorage.setItem(KEY, 'not json');

    expect(dropLegacyCredentialEntries(window.localStorage, KEY)).toBe('cleared');
    expect(window.localStorage.getItem(`${KEY}.legacy-1234`)).toBe('not json');
  });

  it('reports an unavailable storage', () => {
    expect(dropLegacyCredentialEntries(undefined, KEY, now)).toBe('unavailable');
  });

  it('never throws when the storage fails', () => {
    const unreadable = storageStub({
      getItem: jest.fn(() => {
        throw new Error('SecurityError');
      }),
    });
    expect(dropLegacyCredentialEntries(unreadable, KEY, now)).toBe('unavailable');

    const undeletable = storageStub({
      getItem: jest.fn(() => JSON.stringify([oldAppEntry])),
      removeItem: jest.fn(() => {
        throw new Error('SecurityError');
      }),
    });
    expect(dropLegacyCredentialEntries(undeletable, KEY, now)).toBe('unavailable');
  });

  it('still drops the old entry when the copy cannot be written', () => {
    const removeItem = jest.fn();
    const full = storageStub({
      getItem: jest.fn(() => JSON.stringify([oldAppEntry])),
      setItem: jest.fn(() => {
        throw new Error('QuotaExceededError');
      }),
      removeItem,
    });

    expect(dropLegacyCredentialEntries(full, KEY, now)).toBe('cleared');
    expect(removeItem).toHaveBeenCalledWith(KEY);
  });
});
