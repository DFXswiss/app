import { act, renderHook } from '@testing-library/react';
import {
  DEFAULT_MODE,
  getModeState,
  MODE_NETWORKS,
  MODE_SAVE_FAILED,
  modeEnded,
  modeEpoch,
  modeLoaded,
  modeLoading,
  modeReadFailed,
  modeSettingsOf,
  networkInMode,
  networksOf,
  resetModeState,
  saveMode,
  savedModeSettings,
  shownMode,
  subscribeModeState,
  useModeState,
} from '../components/home/wallet/passkey-network-mode';
import { FeatureFlags } from '../config/feature-flags';

// The account's Expert mode and network mode (switch walletExpertMode): what each settings answer means, which mode the
// wallet shows per session, and how a save shows only what wallet-api stored. The cases set the switch themselves.
const configuredFlags = { ...FeatureFlags };
beforeEach(() => {
  FeatureFlags.walletExpertMode = true;
  resetModeState();
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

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
  it('offers exactly Bitcoin Onchain, Spark and Lightning on Mainnet and Mutinynet and Waystone on Testnet, in order', () => {
    expect(networksOf('mainnet')).toEqual(['bitcoin', 'spark', 'lightning']);
    expect(networksOf('testnet')).toEqual(['mutinynet', 'waystone']);
    // No Regtest choice in either mode.
    expect(Object.values(MODE_NETWORKS).flat().join(' ')).not.toMatch(/regtest/i);
  });

  it('takes a network named by a link only when it belongs to the mode', () => {
    expect(networkInMode('waystone', 'testnet')).toBe('waystone');
    expect(networkInMode('waystone', 'mainnet')).toBeUndefined();
    expect(networkInMode('bitcoin', 'testnet')).toBeUndefined();
    expect(networkInMode('lightning', 'mainnet')).toBe('lightning');
    expect(networkInMode(null, 'mainnet')).toBeUndefined();
    expect(networkInMode('regtest', 'mainnet')).toBeUndefined();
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
    // An older wallet-api without the settings route cannot store the mode either.
    modeLoading('a');
    modeReadFailed('a', { statusCode: 404, code: 'NotFound' });
    expect(getModeState()).toEqual({ token: 'a', status: 'unavailable' });
    modeLoading('a');
    modeReadFailed('a', null);
    expect(getModeState()).toEqual({ token: 'a', status: 'failed' });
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

  it('ends only the session it names, or any without a name', () => {
    modeLoading('a');
    modeEnded('b');
    expect(getModeState()?.token).toBe('a');
    modeEnded('a');
    expect(getModeState()).toBeUndefined();
    modeEnded(undefined);
    expect(getModeState()).toBeUndefined();
    modeLoading('c');
    modeEnded(undefined);
    expect(getModeState()).toBeUndefined();
  });

  it('raises the epoch with every change of the shown mode and tells its listeners', () => {
    const listener = jest.fn();
    const stop = subscribeModeState(listener);
    const start = modeEpoch();
    modeLoading('a');
    const loading = modeEpoch();
    expect(loading).toBeGreaterThan(start);
    modeLoaded('a', { currency: 'CHF' });
    const mainnet = modeEpoch();
    expect(mainnet).toBeGreaterThan(loading);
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

  it('turns Expert mode unavailable on 403 WalletFeatureDisabled and on an answer without the fields', async () => {
    ready();
    await act(async () => saveMode('a', { expertMode: true }, () => Promise.reject(disabled())));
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
    modeLoaded('a', {});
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
    modeLoaded('a', {});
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
