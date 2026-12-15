// Whether a load is the reload of the tab that held the open passkey wallet or an opening (passkey-opening.ts, switch
// walletPasskeyOnOpen): the navigation timing of the load, the mark the tab wrote at `pagehide`, its time window, and
// whether a tab of this browser holds the wallet's Web Lock.
import { FeatureFlags } from '../config/feature-flags';
import { passkeyOnOpen } from '../components/home/wallet/passkey-opening';

type Opening = typeof import('../components/home/wallet/passkey-opening');

// A fresh module for each case: the answer for a document is decided once, at the first call.
function freshOpening(): Opening {
  let loaded: Opening | undefined;
  jest.isolateModules(() => {
    loaded = jest.requireActual<Opening>('../components/home/wallet/passkey-opening');
  });
  return loaded as Opening;
}

const { RELOAD_TAB_MARK, RELOAD_WINDOW_MS, WALLET_TAB_LOCK, reloadedEntryOf } = freshOpening();

const RELOAD = { type: 'reload', unloadEventEnd: 12.5 };
const NOW = 1_800_000_000_000;
const END = NOW + 3_600_000;

// jsdom has no navigation timing: each case gives the page the one it needs.
function setEntriesByType(implementation: ((type: string) => unknown[]) | undefined): void {
  Object.defineProperty(performance, 'getEntriesByType', { value: implementation, configurable: true, writable: true });
}

function navigationIs(entry: unknown): void {
  setEntriesByType((type) => (type === 'navigation' && entry ? [entry] : []));
}

function setLocks(locks: unknown): void {
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
}

