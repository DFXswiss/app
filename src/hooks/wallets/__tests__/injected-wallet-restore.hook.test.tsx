// The wallet of a browser wallet session after a reload (switch walletLoginResilience): exactly one installed wallet
// that already shares the session's address is chosen again; when several wallets share it (one seed in two
// extensions), or several are installed and none shares it, no wallet is taken by the order of the announcements or
// by window.ethereum, and every request is refused until the user chooses on the login screen.

// the DFX session the SDK keeps: an access token with the address claim (no signature check on the device)
function storeSession(address: string | undefined): void {
  if (!address) return localStorage.removeItem('dfx.authenticationToken');
  const payload = btoa(JSON.stringify({ address, account: 1 }))
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  localStorage.setItem('dfx.authenticationToken', `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`);
}

import { act, renderHook, waitFor } from '@testing-library/react';
import { FeatureFlags } from '../../../config/feature-flags';
import { TranslatedError } from '../../../util/translated-error';
import { InjectedWallet, WalletFamily, WalletSource } from '../../../util/wallet-login/injected-wallets';
import {
  WALLET_CHOICE_REQUIRED,
  WalletChoiceRequiredError,
  beginInjectedWalletRestore,
  injectedProvider,
  isWalletChoiceRequired,
  isWalletChoiceRequiredError,
  pinInjectedWallet,
  pinnedInjectedWallet,
  resetInjectedWallet,
  unpinInjectedWallet,
} from '../injected-provider';
import {
  RESTORE_READ_MS,
  restoreInjectedWallet,
  sessionAddress,
  useInjectedWalletRestore,
} from '../injected-wallet-restore.hook';

const ADDRESS = '0x1234567890AbcdEF1234567890aBcdef12345678';
const OTHER = '0x9999999999999999999999999999999999999999';

type Handler = (method: string) => unknown;

interface Fake {
  request: jest.Mock;
  on: jest.Mock;
  removeListener: jest.Mock;
  [flag: string]: unknown;
}

function fake(handler: Handler, flags: Record<string, unknown> = {}): Fake {
  return {
    ...flags,
    request: jest.fn(({ method }: { method: string }) => {
      try {
        return Promise.resolve(handler(method));
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    on: jest.fn(),
    removeListener: jest.fn(),
  };
}

// a wallet that shares `accounts` with this page and is on Ethereum
function sharing(...accounts: string[]): Fake {
  return fake((method) => {
    if (method === 'eth_accounts') return accounts;
    if (method === 'eth_chainId') return '0x1';
    if (method === 'eth_getBalance') return '0x0';
    throw new Error(`unexpected ${method}`);
  });
}

interface Announced {
  uuid: string;
  name: string;
  rdns: string;
  provider: Fake;
}

let undoAnnounce: (() => void) | undefined;

function announce(...wallets: Announced[]): void {
  const onRequest = () => {
    for (const { uuid, name, rdns, provider } of wallets) {
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: { info: { uuid, name, rdns, icon: 'data:image/svg+xml;base64,PHN2Zy8+' }, provider },
        }),
      );
    }
  };
  window.addEventListener('eip6963:requestProvider', onRequest);
  undoAnnounce = () => window.removeEventListener('eip6963:requestProvider', onRequest);
}

function wallet(provider: Fake, key = 'k'): InjectedWallet {
  return { key, name: 'MetaMask', family: WalletFamily.METAMASK, source: WalletSource.EIP6963, provider };
}

const win = window as unknown as { ethereum?: unknown };
const resilience = FeatureFlags.walletLoginResilience;

beforeEach(() => {
  FeatureFlags.walletLoginResilience = true;
  resetInjectedWallet();
  storeSession(ADDRESS);
  delete win.ethereum;
});

afterEach(() => {
  undoAnnounce?.();
  undoAnnounce = undefined;
  jest.useRealTimers();
  delete win.ethereum;
});

afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});

