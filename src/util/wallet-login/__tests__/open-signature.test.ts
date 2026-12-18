// The notes of signature requests still open in a wallet across a reload of the page (#2225, test 6B): what a note
// holds, when it counts as an earlier page load's request, and when it goes.
jest.mock('../../client-error', () => ({ reportClientError: jest.fn() }));

import { WalletFamily } from '../injected-wallets';
import { OPEN_SIGNATURE_MAX_AGE, forgetOpenSignature, hasStaleSignature, noteOpenSignature } from '../open-signature';

const KEY = 'dfx.walletLogin.openSignatures';
const RABBY = { rdns: 'io.rabby', family: WalletFamily.RABBY };
const METAMASK = { rdns: 'io.metamask', family: WalletFamily.METAMASK };
const LEGACY_TRUST = { rdns: undefined, family: WalletFamily.TRUST };
let NOW: number;

function stored(): unknown {
  return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
}

beforeEach(() => {
  sessionStorage.clear();
  NOW = Date.now();
});

describe('open signature notes', () => {
  it('hold only the page load and the time, per wallet, in sessionStorage', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(METAMASK, NOW + 1, 'load-1');

    expect(stored()).toEqual({
      'io.rabby': { load: 'load-1', at: NOW },
      'io.metamask': { load: 'load-1', at: NOW + 1 },
    });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('name a wallet without rdns by its family', () => {
    noteOpenSignature(LEGACY_TRUST, NOW, 'load-1');

    expect(stored()).toEqual({ trust: { load: 'load-1', at: NOW } });
    expect(hasStaleSignature(LEGACY_TRUST, NOW + 1, 'load-2')).toBe(true);
  });

  it('count a request of an earlier page load to the same wallet, never one of this load or another wallet', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');

    expect(hasStaleSignature(RABBY, NOW + 1_000, 'load-2')).toBe(true);
    expect(hasStaleSignature(RABBY, NOW + 1_000, 'load-1')).toBe(false);
    expect(hasStaleSignature(METAMASK, NOW + 1_000, 'load-2')).toBe(false);
  });

  it('stop counting a request after the maximum age, and one from the future, and drop the old ones', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');

    expect(hasStaleSignature(RABBY, NOW + OPEN_SIGNATURE_MAX_AGE - 1, 'load-2')).toBe(true);
    expect(hasStaleSignature(RABBY, NOW + OPEN_SIGNATURE_MAX_AGE, 'load-2')).toBe(false);
    expect(hasStaleSignature(RABBY, NOW - 1, 'load-2')).toBe(false);

    noteOpenSignature(METAMASK, NOW + OPEN_SIGNATURE_MAX_AGE, 'load-2');
    expect(stored()).toEqual({ 'io.metamask': { load: 'load-2', at: NOW + OPEN_SIGNATURE_MAX_AGE } });
  });

  it('go with the answer of their own request, never a newer note by an older answer, and keep the other wallets', () => {
    noteOpenSignature(METAMASK, NOW, 'load-0');
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    answered();
    expect(stored()).toEqual({ 'io.metamask': { load: 'load-0', at: NOW } });

    const olderAnswered = noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(RABBY, NOW + 5, 'load-1');
    olderAnswered();
    expect(hasStaleSignature(RABBY, NOW + 10, 'load-2')).toBe(true);

    const otherLoad = noteOpenSignature(RABBY, NOW + 5, 'load-1');
    noteOpenSignature(RABBY, NOW + 5, 'load-3');
    otherLoad();
    expect(hasStaleSignature(RABBY, NOW + 10, 'load-2')).toBe(true);
  });

  it('remove the store with the last note', () => {
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    answered();

    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('are forgotten per wallet once the visitor chose to go on', () => {
    noteOpenSignature(RABBY, NOW, 'load-1');
    noteOpenSignature(METAMASK, NOW, 'load-1');
    forgetOpenSignature(RABBY, NOW + 1);

    expect(hasStaleSignature(RABBY, NOW + 1, 'load-2')).toBe(false);
    expect(hasStaleSignature(METAMASK, NOW + 1, 'load-2')).toBe(true);
    forgetOpenSignature(METAMASK);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('ignore notes of another shape and an answer after its note was forgotten', () => {
    const answered = noteOpenSignature(RABBY, NOW, 'load-1');
    forgetOpenSignature(RABBY, NOW);
    answered();
    expect(sessionStorage.getItem(KEY)).toBeNull();

    for (const value of [
      { 'io.rabby': { load: 1, at: NOW } },
      { 'io.rabby': { load: 'load-1', at: 'now' } },
      { 'io.rabby': { load: 'load-1' } },
      { 'io.rabby': null },
      [{ load: 'load-1', at: NOW }],
      'io.rabby',
      null,
    ]) {
      sessionStorage.setItem(KEY, JSON.stringify(value));
      expect(hasStaleSignature(RABBY, NOW + 1, 'load-2')).toBe(false);
    }
    sessionStorage.setItem(KEY, '{"io.rabby":{"load":"load-1","at":1e999}}');
    expect(hasStaleSignature(RABBY, NOW + 1, 'load-2')).toBe(false);
    sessionStorage.setItem(KEY, 'not json');
    expect(hasStaleSignature(RABBY, NOW + 1, 'load-2')).toBe(false);
  });

  it('use the id of this page load and the clock by default', () => {
    noteOpenSignature(RABBY);

    // the request of this very page load is the screen's own, never a stale one
    expect(hasStaleSignature(RABBY)).toBe(false);
    expect(hasStaleSignature(RABBY, Date.now(), 'another-load')).toBe(true);
  });
});
