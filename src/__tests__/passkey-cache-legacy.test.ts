import {
  browserStorage,
  credentialCacheStorageKey,
  dropLegacyArchives,
  dropLegacyCredentialEntries,
  isCurrentCredentialEntry,
  moveCredentialEntries,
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

  // Switch walletDataCentral on: the entries that break registration still go, but no copy is written.
  describe('without a copy', () => {
    it('clears the exact old-app entry and unparseable JSON', () => {
      window.localStorage.setItem(KEY, JSON.stringify([oldAppEntry]));
      expect(dropLegacyCredentialEntries(window.localStorage, KEY, now, false)).toBe('cleared');
      expect(snapshot()).toEqual({});

      window.localStorage.setItem(KEY, '[{"credentialId":');
      expect(dropLegacyCredentialEntries(window.localStorage, KEY, now, false)).toBe('cleared');
      expect(snapshot()).toEqual({});
    });

    it('keeps the current entry next to an old-app one', () => {
      window.localStorage.setItem(KEY, JSON.stringify([oldAppEntry, currentEntry]));
      expect(dropLegacyCredentialEntries(window.localStorage, KEY, now, false)).toBe('filtered');
      expect(snapshot()).toEqual({ [KEY]: JSON.stringify([currentEntry]) });
    });

    it('leaves a current entry alone', () => {
      window.localStorage.setItem(KEY, JSON.stringify([currentEntry]));
      expect(dropLegacyCredentialEntries(window.localStorage, KEY, now, false)).toBe('clean');
      expect(snapshot()).toEqual({ [KEY]: JSON.stringify([currentEntry]) });
    });
  });
});

describe('dropLegacyArchives', () => {
  const PREFIX = 'dfx.wallet.credentials.v1';

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('removes every archived copy under the prefix and keeps everything else', () => {
    window.localStorage.setItem(LEGACY_KEY, '[]');
    window.localStorage.setItem(`${PREFIX}.stg.localhost.legacy-1`, 'not json');
    window.localStorage.setItem(`${PREFIX}.app.dfx.swiss.legacy-1800000000000`, '[]');
    window.localStorage.setItem(KEY, JSON.stringify([currentEntry]));
    window.localStorage.setItem(`${KEY}.legacy-`, 'no timestamp');
    window.localStorage.setItem(`${KEY}.legacy-1.bak`, 'not a copy');
    window.localStorage.setItem('other.app.legacy-1700000000000', 'another prefix');
    window.localStorage.setItem(`${PREFIX}legacy-1`, 'no separator');

    expect(dropLegacyArchives(window.localStorage, PREFIX)).toBe(3);
    expect(snapshot()).toEqual({
      [KEY]: JSON.stringify([currentEntry]),
      [`${KEY}.legacy-`]: 'no timestamp',
      [`${KEY}.legacy-1.bak`]: 'not a copy',
      'other.app.legacy-1700000000000': 'another prefix',
      [`${PREFIX}legacy-1`]: 'no separator',
    });
    // A second run finds nothing.
    expect(dropLegacyArchives(window.localStorage, PREFIX)).toBe(0);
  });

  it('reports an unavailable storage and never throws when the storage fails', () => {
    expect(dropLegacyArchives(undefined, PREFIX)).toBe('unavailable');
    const unreadable = storageStub({
      length: 1,
      key: jest.fn(() => {
        throw new Error('SecurityError');
      }),
    });
    expect(dropLegacyArchives(unreadable, PREFIX)).toBe('unavailable');
    const undeletable = storageStub({
      length: 1,
      key: jest.fn(() => LEGACY_KEY),
      removeItem: jest.fn(() => {
        throw new Error('SecurityError');
      }),
    });
    expect(dropLegacyArchives(undeletable, PREFIX)).toBe('unavailable');
  });

  it('skips a slot the storage answers with null', () => {
    const removeItem = jest.fn();
    const sparse = storageStub({
      length: 2,
      key: jest.fn((index: number) => (index === 0 ? null : LEGACY_KEY)),
      removeItem,
    });
    expect(dropLegacyArchives(sparse, PREFIX)).toBe(1);
    expect(removeItem).toHaveBeenCalledWith(LEGACY_KEY);
  });
});

describe('moveCredentialEntries', () => {
  const FROM = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
  const TO = 'dfx.wallet.credentials.v1.stg.localhost';
  const first = { credentialId: 'Zmlyc3Q', rpId: 'localhost', state: 'active', createdAt: 1 };
  const second = { credentialId: 'c2Vjb25k', rpId: 'localhost', state: 'pending', createdAt: 2 };

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('reports unavailable without a storage', () => {
    expect(moveCredentialEntries(undefined, FROM, TO)).toBe('unavailable');
  });

  it('does nothing when the old key is empty', () => {
    window.localStorage.setItem(TO, JSON.stringify([first]));

    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('clean');
    expect(snapshot()).toEqual({ [TO]: JSON.stringify([first]) });
  });

  it('moves the entries to an empty new key and removes the old key', () => {
    window.localStorage.setItem(FROM, JSON.stringify([first, second]));

    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('moved');
    expect(snapshot()).toEqual({ [TO]: JSON.stringify([first, second]) });
  });

  it('keeps the entries under the new key and adds only credential ids it does not hold', () => {
    const newer = { ...first, state: 'revoked', createdAt: 3 };
    window.localStorage.setItem(TO, JSON.stringify([newer]));
    window.localStorage.setItem(FROM, JSON.stringify([first, second, 'not an entry']));

    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('merged');
    expect(snapshot()).toEqual({ [TO]: JSON.stringify([newer, second, 'not an entry']) });
  });

  it('leaves both keys alone when the old value is not a JSON list', () => {
    window.localStorage.setItem(FROM, '{"credentialId":"x"}');
    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('clean');
    window.localStorage.setItem(FROM, 'not json');
    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('clean');
    expect(snapshot()).toEqual({ [FROM]: 'not json' });
  });

  it('leaves both keys alone when the new value is not a JSON list', () => {
    window.localStorage.setItem(FROM, JSON.stringify([first]));
    window.localStorage.setItem(TO, 'not json');

    expect(moveCredentialEntries(window.localStorage, FROM, TO)).toBe('clean');
    expect(snapshot()).toEqual({ [FROM]: JSON.stringify([first]), [TO]: 'not json' });
  });

  it('reports unavailable and keeps the old key when the storage refuses the write', () => {
    const removeItem = jest.fn();
    const full = storageStub({
      getItem: jest.fn((key: string) => (key === FROM ? JSON.stringify([first]) : null)),
      setItem: jest.fn(() => {
        throw new Error('QuotaExceededError');
      }),
      removeItem,
    });

    expect(moveCredentialEntries(full, FROM, TO)).toBe('unavailable');
    expect(removeItem).not.toHaveBeenCalled();
  });
});
