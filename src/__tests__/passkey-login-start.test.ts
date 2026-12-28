import {
  asksPasskeyLogin,
  loginStartEnd,
  PASSKEY_LOGIN_START,
  passkeyTilePromptOn,
  quietLoginStarts,
  rememberLoginStart,
} from '../components/home/wallet/passkey-login-start';
import { FeatureFlags } from '../config/feature-flags';

// The switch walletPasskeyTilePrompt and its runtime override, which only switches off; every case sets both itself.
describe('passkeyTilePromptOn', () => {
  const configured = FeatureFlags.walletPasskeyTilePrompt;

  afterEach(() => {
    FeatureFlags.walletPasskeyTilePrompt = configured;
    delete window.__dfxWalletPasskeyTilePromptOff;
  });

  it('is off while the switch is off, also without the override', () => {
    FeatureFlags.walletPasskeyTilePrompt = false;
    expect(passkeyTilePromptOn('production', 'prd')).toBe(false);
    expect(passkeyTilePromptOn('development', 'loc')).toBe(false);
    expect(passkeyTilePromptOn()).toBe(false);
  });

  it('is on while the switch is on and no override is set', () => {
    FeatureFlags.walletPasskeyTilePrompt = true;
    expect(passkeyTilePromptOn('production', 'prd')).toBe(true);
    expect(passkeyTilePromptOn('production', 'test')).toBe(true);
    expect(passkeyTilePromptOn('development', 'loc')).toBe(true);
    expect(passkeyTilePromptOn()).toBe(true);
  });

  it('reads the override only in a development build or a build of the test switch set', () => {
    FeatureFlags.walletPasskeyTilePrompt = true;
    window.__dfxWalletPasskeyTilePromptOff = true;
    expect(passkeyTilePromptOn('development', 'loc')).toBe(false);
    expect(passkeyTilePromptOn('test', 'loc')).toBe(false);
    expect(passkeyTilePromptOn('production', 'test')).toBe(false);
    expect(passkeyTilePromptOn()).toBe(false);
    expect(passkeyTilePromptOn('production', 'prd')).toBe(true);
    expect(passkeyTilePromptOn('production', 'stg')).toBe(true);
    expect(passkeyTilePromptOn('production', 'dev')).toBe(true);
  });

  it('takes only true as the override', () => {
    FeatureFlags.walletPasskeyTilePrompt = true;
    (window as unknown as { __dfxWalletPasskeyTilePromptOff: unknown }).__dfxWalletPasskeyTilePromptOff = 'true';
    expect(passkeyTilePromptOn('development', 'loc')).toBe(true);
  });

  it('never switches it on: the override cannot turn a switch that is off on', () => {
    FeatureFlags.walletPasskeyTilePrompt = false;
    window.__dfxWalletPasskeyTilePromptOff = false;
    expect(passkeyTilePromptOn('development', 'test')).toBe(false);
  });
});

describe('the end of the automatic start per opening of /wallet', () => {
  it('keeps the end of each history entry, and none without an entry', () => {
    rememberLoginStart(undefined, 'prompted');
    expect(loginStartEnd(undefined)).toBeUndefined();
    expect(loginStartEnd('entry-a')).toBeUndefined();
    rememberLoginStart('entry-a', 'prompted');
    rememberLoginStart('entry-b', 'quiet');
    expect(loginStartEnd('entry-a')).toBe('prompted');
    expect(loginStartEnd('entry-b')).toBe('quiet');
  });

  it('forgets once a wallet opened that an entry rests on the choice, not that its start is over', () => {
    rememberLoginStart('entry-c', 'prompted');
    quietLoginStarts();
    expect(loginStartEnd('entry-c')).toBe('quiet');
  });
});

describe('passkey-login-start', () => {
  it('is a history state with exactly the flag', () => {
    expect(PASSKEY_LOGIN_START).toEqual({ passkeyLogin: true });
    expect(asksPasskeyLogin(PASSKEY_LOGIN_START)).toBe(true);
    expect(asksPasskeyLogin({ passkeyLogin: true, other: 1 })).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'passkeyLogin'],
    ['true itself', true],
    ['an empty state', {}],
    ['the payment hand-off', { payment: true }],
    ['the flag as text', { passkeyLogin: 'true' }],
    ['the flag as a number', { passkeyLogin: 1 }],
    ['the flag false', { passkeyLogin: false }],
  ])('refuses %s', (_name, state) => {
    expect(asksPasskeyLogin(state)).toBe(false);
  });
});