describe('the provider of every request (injectedProvider)', () => {
  it('is window.ethereum with the switch off, also with a chosen wallet', () => {
    FeatureFlags.walletLoginResilience = false;
    const legacy = sharing();
    win.ethereum = legacy;
    pinInjectedWallet(wallet(sharing()));

    expect(injectedProvider()).toBe(legacy);
    expect(pinnedInjectedWallet()).toBeUndefined();
    expect(isWalletChoiceRequired()).toBe(false);
  });

  it('is the chosen wallet, not window.ethereum, and window.ethereum again once the choice is dropped', () => {
    const legacy = sharing();
    const chosen = sharing();
    win.ethereum = legacy;

    pinInjectedWallet(wallet(chosen));
    expect(injectedProvider()).toBe(chosen);

    unpinInjectedWallet();
    expect(injectedProvider()).toBe(legacy);
  });

  it('is undefined without any wallet', () => {
    expect(injectedProvider()).toBeUndefined();
  });

  it('holds a request asked during a restore until the restore chose its wallet', async () => {
    const legacy = sharing(OTHER);
    const restored = sharing(ADDRESS);
    win.ethereum = legacy;
    let finish!: (w: InjectedWallet) => void;
    beginInjectedWalletRestore(new Promise((resolve) => (finish = resolve)));

    const provider = injectedProvider();
    provider?.on?.('accountsChanged', () => undefined);
    provider?.removeListener?.('accountsChanged', () => undefined);
    const answer = provider?.request({ method: 'eth_accounts', params: [] });
    expect(legacy.request).not.toHaveBeenCalled();

    finish(wallet(restored));
    await expect(answer).resolves.toEqual([ADDRESS]);
    expect(legacy.request).not.toHaveBeenCalled();
    expect(injectedProvider()).toBe(restored);
  });

  it('sends a request of a held provider kept past the end of the restore to the wallet the restore chose', async () => {
    const restored = sharing(ADDRESS);
    let finish!: (w: InjectedWallet) => void;
    const restore = new Promise<InjectedWallet>((resolve) => (finish = resolve));
    beginInjectedWalletRestore(restore);
    const held = injectedProvider();

    finish(wallet(restored));
    await restore;

    await expect(held?.request({ method: 'eth_accounts', params: [] })).resolves.toEqual([ADDRESS]);
  });

  it('sends a held request to window.ethereum when the restore found nothing ambiguous and no wallet', async () => {
    const legacy = sharing(OTHER);
    win.ethereum = legacy;
    let finish!: (w: undefined) => void;
    beginInjectedWalletRestore(new Promise((resolve) => (finish = resolve)));

    const answer = injectedProvider()?.request({ method: 'eth_accounts', params: [] });
    finish(undefined);

    await expect(answer).resolves.toEqual([OTHER]);
  });

  it('refuses a held request without any wallet when the restore found none', async () => {
    let finish!: (w: undefined) => void;
    beginInjectedWalletRestore(new Promise((resolve) => (finish = resolve)));

    const answer = injectedProvider()?.request({ method: 'eth_accounts', params: [] });
    finish(undefined);

    await expect(answer).rejects.toThrow('Provider not set or invalid');
  });

  it('refuses a held request when the restore itself failed and no wallet exists', async () => {
    let fail!: (e: Error) => void;
    beginInjectedWalletRestore(new Promise((_, reject) => (fail = reject)));

    const answer = injectedProvider()?.request({ method: 'eth_accounts', params: [] });
    fail(new Error('broken'));

    await expect(answer).rejects.toThrow('Provider not set or invalid');
    expect(injectedProvider()).toBeUndefined();
  });

  it('sends a held request to window.ethereum when the restore itself failed', async () => {
    const legacy = sharing(OTHER);
    win.ethereum = legacy;
    let fail!: (e: Error) => void;
    beginInjectedWalletRestore(new Promise((_, reject) => (fail = reject)));

    const answer = injectedProvider()?.request({ method: 'eth_accounts', params: [] });
    fail(new Error('broken'));

    await expect(answer).resolves.toEqual([OTHER]);
  });

  it('sends a held request to the wallet the user chose while the restore still ran', async () => {
    const chosen = sharing(ADDRESS);
    let finish!: (w: InjectedWallet) => void;
    const restore = new Promise<InjectedWallet>((resolve) => (finish = resolve));
    beginInjectedWalletRestore(restore);
    const answer = injectedProvider()?.request({ method: 'eth_accounts', params: [] });

    pinInjectedWallet(wallet(chosen));
    finish(wallet(sharing(OTHER), 'restored'));

    await expect(answer).resolves.toEqual([ADDRESS]);
    // the user's choice stays, the late restore changes nothing
    await act(() => restore.then(() => undefined));
    expect(pinnedInjectedWallet()?.provider).toBe(chosen);
  });

  it('ignores the result of a restore that a newer one replaced, also its failure', async () => {
    let finishOld!: (w: InjectedWallet) => void;
    let failOlder!: (e: Error) => void;
    const older = new Promise<InjectedWallet>((_, reject) => (failOlder = reject));
    const old = new Promise<InjectedWallet>((resolve) => (finishOld = resolve));
    beginInjectedWalletRestore(older);
    beginInjectedWalletRestore(old);
    const latest = new Promise<'ambiguous'>(() => undefined);
    beginInjectedWalletRestore(latest);

    finishOld(wallet(sharing(ADDRESS)));
    failOlder(new Error('late'));
    await old;
    await older.catch(() => undefined);

    expect(pinnedInjectedWallet()).toBeUndefined();
    expect(isWalletChoiceRequired()).toBe(false);
  });
});

