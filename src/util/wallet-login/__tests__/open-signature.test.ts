// The notes of signature requests still open in a wallet (#2225, test 6B): what a note holds, which wallet it belongs
// to, also when a reload finds the same wallet another way, whether it comes from an earlier page load or this one, and
// when it goes.
jest.mock('../../client-error', () => ({ reportClientError: jest.fn() }));

import { WalletFamily } from '../injected-wallets';
import { OPEN_SIGNATURE_MAX_AGE, forgetOpenSignature, noteOpenSignature, openSignatureOf } from '../open-signature';

const KEY = 'dfx.walletLogin.openSignatures';
const RABBY = { rdns: 'io.rabby', family: WalletFamily.RABBY };
const LEGACY_RABBY = { rdns: undefined, family: WalletFamily.RABBY };
const METAMASK = { rdns: 'io.metamask', family: WalletFamily.METAMASK };
const LEGACY_METAMASK = { rdns: undefined, family: WalletFamily.METAMASK };
const FLASK = { rdns: 'io.metamask.flask', family: WalletFamily.METAMASK };
const LEGACY_TRUST = { rdns: undefined, family: WalletFamily.TRUST };
const UNKNOWN_A = { rdns: 'com.example.a', family: WalletFamily.OTHER };
const UNKNOWN_B = { rdns: 'com.example.b', family: WalletFamily.OTHER };
const LEGACY_UNKNOWN = { rdns: undefined, family: WalletFamily.OTHER };
let NOW: number;
let run = 0;

function stored(): unknown {
  return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
}

beforeEach(() => {
  sessionStorage.clear();
  // a time of its own per test: a note decided on in one test is never the same note as one of another test
  NOW = Date.now() + ++run * 1_000;
});

