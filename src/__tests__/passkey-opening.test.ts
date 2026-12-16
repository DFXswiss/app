// Whether a load is the reload of the tab that held the open passkey wallet or an opening (passkey-opening.ts, switch
// walletPasskeyOnOpen): the navigation timing of the load, the mark the tab wrote at `pagehide` and whether its time
// lies inside this navigation, and whether a tab of this browser holds the wallet's Web Lock.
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

const { MARK_TOLERANCE_MS, RELOAD_TAB_MARK, WALLET_TAB_LOCK, reloadedEntryOf } = freshOpening();

const RELOAD = { type: 'reload', unloadEventEnd: 12.5 };
// The time origin of the reloaded document (the start of its navigation) on the performance timeline.
const ORIGIN = 1_800_000_000_000.25;
const END = 1_800_003_600_000;
// A mark at `offset` ms after the start of this navigation.
const markAt = (offset: number) => `${(ORIGIN + offset).toFixed(3)}:${END}`;

// The time origin and `performance.now()` of the jsdom document, as a case needs them.
function timelineIs(origin: number | undefined, now = 0): void {
  Object.defineProperty(performance, 'timeOrigin', { value: origin, configurable: true });
  jest.spyOn(performance, 'now').mockReturnValue(now);
}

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
    delete (performance as unknown as { timeOrigin?: number }).timeOrigin;
  });

  describe('reloadedEntryOf', () => {
    it('is the end of the entry the tab held when its mark lies inside this navigation', () => {
      // After the start of the navigation and no later than the end of the unload of the document it replaced.
      expect(reloadedEntryOf(RELOAD, markAt(3), ORIGIN)).toBe(END);
      expect(reloadedEntryOf(RELOAD, markAt(12.5), ORIGIN)).toBe(END);
      // Within the stated tolerance on both sides.
      expect(reloadedEntryOf(RELOAD, markAt(-MARK_TOLERANCE_MS), ORIGIN)).toBe(END);
      expect(reloadedEntryOf(RELOAD, markAt(12.5 + MARK_TOLERANCE_MS), ORIGIN)).toBe(END);
      // A mark of whole milliseconds (an earlier build) inside the navigation.
      expect(reloadedEntryOf(RELOAD, `${Math.ceil(ORIGIN)}:${END}`, ORIGIN)).toBe(END);
    });

    it.each([
      ['a new navigation (new tab, link, installed app)', { type: 'navigate', unloadEventEnd: 12.5 }],
      ['a back or forward navigation', { type: 'back_forward', unloadEventEnd: 12.5 }],
      ['a prerender', { type: 'prerender', unloadEventEnd: 12.5 }],
      ['a reload without a previous document (restored or duplicated tab)', { type: 'reload', unloadEventEnd: 0 }],
      ['a reload without unload timing', { type: 'reload' }],
      ['no navigation timing', undefined],
    ])('is an opening for %s', (_name, navigation) => {
      // A mark 1 ms after the start of the navigation lies inside the tolerance even of a navigation without unload
      // timing, so only the type and `unloadEventEnd > 0` decide here.
      expect(reloadedEntryOf(navigation, markAt(1), ORIGIN)).toBeUndefined();
    });

    // Review 2 on 3a631c3b, defect 2: the tab left to another site, came back with Back (an opening whose script did
    // not run and so did not take the mark) and was reloaded at once; the mark is the one of the first pagehide, written
    // before this navigation started (measured: 20 ms and more before it).
    it.each([
      ['written before this navigation started (leave, Back, reload)', markAt(-MARK_TOLERANCE_MS - 0.001)],
      ['written 20 ms before this navigation', markAt(-20)],
      ['written seconds before', markAt(-10_000)],
      ['written after the unload of the replaced document ended', markAt(12.5 + MARK_TOLERANCE_MS + 0.001)],
      ['no mark', null],
      ['a mark without the end of the entry', `${ORIGIN + 3}`],
      ['a mark of another form', `${markAt(3)}:x`],
      ['a mark with more than three decimals', `${ORIGIN + 3}000:${END}`],
      ['a mark that is no number', 'reload'],
    ])('is an opening with a mark %s', (_name, mark) => {
      expect(reloadedEntryOf(RELOAD, mark, ORIGIN)).toBeUndefined();
    });

    it('is an opening without a time origin of this document', () => {
      expect(reloadedEntryOf(RELOAD, markAt(3), undefined)).toBeUndefined();
    });
  });

  describe('reloadedEntry', () => {
    // The app starts 800 ms after the start of the navigation: the decision compares the mark with the start of the
    // navigation (`timeline(0)`), not with the time the app's script runs.
    beforeEach(() => timelineIs(ORIGIN, 800));

    it('takes the mark of this tab once, at the first call, and keeps its answer for the document', () => {
      const opening = freshOpening();
      navigationIs(RELOAD);
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(3));

      expect(opening.reloadedEntry()).toBe(END);
      // The mark is gone: a tab duplicated or restored later finds none.
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
      // A mark written later (the next pagehide) does not change the answer of this document.
      window.sessionStorage.setItem(RELOAD_TAB_MARK, `${(ORIGIN + 4).toFixed(3)}:${END + 1}`);
      expect(opening.reloadedEntry()).toBe(END);
    });

    it('is an opening for a new tab, also when its sessionStorage carries a mark (a duplicated tab)', () => {
      const opening = freshOpening();
      navigationIs({ type: 'navigate', unloadEventEnd: 0 });
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(3));
      expect(opening.reloadedEntry()).toBeUndefined();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });

    it('is an opening where the browser has no navigation timing or it throws', () => {
      const none = freshOpening();
      navigationIs(undefined);
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(3));
      expect(none.reloadedEntry()).toBeUndefined();

      const throwing = freshOpening();
      setEntriesByType(() => {
        throw new Error('no timing');
      });
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(3));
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
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(3));
      expect(opening.reloadedEntry()).toBe(END);
      opening.forgetReloadedEntry();
      expect(opening.reloadedEntry()).toBeUndefined();
      // A mark written afterwards does not turn this document into a reload again.
      window.sessionStorage.setItem(RELOAD_TAB_MARK, markAt(4));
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
      const mark = markAt(4);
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
      markOpenTab(END, ORIGIN + 3);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBe(markAt(3));
      expect(Object.keys(window.sessionStorage)).toEqual([RELOAD_TAB_MARK]);
      clearOpenTabMark();
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });

    it('takes the time of now on the performance timeline by default', () => {
      const { markOpenTab } = freshOpening();
      timelineIs(ORIGIN, 3);
      markOpenTab(END);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBe(markAt(3));
    });

    it.each([
      ['no time origin', () => timelineIs(undefined, 3)],
      ['a time origin of 0', () => timelineIs(0, 0)],
      [
        'a timeline that throws',
        () =>
          jest.spyOn(performance, 'now').mockImplementation(() => {
            throw new Error('no timeline');
          }),
      ],
    ])('writes no mark with %s, so the next load is an opening', (_name, given) => {
      const { markOpenTab } = freshOpening();
      given();
      markOpenTab(END);
      expect(window.sessionStorage.getItem(RELOAD_TAB_MARK)).toBeNull();
    });

    it('a mark it writes is a reload for the next document only when that navigation started before it', () => {
      const { markOpenTab } = freshOpening();
      timelineIs(ORIGIN, 3);
      markOpenTab(END);
      const mark = window.sessionStorage.getItem(RELOAD_TAB_MARK);
      expect(reloadedEntryOf(RELOAD, mark, ORIGIN)).toBe(END);
      expect(reloadedEntryOf(RELOAD, mark, ORIGIN + 3 + MARK_TOLERANCE_MS + 1)).toBeUndefined();
    });

    it('writes and removes nothing when sessionStorage fails, without throwing', () => {
      const { markOpenTab, clearOpenTabMark } = freshOpening();
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied');
      });
      jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('denied');
      });
      expect(() => markOpenTab(END, ORIGIN)).not.toThrow();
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