describe('the stand-in provider while the restore runs or a choice is required', () => {
  const pending = () => new Promise<never>(() => undefined);

  it('shows the wallet flags of window.ethereum and nothing else, and none without window.ethereum', () => {
    beginInjectedWalletRestore(pending());
    expect(injectedProvider()?.isMetaMask).toBeUndefined();

    win.ethereum = fake(() => undefined, { isMetaMask: true, isRabby: false, chainId: '0x1' });
    const provider = injectedProvider();
    expect(provider?.isMetaMask).toBe(true);
    expect(provider?.isRabby).toBe(false);
    expect(provider?.chainId).toBeUndefined();
    expect(provider?.[Symbol.iterator as unknown as string]).toBeUndefined();
  });

  it('passes events of window.ethereum during the restore and of the restored wallet after it', async () => {
    const legacy = sharing();
    const restored = sharing(ADDRESS);
    win.ethereum = legacy;
    let finish!: (w: InjectedWallet) => void;
    const restore = new Promise<InjectedWallet>((resolve) => (finish = resolve));
    beginInjectedWalletRestore(restore);
    const provider = injectedProvider();
    const first = jest.fn();
    const second = jest.fn();

    provider?.on?.('chainChanged', first);
    provider?.on?.('accountsChanged', second);
    expect(legacy.on).toHaveBeenCalledWith('chainChanged', first);
    expect(legacy.on).toHaveBeenCalledWith('accountsChanged', second);

    finish(wallet(restored));
    await restore;
    expect(legacy.removeListener).toHaveBeenCalledWith('chainChanged', first);
    expect(legacy.removeListener).toHaveBeenCalledWith('accountsChanged', second);
    expect(restored.on).toHaveBeenCalledWith('chainChanged', first);
    expect(restored.on).toHaveBeenCalledWith('accountsChanged', second);

    // a listener that was never added changes nothing; the last one removed leaves no wallet listened to
    provider?.removeListener?.('chainChanged', jest.fn());
    provider?.removeListener?.('chainChanged', first);
    provider?.removeListener?.('accountsChanged', second);
    expect(restored.removeListener).toHaveBeenCalledTimes(2);
    provider?.on?.('chainChanged', first);
    expect(restored.on).toHaveBeenCalledTimes(3);
  });

  it('passes no event while only the user can choose, then those of the chosen wallet, and drops them on reset', async () => {
    const legacy = sharing();
    const chosen = sharing(ADDRESS);
    win.ethereum = legacy;
    const restore = Promise.resolve<'ambiguous'>('ambiguous');
    beginInjectedWalletRestore(restore);
    await restore;
    expect(isWalletChoiceRequired()).toBe(true);
    const listener = jest.fn();

    injectedProvider()?.on?.('chainChanged', listener);
    expect(legacy.on).not.toHaveBeenCalled();

    pinInjectedWallet(wallet(chosen));
    expect(chosen.on).toHaveBeenCalledWith('chainChanged', listener);

    // without a choice again, the stand-in's listener hears window.ethereum
    unpinInjectedWallet();
    expect(chosen.removeListener).toHaveBeenCalledWith('chainChanged', listener);
    expect(legacy.on).toHaveBeenCalledWith('chainChanged', listener);

    resetInjectedWallet();
    expect(legacy.removeListener).toHaveBeenCalledWith('chainChanged', listener);
  });

  it('works with a window.ethereum that has no events', async () => {
    win.ethereum = { request: jest.fn() };
    const chosen = { request: jest.fn() };
    beginInjectedWalletRestore(pending());
    const listener = jest.fn();

    injectedProvider()?.on?.('chainChanged', listener);
    pinInjectedWallet(wallet(chosen as unknown as Fake));
    injectedProvider();
    unpinInjectedWallet();
    resetInjectedWallet();

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('restoreInjectedWallet', () => {
  const abort = () => new AbortController().signal;

  it('chooses the one wallet that shares the session address, case-insensitively, whatever window.ethereum is', async () => {
    const metaMask = sharing(OTHER);
    const rabby = sharing(ADDRESS.toLowerCase());
    win.ethereum = metaMask;
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider: rabby },
    );

    const restored = await restoreInjectedWallet(ADDRESS, abort());

    expect(restored !== 'ambiguous' && restored?.provider).toBe(rabby);
  });

  it('chooses nothing and leaves window.ethereum with only one wallet installed that does not share the address', async () => {
    announce({ uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: sharing() });

    await expect(restoreInjectedWallet(ADDRESS, abort())).resolves.toBeUndefined();
  });

  it('chooses nothing without any wallet', async () => {
    jest.useFakeTimers();
    const restored = restoreInjectedWallet(ADDRESS, abort());
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });

    await expect(restored).resolves.toBeUndefined();
  });

  it('is ambiguous when several wallets are installed and none shares the address', async () => {
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: sharing() },
      { uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider: sharing(OTHER) },
    );

    await expect(restoreInjectedWallet(ADDRESS, abort())).resolves.toBe('ambiguous');
  });

  it('counts a wallet that fails, answers no list or does not answer in time as sharing nothing', async () => {
    jest.useFakeTimers();
    const failing = fake(() => {
      throw new Error('locked');
    });
    const odd = fake(() => null);
    const silent = { request: jest.fn(() => new Promise(() => undefined)), on: jest.fn(), removeListener: jest.fn() };
    const sharingOne = sharing(ADDRESS);
    announce(
      { uuid: 'a', name: 'A', rdns: 'com.a', provider: failing },
      { uuid: 'b', name: 'B', rdns: 'com.b', provider: odd as Fake },
      { uuid: 'c', name: 'C', rdns: 'com.c', provider: silent as unknown as Fake },
      { uuid: 'd', name: 'D', rdns: 'com.d', provider: sharingOne },
    );

    const restored = restoreInjectedWallet(ADDRESS, abort());
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {
      jest.advanceTimersByTime(RESTORE_READ_MS);
    });

    const result = await restored;
    expect(result !== 'ambiguous' && result?.provider).toBe(sharingOne);
  });

  it('chooses nothing when aborted', async () => {
    announce({ uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider: sharing(ADDRESS) });
    const controller = new AbortController();
    const restored = restoreInjectedWallet(ADDRESS, controller.signal);
    controller.abort();

    await expect(restored).resolves.toBeUndefined();
  });

  // Regression: two extensions with the same seed share the session's address. Neither the order in which they
  // announce themselves nor which one holds window.ethereum may decide; only the user's choice does.
  describe.each([
    ['MetaMask first', ['mm', 'rb']],
    ['Rabby first', ['rb', 'mm']],
  ])('several wallets share the session address (%s)', (_order, keys) => {
    const providers: Record<string, Fake> = {};
    const all = (): Announced[] => {
      providers.mm = sharing(ADDRESS);
      providers.rb = sharing(ADDRESS.toLowerCase());
      const byKey: Record<string, Announced> = {
        mm: { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: providers.mm },
        rb: { uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider: providers.rb },
      };
      return keys.map((key) => byKey[key]);
    };

    it('is ambiguous', async () => {
      announce(...all());
      win.ethereum = providers.mm;

      await expect(restoreInjectedWallet(ADDRESS, abort())).resolves.toBe('ambiguous');
    });

    it('takes no wallet after the reload and refuses every request until the user chooses one', async () => {
      announce(...all());
      win.ethereum = providers[keys[0]];

      const { unmount } = renderHook(() => useInjectedWalletRestore(true));
      await waitFor(() => expect(isWalletChoiceRequired()).toBe(true));

      expect(pinnedInjectedWallet()).toBeUndefined();
      const provider = injectedProvider();
      expect(provider).not.toBe(providers.mm);
      expect(provider).not.toBe(providers.rb);
      const refusal = provider?.request({ method: 'eth_getBalance', params: [ADDRESS, 'latest'] });
      await expect(refusal).rejects.toBeInstanceOf(WalletChoiceRequiredError);
      await expect(refusal).rejects.toBeInstanceOf(TranslatedError);
      await expect(refusal).rejects.toHaveProperty('message', WALLET_CHOICE_REQUIRED);
      await expect(refusal?.catch(isWalletChoiceRequiredError)).resolves.toBe(true);
      // neither wallet was asked anything beyond the silent read of its shared accounts
      for (const p of [providers.mm, providers.rb]) {
        expect(p.request.mock.calls.map(([args]) => args.method)).toEqual(['eth_accounts']);
      }

      // the explicit choice on the login screen settles it
      pinInjectedWallet(wallet(providers.rb, 'rb'));
      expect(isWalletChoiceRequired()).toBe(false);
      expect(injectedProvider()).toBe(providers.rb);
      unmount();
    });
  });
});