describe('open signature notes', () => {
  it('hold only the page load, the time and the family, per wallet, in sessionStorage', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(METAMASK, NOW + 1, 'load-1');

    expect(stored()).toEqual({
      'io.rabby': { load: 'load-1', at: NOW, family: 'rabby' },
      'io.metamask': { load: 'load-1', at: NOW + 1, family: 'metamask' },
    });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('name a wallet without rdns by its family', () => {
    noteOpenSignature(LEGACY_TRUST, NOW, 'load-1');

    expect(stored()).toEqual({ trust: { load: 'load-1', at: NOW, family: 'trust' } });
    expect(openSignatureOf(LEGACY_TRUST, NOW + 1, 'load-2')).toBe('reload');
  });

  it('tell a request of an earlier page load from one of this load, and never count another wallet', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');

    expect(openSignatureOf(RABBY, NOW + 1_000, 'load-2')).toBe('reload');
    expect(openSignatureOf(RABBY, NOW + 1_000, 'load-1')).toBe('this-load');
    expect(openSignatureOf(METAMASK, NOW + 1_000, 'load-2')).toBeUndefined();
  });

  it('name an earlier page load when a wallet holds requests of both', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(LEGACY_RABBY, NOW, 'load-2');

    expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBe('reload');
    expect(openSignatureOf(LEGACY_RABBY, NOW + 1, 'load-2')).toBe('reload');
  });

  it('find the same wallet whether a reload found it by its announcement or the legacy way', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    expect(openSignatureOf(LEGACY_RABBY, NOW + 1, 'load-2')).toBe('reload');

    sessionStorage.clear();
    noteOpenSignature(LEGACY_RABBY, NOW, 'load-1');
    expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBe('reload');

    sessionStorage.clear();
    noteOpenSignature(METAMASK, NOW, 'load-1');
    expect(openSignatureOf(LEGACY_METAMASK, NOW + 1, 'load-2')).toBe('reload');
  });

  it('keep distinct wallets apart: two rdns of one family, another family, and wallets of no known family', () => {
    noteOpenSignature(METAMASK, NOW, 'load-1');
    expect(openSignatureOf(FLASK, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(LEGACY_RABBY, NOW + 1, 'load-2')).toBeUndefined();

    sessionStorage.clear();
    noteOpenSignature(UNKNOWN_A, NOW, 'load-1');
    expect(openSignatureOf(UNKNOWN_B, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(LEGACY_UNKNOWN, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(UNKNOWN_A, NOW + 1, 'load-2')).toBe('reload');

    sessionStorage.clear();
    noteOpenSignature(LEGACY_UNKNOWN, NOW, 'load-1');
    expect(openSignatureOf(UNKNOWN_A, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(LEGACY_UNKNOWN, NOW + 1, 'load-2')).toBe('reload');
  });

  it('stop counting a request after the maximum age, and one from the future, and drop the old ones', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');

    expect(openSignatureOf(RABBY, NOW + OPEN_SIGNATURE_MAX_AGE - 1, 'load-2')).toBe('reload');
    expect(openSignatureOf(RABBY, NOW + OPEN_SIGNATURE_MAX_AGE, 'load-2')).toBeUndefined();
    expect(openSignatureOf(RABBY, NOW - 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(RABBY, NOW - 1, 'load-1')).toBeUndefined();

    noteOpenSignature(METAMASK, NOW + OPEN_SIGNATURE_MAX_AGE, 'load-2');
    expect(stored()).toEqual({
      'io.metamask': { load: 'load-2', at: NOW + OPEN_SIGNATURE_MAX_AGE, family: 'metamask' },
    });
  });

  it('go with the answer of their own request, never a newer note by an older answer, and keep the other wallets', () => {
    noteOpenSignature(METAMASK, NOW, 'load-0');
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    answered();
    expect(stored()).toEqual({ 'io.metamask': { load: 'load-0', at: NOW, family: 'metamask' } });

    const olderAnswered = noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(RABBY, NOW + 5, 'load-1');
    olderAnswered();
    expect(openSignatureOf(RABBY, NOW + 10, 'load-2')).toBe('reload');

    const otherLoad = noteOpenSignature(RABBY, NOW + 5, 'load-1');
    noteOpenSignature(RABBY, NOW + 5, 'load-3');
    otherLoad();
    expect(openSignatureOf(RABBY, NOW + 10, 'load-2')).toBe('reload');
  });

  it('remove the store with the last note', () => {
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    answered();

    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('are forgotten per wallet once the visitor chose to go on, never those of another wallet', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(METAMASK, NOW, 'load-1');
    noteOpenSignature(FLASK, NOW, 'load-1');
    forgetOpenSignature(RABBY, NOW + 1);

    expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(METAMASK, NOW + 1, 'load-2')).toBe('reload');
    forgetOpenSignature(METAMASK);
    expect(openSignatureOf(FLASK, NOW + 1, 'load-2')).toBe('reload');
    forgetOpenSignature(FLASK);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('are forgotten for the same wallet under both of its names', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(LEGACY_RABBY, NOW, 'load-2');
    noteOpenSignature(LEGACY_TRUST, NOW, 'load-1');
    forgetOpenSignature(LEGACY_RABBY, NOW + 1);

    expect(openSignatureOf(RABBY, NOW + 1, 'load-3')).toBeUndefined();
    expect(Object.keys(stored() as object)).toEqual(['trust']);
  });

  it('never remove the note of a legacy isMetaMask wallet by a decision for the announced MetaMask, or the reverse', () => {
    noteOpenSignature(METAMASK, NOW, 'load-1');
    noteOpenSignature(LEGACY_METAMASK, NOW, 'load-1');

    forgetOpenSignature(METAMASK, NOW + 1);
    // the announced MetaMask goes on; the legacy wallet, which may be another one, still holds its request
    expect(openSignatureOf(METAMASK, NOW + 1, 'load-2')).toBeUndefined();
    expect(openSignatureOf(LEGACY_METAMASK, NOW + 1, 'load-2')).toBe('reload');
    expect(Object.keys(stored() as object)).toEqual(['metamask']);

    forgetOpenSignature(LEGACY_METAMASK, NOW + 2);
    expect(openSignatureOf(LEGACY_METAMASK, NOW + 2, 'load-2')).toBeUndefined();
    expect(sessionStorage.getItem(KEY)).toBeNull();

    // the reverse: a decision for the legacy wallet keeps the announced MetaMask's note
    noteOpenSignature(METAMASK, NOW + 3, 'load-1');
    noteOpenSignature(LEGACY_METAMASK, NOW + 3, 'load-1');
    forgetOpenSignature(LEGACY_METAMASK, NOW + 4);
    expect(openSignatureOf(LEGACY_METAMASK, NOW + 4, 'load-2')).toBeUndefined();
    expect(openSignatureOf(METAMASK, NOW + 4, 'load-2')).toBe('reload');
    expect(Object.keys(stored() as object)).toEqual(['io.metamask']);
  });

  it('stay forgotten in this page load when the store refuses to remove them, and count a newer request again', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(METAMASK, NOW, 'load-1');
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const removeItem = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => undefined);
    try {
      forgetOpenSignature(RABBY, NOW + 1);
      expect(stored()).toHaveProperty(['io.rabby']);
      expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBeUndefined();
      expect(openSignatureOf(METAMASK, NOW + 1, 'load-2')).toBe('reload');
    } finally {
      setItem.mockRestore();
      removeItem.mockRestore();
    }

    noteOpenSignature(RABBY, NOW + 2, 'load-2');
    expect(openSignatureOf(RABBY, NOW + 3, 'load-2')).toBe('this-load');
  });

  it('ignore notes of another shape and an answer after its note was forgotten', () => {
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    forgetOpenSignature(RABBY, NOW);
    answered();
    expect(sessionStorage.getItem(KEY)).toBeNull();

    for (const value of [
      { 'io.rabby': { load: 1, at: NOW, family: 'rabby' } },
      { 'io.rabby': { load: 'load-1', at: 'now', family: 'rabby' } },
      { 'io.rabby': { load: 'load-1', family: 'rabby' } },
      { 'io.rabby': { load: 'load-1', at: NOW } },
      { 'io.rabby': { load: 'load-1', at: NOW, family: 7 } },
      { 'io.rabby': null },
      [{ load: 'load-1', at: NOW, family: 'rabby' }],
      'io.rabby',
      null,
    ]) {
      sessionStorage.setItem(KEY, JSON.stringify(value));
      expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBeUndefined();
    }
    sessionStorage.setItem(KEY, '{"io.rabby":{"load":"load-1","at":1e999,"family":"rabby"}}');
    expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBeUndefined();
    sessionStorage.setItem(KEY, 'not json');
    expect(openSignatureOf(RABBY, NOW + 1, 'load-2')).toBeUndefined();
  });

  it('use the id of this page load and the clock by default', () => {
    noteOpenSignature(RABBY);

    expect(openSignatureOf(RABBY)).toBe('this-load');
    expect(openSignatureOf(RABBY, Date.now(), 'another-load')).toBe('reload');
  });
});