describe('passkey-opening', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    setLocks(undefined);
    setEntriesByType(undefined);
  });

  describe('reloadedEntryOf', () => {
    it('is the end of the entry the tab held for a reload with a previous document and a fresh mark', () => {
      expect(reloadedEntryOf(RELOAD, `${NOW - 1000}:${END}`, NOW)).toBe(END);
      expect(reloadedEntryOf(RELOAD, `${NOW}:${END}`, NOW)).toBe(END);
      expect(reloadedEntryOf(RELOAD, `${NOW - RELOAD_WINDOW_MS}:${END}`, NOW)).toBe(END);
    });

    it.each([
      ['a new navigation (new tab, link, installed app)', { type: 'navigate', unloadEventEnd: 12.5 }],
      ['a back or forward navigation', { type: 'back_forward', unloadEventEnd: 12.5 }],
      ['a prerender', { type: 'prerender', unloadEventEnd: 12.5 }],
      ['a reload without a previous document (restored or duplicated tab)', { type: 'reload', unloadEventEnd: 0 }],
      ['a reload without unload timing', { type: 'reload' }],
      ['no navigation timing', undefined],
    ])('is an opening for %s', (_name, navigation) => {
      expect(reloadedEntryOf(navigation, `${NOW - 1000}:${END}`, NOW)).toBeUndefined();
    });

    it.each([
      ['no mark', null],
      ['a mark older than the window', `${NOW - RELOAD_WINDOW_MS - 1}:${END}`],
      ['a mark from the future (a clock set back)', `${NOW + 1}:${END}`],
      ['a mark without the end of the entry', `${NOW - 1000}`],
      ['a mark of another form', `${NOW - 1000}:${END}:x`],
      ['a mark that is no number', 'reload'],
    ])('is an opening with %s', (_name, mark) => {
      expect(reloadedEntryOf(RELOAD, mark, NOW)).toBeUndefined();
    });
  });

  describe('reloadedEntry', () => {
    it('takes the mark of this tab once, at the first call, and keeps its answer for the document', () => {
      const opening = freshOpening();
      navigationIs(RELOAD);
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now() - 100}:${END}`);

      expect(opening.reloadedEntry()).toBe(END);
      // The mark is gone: a tab duplicated or restored later finds none.
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
      // A mark written later (the next pagehide) does not change the answer of this document.
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now()}:${END + 1}`);
      expect(opening.reloadedEntry()).toBe(END);
    });

    it('is an opening for a new tab, also when its sessionStorage carries a mark (a duplicated tab)', () => {
      const opening = freshOpening();
      navigationIs({ type: 'navigate', unloadEventEnd: 0 });
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now() - 100}:${END}`);
      expect(opening.reloadedEntry()).toBeUndefined();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });

    it('is an opening where the browser has no navigation timing or it throws', () => {
      const none = freshOpening();
      navigationIs(undefined);
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now() - 100}:${END}`);
      expect(none.reloadedEntry()).toBeUndefined();

      const throwing = freshOpening();
      setEntriesByType(() => {
        throw new Error('no timing');
      });
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now() - 100}:${END}`);
      expect(throwing.reloadedEntry()).toBeUndefined();
    });

    it('is an opening when sessionStorage cannot be read', () => {
      const opening = freshOpening();
      navigationIs(RELOAD);
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied');
      });
      expect(opening.reloadedEntry()).toBeUndefined();
    });

    it('counts as an opening once the page went into the back/forward cache', () => {
      const opening = freshOpening();
      navigationIs(RELOAD);
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now() - 100}:${END}`);
      expect(opening.reloadedEntry()).toBe(END);
      opening.forgetReloadedEntry();
      expect(opening.reloadedEntry()).toBeUndefined();
      // A mark written afterwards does not turn this document into a reload again.
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${Date.now()}:${END}`);
      expect(opening.reloadedEntry()).toBeUndefined();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).not.toBeNull();
    });

    it('decides an opening once: a mark written after the first call never makes a later call a reload', () => {
      const opening = freshOpening();
      const entries = jest.fn((type: string) => (type === 'navigation' ? [RELOAD] : []));
      setEntriesByType(entries);

      expect(opening.reloadedEntry()).toBeUndefined();
      expect(entries).toHaveBeenCalledTimes(1);
      // The next pagehide of this tab writes its mark; this document stays an opening and leaves the mark alone.
      const mark = `${Date.now()}:${END}`;
      window.sessionStorage.setItem(RELOAD_TAB_MARK, mark);
      expect(opening.reloadedEntry()).toBeUndefined();
      expect(opening.reloadedEntry()).toBeUndefined();
      expect(entries).toHaveBeenCalledTimes(1);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBe(mark);
    });
  });

  describe('the mark of the tab', () => {
    it('holds the time of the pagehide and the end of the entry, nothing else, and goes again', () => {
      const { markOpenTab, clearOpenTabMark } = freshOpening();
      markOpenTab(END, NOW);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBe(`${NOW}:${END}`);
      expect(Object.keys(window.sessionStorage)).toEqual([RELOAD_TAB_MARK]);
      clearOpenTabMark();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });

    it('takes the time of now by default', () => {
      const { markOpenTab } = freshOpening();
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
      markOpenTab(END);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBe(`${NOW}:${END}`);
    });

    it('writes and removes nothing when sessionStorage fails, without throwing', () => {
      const { markOpenTab, clearOpenTabMark } = freshOpening();
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied');
      });
      jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('denied');
      });
      expect(() => markOpenTab(END, NOW)).not.toThrow();
      expect(() => clearOpenTabMark()).not.toThrow();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });
  });

  describe('passkeyOnOpen', () => {
    const configured = FeatureFlags.walletPasskeyOnOpen;
    afterEach(() => {
      FeatureFlags.walletPasskeyOnOpen = configured;
      delete window.__dfxWalletPasskeyOnOpenOff;
    });

    it('follows the switch', () => {
      FeatureFlags.walletPasskeyOnOpen = true;
      expect(passkeyOnOpen()).toBe(true);
      FeatureFlags.walletPasskeyOnOpen = false;
      expect(passkeyOnOpen()).toBe(false);
    });

    it('reads the runtime switch-off only in a development build or a build of the test switch set', () => {
      FeatureFlags.walletPasskeyOnOpen = true;
      window.__dfxWalletPasskeyOnOpenOff = true;
      expect(passkeyOnOpen('development', 'loc')).toBe(false);
      expect(passkeyOnOpen('test', 'loc')).toBe(false);
      expect(passkeyOnOpen('production', 'test')).toBe(false);
      // A production build of a shipping environment ignores it.
      expect(passkeyOnOpen('production', 'prd')).toBe(true);
      expect(passkeyOnOpen('production', 'dev')).toBe(true);
    });

    it('takes only true as the switch-off, and never switches the feature on', () => {
      FeatureFlags.walletPasskeyOnOpen = true;
      (window as unknown as { __dfxWalletPasskeyOnOpenOff: unknown }).__dfxWalletPasskeyOnOpenOff = 'true';
      expect(passkeyOnOpen('development', 'loc')).toBe(true);
      FeatureFlags.walletPasskeyOnOpen = false;
      window.__dfxWalletPasskeyOnOpenOff = false;
      expect(passkeyOnOpen('development', 'test')).toBe(false);
    });
  });

  describe('walletHeldByATab', () => {
    it('names the default lock of the TabLock of @dfx.swiss/wallet', () => {
      expect(WALLET_TAB_LOCK).toBe('dfx-wallet');
    });

    it('is true while the Web Lock of the wallet is held', async () => {
      const { walletHeldByATab } = freshOpening();
      const calledOn: unknown[] = [];
      const locks = {
        async query(this: unknown) {
          calledOn.push(this);
          return { held: [{ name: 'other' }, { name: WALLET_TAB_LOCK }] };
        },
      };
      setLocks(locks);
      expect(await walletHeldByATab()).toBe(true);
      // Called on the lock manager itself, as the browser requires.
      expect(calledOn).toEqual([locks]);
    });

    it.each([
      ['another lock is held', { query: async () => ({ held: [{ name: 'other' }] }) }],
      ['no lock is held', { query: async () => ({ held: [] }) }],
      ['the answer has no list of held locks', { query: async () => ({}) }],
      ['the browser refuses the query', { query: async () => Promise.reject(new Error('denied')) }],
      ['the lock manager has no query', {}],
      ['the browser has no Web Locks', undefined],
    ])('is false when %s', async (_name, locks) => {
      const { walletHeldByATab } = freshOpening();
      setLocks(locks);
      expect(await walletHeldByATab()).toBe(false);
    });
  });
});