describe('sessionAddress', () => {
  it('reads the address claim of the stored session, and nothing from a broken token or one without it', () => {
    expect(sessionAddress()).toBe(ADDRESS);

    localStorage.setItem('dfx.authenticationToken', 'not a token');
    expect(sessionAddress()).toBeUndefined();

    localStorage.setItem('dfx.authenticationToken', `eyJhbGciOiJIUzI1NiJ9.${btoa('{"account":1}')}.s`);
    expect(sessionAddress()).toBeUndefined();

    storeSession(undefined);
    expect(sessionAddress()).toBeUndefined();
  });
});

describe('useInjectedWalletRestore', () => {
  it('restores nothing with the switch off, while inactive, without a session address or with a chosen wallet', async () => {
    const provider = sharing(ADDRESS);
    announce({ uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider });

    FeatureFlags.walletLoginResilience = false;
    renderHook(() => useInjectedWalletRestore(true)).unmount();
    FeatureFlags.walletLoginResilience = true;

    renderHook(() => useInjectedWalletRestore(false)).unmount();

    storeSession(undefined);
    renderHook(() => useInjectedWalletRestore(true)).unmount();
    storeSession(ADDRESS);

    const chosen = sharing(OTHER);
    pinInjectedWallet(wallet(chosen));
    renderHook(() => useInjectedWalletRestore(true)).unmount();

    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(provider.request).not.toHaveBeenCalled();
    expect(injectedProvider()).toBe(chosen);
  });

  it('chooses the wallet that shares the session address again', async () => {
    const provider = sharing(ADDRESS);
    announce({ uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider });

    renderHook(() => useInjectedWalletRestore(true));

    await waitFor(() => expect(pinnedInjectedWallet()?.provider).toBe(provider));
  });

  it('drops a restore whose screen went away before it ended', async () => {
    const provider = sharing(ADDRESS);
    announce({ uuid: 'rb', name: 'Rabby', rdns: 'io.rabby', provider });

    renderHook(() => useInjectedWalletRestore(true)).unmount();

    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(pinnedInjectedWallet()).toBeUndefined();
  });
});
