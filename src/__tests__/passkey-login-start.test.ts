import { asksPasskeyLogin, PASSKEY_LOGIN_START } from '../components/home/wallet/passkey-login-start';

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
