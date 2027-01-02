import {
  WALLET_EVM_NETWORK_IDS,
  WALLET_NETWORK_IDS,
  walletNetworkAvailability,
  type WalletConfig,
} from '@dfx.swiss/core';
import { act, renderHook } from '@testing-library/react';
import {
  DEFAULT_MODE,
  getModeState,
  MODE_NETWORKS,
  MODE_SAVE_FAILED,
  ensureModeRead,
  expertModeOffered,
  expertModeOn,
  hostedTestChain,
  knownNetwork,
  MODE_OFF_ELSEWHERE,
  MODE_RATE_LIMITED,
  MODE_READ_TIMEOUT_MS,
  modeReading,
  modeEpoch,
  modeLoaded,
  modeLoading,
  modeReadFailed,
  modeSettingsOf,
  modeStateOf,
  networkIdOf,
  networkInMode,
  networksOf,
  offeredMode,
  offersMode,
  resetModeState,
  saveMode,
  savedModeSettings,
  sharesTestAsset,
  shownMode,
  soleNetwork,
  subscribeModeState,
  testAssetNetworks,
  useModeState,
} from '../components/home/wallet/passkey-network-mode';
import { FeatureFlags } from '../config/feature-flags';

// The account's Expert mode and network mode (switch walletExpertMode): what each settings answer means, which mode the
// wallet shows per session, and how a save shows only what wallet-api stored. The cases set the switch themselves. The
// networks of each mode follow wallet-api's `networks` of GET /v1/wallet/config alone (a policy per case).
const configuredFlags = { ...FeatureFlags };
beforeEach(() => {
  FeatureFlags.walletExpertMode = true;
  resetModeState();
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

// A policy with exactly the named networks on.
function only(...ids: string[]) {
  return policyOf({ networks: Object.fromEntries(WALLET_NETWORK_IDS.map((id) => [id, ids.includes(id)])) });
}

// The availability @dfx.swiss/core reads from a config answer, also one without `networks`.
function policyOf(value: unknown) {
  return walletNetworkAvailability(value as WalletConfig);
}
const ALL = only(...WALLET_NETWORK_IDS);

const disabled = () => Object.assign(new Error('off'), { statusCode: 403, code: 'WalletFeatureDisabled' });

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('the networks of each mode', () => {
  it('offers every network of each mode, in order, where wallet-api offers all of them', () => {
    expect(networksOf('mainnet', ALL, 'mainnet')).toEqual(['bitcoin', 'spark', 'lightning']);
    expect(networksOf('testnet', ALL, 'mainnet')).toEqual(['mutinynet', 'waystone']);
    // No Regtest choice in either mode.
    expect(Object.values(MODE_NETWORKS).flat().join(' ')).not.toMatch(/regtest/i);
  });

  it('names the registry network of each network; Bitcoin Onchain by the chain the session runs on', () => {
    expect(networkIdOf('bitcoin', 'mainnet')).toBe('Bitcoin');
    expect(networkIdOf('bitcoin', 'regtest')).toBe('BitcoinRegtest');
    expect(networkIdOf('bitcoin', 'testnet4')).toBe('BitcoinTestnet4');
    expect(networkIdOf('spark', 'mainnet')).toBe('Spark');
    expect(networkIdOf('lightning', 'mainnet')).toBe('Lightning');
    expect(networkIdOf('mutinynet', 'mainnet')).toBe('BitcoinMutinynet');
    expect(networkIdOf('waystone', 'regtest')).toBe('Waystone');
  });

  it.each([
    ['nothing before the config answered', undefined, 'mainnet', [], []],
    ['nothing from a wallet-api without networks', policyOf({ families: {} }), 'mainnet', [], []],
    [
      'DEV: Waystone alone on Testnet',
      only('Bitcoin', 'Spark', 'Lightning', 'Waystone'),
      'mainnet',
      ['bitcoin', 'spark', 'lightning'],
      ['waystone'],
    ],
    ['Mutinynet alone on Testnet', only('BitcoinMutinynet'), 'mainnet', [], ['mutinynet']],
    ['Lightning without Spark', only('Lightning'), 'mainnet', ['lightning'], []],
    ['Spark without Lightning', only('Spark'), 'mainnet', ['spark'], []],
    [
      'Bitcoin off, the rest on',
      only('Spark', 'Lightning', 'BitcoinMutinynet', 'Waystone'),
      'mainnet',
      ['spark', 'lightning'],
      ['mutinynet', 'waystone'],
    ],
    ['a regtest session: its own entry, not Bitcoin', only('Bitcoin'), 'regtest', [], []],
    ['a regtest session with BitcoinRegtest', only('BitcoinRegtest'), 'regtest', ['bitcoin'], []],
    ['BitcoinRegtest never stands for Waystone', only('BitcoinRegtest'), 'mainnet', [], []],
  ] as const)('offers %s', (_name, policy, chain, mainnet, testnet) => {
    expect(networksOf('mainnet', policy, chain)).toEqual(mainnet);
    expect(networksOf('testnet', policy, chain)).toEqual(testnet);
  });

  it('opens a sole network directly, and none where there are several or none', () => {
    expect(soleNetwork(['waystone'])).toBe('waystone');
    expect(soleNetwork(['mutinynet'])).toBe('mutinynet');
    expect(soleNetwork(['mutinynet', 'waystone'])).toBeUndefined();
    expect(soleNetwork([])).toBeUndefined();
  });

  it('takes a network named by a link only when it is offered', () => {
    expect(networkInMode('waystone', ['mutinynet', 'waystone'])).toBe('waystone');
    expect(networkInMode('mutinynet', ['waystone'])).toBeUndefined();
    expect(networkInMode('bitcoin', ['waystone'])).toBeUndefined();
    expect(networkInMode(null, ['bitcoin'])).toBeUndefined();
    expect(networkInMode('regtest', ['bitcoin'])).toBeUndefined();
  });

  it('knows a linked network by its name, and nothing else', () => {
    expect(knownNetwork('mutinynet')).toBe('mutinynet');
    expect(knownNetwork('waystone')).toBe('waystone');
    expect(knownNetwork('Waystone')).toBeUndefined();
    expect(knownNetwork('regtest')).toBeUndefined();
    expect(knownNetwork(null)).toBeUndefined();
  });
});

describe('offeredMode', () => {
  const offers = (modes: string[]) => (mode: string) => modes.includes(mode);

  it("keeps the account's mode where it offers a network, also where both do", () => {
    expect(offeredMode('mainnet', offers(['mainnet', 'testnet']))).toBe('mainnet');
    expect(offeredMode('testnet', offers(['mainnet', 'testnet']))).toBe('testnet');
    expect(offeredMode('testnet', offers(['testnet']))).toBe('testnet');
  });

  it('shows the other mode where only that one offers a network, whatever the account stored', () => {
    expect(offeredMode('mainnet', offers(['testnet']))).toBe('testnet');
    expect(offeredMode('testnet', offers(['mainnet']))).toBe('mainnet');
  });

  it('waits for the account only where its answer decides: a sole mode with a network shows at once', () => {
    expect(offeredMode(undefined, offers(['mainnet']))).toBe('mainnet');
    expect(offeredMode(undefined, offers(['testnet']))).toBe('testnet');
    expect(offeredMode(undefined, offers(['mainnet', 'testnet']))).toBeUndefined();
    expect(offeredMode(undefined, offers([]))).toBeUndefined();
  });

  it("keeps the account's mode where no mode offers any", () => {
    expect(offeredMode('mainnet', offers([]))).toBe('mainnet');
    expect(offeredMode('testnet', offers([]))).toBe('testnet');
  });
});

describe('offersMode', () => {
  it('Mainnet offers something with a network of its choice or with the EVM address alone', () => {
    expect(offersMode('mainnet', only('Bitcoin'), 'mainnet', false)).toBe(true);
    expect(offersMode('mainnet', only(), 'mainnet', true)).toBe(true);
    expect(offersMode('mainnet', only('Waystone'), 'mainnet', false)).toBe(false);
  });

  it('Testnet offers only its own networks; the EVM address counts for Mainnet alone', () => {
    expect(offersMode('testnet', only('Waystone'), 'mainnet', false)).toBe(true);
    expect(offersMode('testnet', only('Bitcoin'), 'mainnet', true)).toBe(false);
    expect(offersMode('testnet', undefined, 'mainnet', true)).toBe(false);
  });
});

describe('sharesTestAsset', () => {
  // The test networks of wallet-api's registry today; each carries test:BTC. The function derives them from the
  // registry's network table, so this list is only what the cases below run over.
  const TEST_NETWORKS = ['BitcoinMutinynet', 'BitcoinTestnet4', 'BitcoinRegtest', 'Waystone'] as const;
  const CHAINS = { regtest: 'BitcoinRegtest', testnet4: 'BitcoinTestnet4', mutinynet: 'BitcoinMutinynet' } as const;

  it('takes the networks of the test asset from the registry table: all but those of Mainnet and the EVM networks', () => {
    expect([...testAssetNetworks()].sort()).toEqual([...TEST_NETWORKS].sort());
    const others = WALLET_NETWORK_IDS.filter((id) => !testAssetNetworks().includes(id));
    expect(others.sort()).toEqual(['Bitcoin', 'Spark', 'Lightning', ...WALLET_EVM_NETWORK_IDS].sort());
  });

  describe.each(TEST_NETWORKS)('while wallet-api offers %s', (offered) => {
    it.each(Object.entries(CHAINS))(
      'a %s session shares its test asset with it, unless it is its own chain',
      (session, own) => {
        const network = session as keyof typeof CHAINS;
        expect(sharesTestAsset(only(own, offered), network)).toBe(offered !== own);
        // The other network counts also where wallet-api does not offer the session's own chain.
        expect(sharesTestAsset(only(offered), network)).toBe(offered !== own);
      },
    );

    it('a mainnet session has its asset alone', () => {
      expect(sharesTestAsset(only('Bitcoin', offered), 'mainnet')).toBe(false);
    });
  });

  it('a test chain stands for its asset alone where wallet-api offers only networks of Mainnet and EVM beside it', () => {
    expect(sharesTestAsset(only('BitcoinRegtest'), 'regtest')).toBe(false);
    expect(
      sharesTestAsset(only('BitcoinRegtest', 'Bitcoin', 'Spark', 'Lightning', ...WALLET_EVM_NETWORK_IDS), 'regtest'),
    ).toBe(false);
    expect(sharesTestAsset(ALL, 'regtest')).toBe(true);
    expect(sharesTestAsset(ALL, 'mainnet')).toBe(false);
    expect(sharesTestAsset(undefined, 'regtest')).toBe(false);
  });
});

describe('modeSettingsOf and savedModeSettings', () => {
  it.each([
    ['an older answer without the fields', { currency: 'CHF' }, DEFAULT_MODE],
    ['no object', undefined, DEFAULT_MODE],
    ['null', null, DEFAULT_MODE],
    [
      'Expert mode off with Testnet (wallet-api forces Mainnet)',
      { expertMode: false, networkMode: 'testnet' },
      DEFAULT_MODE,
    ],
    [
      'Expert mode on, Mainnet',
      { expertMode: true, networkMode: 'mainnet' },
      { expertMode: true, networkMode: 'mainnet' },
    ],
    [
      'Expert mode on, Testnet',
      { expertMode: true, networkMode: 'testnet' },
      { expertMode: true, networkMode: 'testnet' },
    ],
    [
      'Expert mode on, an unknown mode',
      { expertMode: true, networkMode: 'regtest' },
      { expertMode: true, networkMode: 'mainnet' },
    ],
    ['Expert mode not a boolean', { expertMode: 'true', networkMode: 'testnet' }, DEFAULT_MODE],
  ])('reads %s', (_name, answer, expected) => {
    expect(modeSettingsOf(answer)).toEqual(expected);
  });

  it('counts a save as stored only when its answer names Expert mode', () => {
    expect(savedModeSettings({ currency: 'CHF' })).toBeUndefined();
    expect(savedModeSettings(undefined)).toBeUndefined();
    expect(savedModeSettings({ expertMode: true, networkMode: 'testnet' })).toEqual({
      expertMode: true,
      networkMode: 'testnet',
    });
    expect(savedModeSettings({ expertMode: false })).toEqual(DEFAULT_MODE);
  });
});

describe('expertModeOn', () => {
  afterEach(() => {
    delete window.__dfxWalletExpertModeOff;
  });

  it('follows the switch, and the runtime switch-off only in a development or test build', () => {
    expect(expertModeOn('test', 'loc')).toBe(true);
    window.__dfxWalletExpertModeOff = true;
    expect(expertModeOn('development', 'loc')).toBe(false);
    expect(expertModeOn('production', 'test')).toBe(false);
    // A production build of an environment that deploys ignores it: the override only switches off, never on.
    expect(expertModeOn('production', 'dev')).toBe(true);
    expect(shownMode(undefined, 'a')).toBe('mainnet');
    FeatureFlags.walletExpertMode = false;
    delete window.__dfxWalletExpertModeOff;
    expect(expertModeOn('development', 'loc')).toBe(false);
    // The defaults: Jest is a development run of `loc`.
    FeatureFlags.walletExpertMode = true;
    expect(expertModeOn()).toBe(true);
  });
});

describe('hostedTestChain', () => {
  it('names a test chain of a hosted build under Expert mode, never Bitcoin itself or a build that never deploys', () => {
    expect(hostedTestChain('regtest', 'dev')).toBe(true);
    expect(hostedTestChain('testnet4', 'prd')).toBe(true);
    expect(hostedTestChain('mainnet', 'dev')).toBe(false);
    expect(hostedTestChain('regtest', 'loc')).toBe(false);
    expect(hostedTestChain('regtest', 'test')).toBe(false);
    // Jest is `loc`.
    expect(hostedTestChain('regtest')).toBe(false);
    FeatureFlags.walletExpertMode = false;
    expect(hostedTestChain('regtest', 'dev')).toBe(false);
  });
});

describe('expertModeOffered', () => {
  const testnetOffered = (policy: ReturnType<typeof only> | undefined) =>
    networksOf('testnet', policy, 'mainnet').length > 0;

  it('follows the networks of Testnet wallet-api offers, for every state of the account', () => {
    modeLoading('a');
    modeLoaded('a', { expertMode: false, networkMode: 'mainnet' });
    // wallet-api offers Waystone or Mutinynet.
    expect(expertModeOffered(getModeState(), testnetOffered(only('Bitcoin', 'Waystone')))).toBe(true);
    expect(expertModeOffered(getModeState(), testnetOffered(only('Bitcoin', 'BitcoinMutinynet')))).toBe(true);
    expect(expertModeOffered(undefined, testnetOffered(only('Waystone')))).toBe(true);
    // wallet-api offers none: its switch is off, it names no networks (an older version), or no config answered yet.
    expect(expertModeOffered(getModeState(), testnetOffered(only('Bitcoin', 'Spark', 'Lightning')))).toBe(false);
    expect(expertModeOffered(getModeState(), testnetOffered(policyOf({})))).toBe(false);
    expect(expertModeOffered(getModeState(), testnetOffered(undefined))).toBe(false);
    expect(expertModeOffered(undefined, false)).toBe(false);
  });

  it('stays for an account that stored Expert mode, and never shows with the switch off', () => {
    modeLoading('a');
    expect(expertModeOffered(getModeState(), false)).toBe(false);
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    expect(expertModeOffered(getModeState(), false)).toBe(true);
    modeLoading('a');
    modeReadFailed('a', disabled());
    expect(expertModeOffered(getModeState(), false)).toBe(false);
    FeatureFlags.walletExpertMode = false;
    expect(expertModeOffered(getModeState(), true)).toBe(false);
  });
});

describe('shownMode', () => {
  it('is always Mainnet while the switch is off, without reading anything', () => {
    FeatureFlags.walletExpertMode = false;
    expect(shownMode(undefined, undefined)).toBe('mainnet');
    modeLoading('a');
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
  });

  it('is unknown while the session reads its mode and for another session than the one read', () => {
    expect(shownMode(undefined, 'a')).toBeUndefined();
    expect(shownMode(undefined, undefined)).toBeUndefined();
    modeLoading('a');
    expect(shownMode(getModeState(), 'a')).toBeUndefined();
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
    expect(shownMode(getModeState(), 'b')).toBeUndefined();
  });

  it('is Mainnet without Expert mode, where it cannot be stored and after a failed read', () => {
    modeLoading('a');
    modeLoaded('a', { expertMode: false, networkMode: 'testnet' });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
    modeLoading('a');
    modeReadFailed('a', disabled());
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
    modeLoading('a');
    modeReadFailed('a', new Error('network'));
    expect(getModeState()).toEqual({ token: 'a', status: 'failed' });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
    // An older wallet-api answers the settings without the mode (before DFXswiss/wallet-api#232): it cannot store it.
    modeLoading('a');
    modeLoaded('a', { currency: 'EUR' });
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
    // An older wallet-api without the settings route cannot store the mode either.
    modeLoading('a');
    modeReadFailed('a', { statusCode: 404, code: 'NotFound' });
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    modeLoading('a');
    modeReadFailed('a', null);
    expect(getModeState()).toEqual({ token: 'a', status: 'failed' });
  });
});

describe('a read of the mode that gets no answer', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('counts as failed after its time, so the wallet shows Mainnet, and a later answer still counts', () => {
    modeLoading('a');
    jest.advanceTimersByTime(MODE_READ_TIMEOUT_MS - 1);
    expect(shownMode(getModeState(), 'a')).toBeUndefined();
    jest.advanceTimersByTime(1);
    expect(getModeState()).toEqual({ token: 'a', status: 'failed' });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
  });

  it('gives every session its own time and leaves an answered one alone', () => {
    modeLoading('a');
    jest.advanceTimersByTime(MODE_READ_TIMEOUT_MS - 1);
    modeLoading('b');
    jest.advanceTimersByTime(1);
    expect(getModeState()).toEqual({ token: 'b', status: 'loading' });
    modeLoaded('b', { expertMode: true, networkMode: 'testnet' });
    jest.advanceTimersByTime(MODE_READ_TIMEOUT_MS);
    expect(shownMode(getModeState(), 'b')).toBe('testnet');
  });
});

describe('the mode of a session', () => {
  it('drops the answer and the failure of a session that is no longer read', () => {
    modeLoading('a');
    modeLoading('b');
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    modeReadFailed('a', new Error('late'));
    expect(getModeState()).toEqual({ token: 'b', status: 'loading' });
  });

  it('gives the state of the session asked for, nothing of another one', () => {
    expect(modeStateOf(undefined, 'a')).toBeUndefined();
    modeLoading('a');
    expect(modeStateOf(getModeState(), 'a')).toEqual({ token: 'a', status: 'loading' });
    expect(modeStateOf(getModeState(), 'b')).toBeUndefined();
  });

  it('keeps the mode of a session that reads it again, and loads for another session', () => {
    modeLoading('a');
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    const epoch = modeEpoch();
    modeReading('a');
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
    expect(modeEpoch()).toBe(epoch);
    modeReading('b');
    expect(getModeState()).toEqual({ token: 'b', status: 'loading' });
  });

  it('reads the mode for a page only where no page of the session has', async () => {
    const read = jest.fn().mockResolvedValue({ expertMode: true, networkMode: 'testnet' });
    await act(async () => ensureModeRead('a', read));
    expect(read).toHaveBeenCalledTimes(1);
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
    await act(async () => ensureModeRead('a', read));
    expect(read).toHaveBeenCalledTimes(1);
    const refused = jest.fn().mockRejectedValue(disabled());
    await act(async () => ensureModeRead('b', refused));
    expect(getModeState()).toEqual({ token: 'b', status: 'unavailable' });
  });

  it('raises the epoch with every change of the shown mode and tells its listeners', () => {
    const listener = jest.fn();
    const stop = subscribeModeState(listener);
    const start = modeEpoch();
    modeLoading('a');
    const loading = modeEpoch();
    expect(loading).toBeGreaterThan(start);
    modeLoaded('a', { currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
    // The first answer of a session changes no shown mode: a reply that started before it still counts.
    const mainnet = modeEpoch();
    expect(mainnet).toBe(loading);
    // The same mode again (Expert mode on with Mainnet shows Mainnet as before): no new epoch.
    modeLoaded('a', { expertMode: true, networkMode: 'mainnet' });
    expect(modeEpoch()).toBe(mainnet);
    modeLoaded('a', { expertMode: true, networkMode: 'testnet' });
    expect(modeEpoch()).toBeGreaterThan(mainnet);
    expect(listener).toHaveBeenCalledTimes(4);
    stop();
    modeLoading('b');
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('tells its listeners when the tests start from nothing', () => {
    const listener = jest.fn();
    const stop = subscribeModeState(listener);
    resetModeState();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getModeState()).toBeUndefined();
    stop();
  });

  it('is what useModeState gives', () => {
    const { result } = renderHook(() => useModeState());
    expect(result.current).toBeUndefined();
    act(() => modeLoading('a'));
    expect(result.current).toEqual({ token: 'a', status: 'loading' });
  });
});

describe('saveMode', () => {
  function ready(settings = { expertMode: false, networkMode: 'mainnet' }) {
    modeLoading('a');
    modeLoaded('a', settings);
  }

  it('sends only the changed field and shows the mode once wallet-api stored it', async () => {
    ready();
    const answer = deferred<unknown>();
    const save = jest.fn(() => answer.promise);
    let done: Promise<void> | undefined;
    act(() => {
      done = saveMode('a', { expertMode: true }, save);
    });
    expect(save).toHaveBeenCalledWith({ expertMode: true });
    // Until the answer the choice is not shown as made, and a second save waits.
    expect(getModeState()).toEqual({ token: 'a', status: 'ready', settings: DEFAULT_MODE, saving: 'expertMode' });
    await saveMode('a', { networkMode: 'testnet' }, save);
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer.resolve({ currency: 'EUR', expertMode: true, networkMode: 'mainnet' });
      await done;
    });
    expect(getModeState()).toEqual({
      token: 'a',
      status: 'ready',
      settings: { expertMode: true, networkMode: 'mainnet' },
    });
    await act(async () =>
      saveMode('a', { networkMode: 'testnet' }, async () => ({ expertMode: true, networkMode: 'testnet' })),
    );
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
  });

  it.each([
    [{ code: 'NetworkModeRequiresExpertMode', statusCode: 400 }, DEFAULT_MODE, MODE_OFF_ELSEWHERE],
    [
      { code: 'WalletSettingsRateLimited', statusCode: 429 },
      { expertMode: true, networkMode: 'mainnet' },
      MODE_RATE_LIMITED,
    ],
    [{ code: 'NetworkModeInvalid', statusCode: 400 }, { expertMode: true, networkMode: 'mainnet' }, MODE_SAVE_FAILED],
    [{ code: 'ExpertModeInvalid', statusCode: 400 }, { expertMode: true, networkMode: 'mainnet' }, MODE_SAVE_FAILED],
    [{ code: 'SettingsEmpty', statusCode: 400 }, { expertMode: true, networkMode: 'mainnet' }, MODE_SAVE_FAILED],
  ])('answers the refusal %j of a save with its own outcome', async (error, settings, text) => {
    modeLoading('a');
    modeLoaded('a', { expertMode: true, networkMode: 'mainnet' });
    await act(async () => saveMode('a', { networkMode: 'testnet' }, () => Promise.reject(error)));
    expect(getModeState()).toEqual({ token: 'a', status: 'ready', settings, error: text });
  });

  it('keeps the mode and says so when the save fails', async () => {
    ready({ expertMode: true, networkMode: 'testnet' });
    await act(async () => saveMode('a', { networkMode: 'mainnet' }, () => Promise.reject(new Error('down'))));
    expect(getModeState()).toEqual({
      token: 'a',
      status: 'ready',
      settings: { expertMode: true, networkMode: 'testnet' },
      error: MODE_SAVE_FAILED,
    });
  });

  it('turns Expert mode unavailable on 403 WalletFeatureDisabled, an older wallet-api and an answer without the fields', async () => {
    ready();
    await act(async () => saveMode('a', { expertMode: true }, () => Promise.reject(disabled())));
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    // A wallet-api before DFXswiss/wallet-api#232 refuses a save without a currency.
    ready();
    await act(async () =>
      saveMode('a', { expertMode: true }, () =>
        Promise.reject({ statusCode: 400, code: 'CurrencyInvalid', message: 'currency must be one of CHF, EUR, USD' }),
      ),
    );
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    ready();
    await act(async () => saveMode('a', { expertMode: true }, async () => ({ currency: 'CHF' })));
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
  });

  it('saves nothing for another session, before the read answered or while unavailable', async () => {
    const save = jest.fn(async () => ({ expertMode: true }));
    await saveMode('a', { expertMode: true }, save);
    modeLoading('a');
    await saveMode('a', { expertMode: true }, save);
    modeLoaded('a', { expertMode: false, networkMode: 'mainnet' });
    await saveMode('b', { expertMode: true }, save);
    modeReadFailed('a', new Error('x'));
    await saveMode('a', { expertMode: true }, save);
    expect(save).not.toHaveBeenCalled();
  });

  it('drops the answer and the failure of a save once another session shows', async () => {
    ready();
    const ok = deferred<unknown>();
    let done: Promise<void> | undefined;
    act(() => {
      done = saveMode('a', { expertMode: true }, () => ok.promise);
    });
    act(() => modeLoading('b'));
    await act(async () => {
      ok.resolve({ expertMode: true, networkMode: 'testnet' });
      await done;
    });
    expect(getModeState()).toEqual({ token: 'b', status: 'loading' });

    modeLoading('a');
    modeLoaded('a', { expertMode: false, networkMode: 'mainnet' });
    const failed = deferred<unknown>();
    act(() => {
      done = saveMode('a', { expertMode: true }, () => failed.promise);
    });
    act(() => modeLoading('b'));
    await act(async () => {
      failed.reject(new Error('late'));
      await done;
    });
    expect(getModeState()).toEqual({ token: 'b', status: 'loading' });
  });

  it('drops the answer of an older save after the mode was read again', async () => {
    ready();
    const first = deferred<unknown>();
    let done: Promise<void> | undefined;
    act(() => {
      done = saveMode('a', { expertMode: true }, () => first.promise);
    });
    // A new read of the same session (Try again) answers first; a second save starts and ends.
    act(() => modeLoaded('a', { expertMode: false }));
    await act(async () =>
      saveMode('a', { expertMode: true }, async () => ({ expertMode: true, networkMode: 'testnet' })),
    );
    await act(async () => {
      first.resolve({ expertMode: false });
      await done;
    });
    expect(shownMode(getModeState(), 'a')).toBe('testnet');
    const second = deferred<unknown>();
    act(() => {
      done = saveMode('a', { networkMode: 'mainnet' }, () => second.promise);
    });
    act(() => modeLoaded('a', { expertMode: true, networkMode: 'testnet' }));
    await act(async () =>
      saveMode('a', { networkMode: 'mainnet' }, async () => ({ expertMode: true, networkMode: 'mainnet' })),
    );
    await act(async () => {
      second.reject(new Error('late'));
      await done;
    });
    expect(shownMode(getModeState(), 'a')).toBe('mainnet');
  });
});
