import {
  keepsStoredSession,
  StoredSessionChanged,
  storedSessionReplacedBy,
  storedSessionToken,
} from '../util/stored-session';

const SESSION_KEY = 'dfx.authenticationToken';
const ACTIVE_WALLET_KEY = 'dfx.srv.activeWallet';
const LOGIN_ADDRESS = 'bcrt1qlogin0-0';

// An unsigned JWT with the given claims: jwt-decode reads it, the signature is not checked.
function jwt(claims: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.x`;
}

const IN_AN_HOUR = Math.floor(Date.now() / 1000) + 3600;

describe('storedSessionToken', () => {
  it('reads the session stored now, none without one', () => {
    localStorage.clear();
    expect(storedSessionToken()).toBeUndefined();
    localStorage.setItem(SESSION_KEY, 'session');
    expect(storedSessionToken()).toBe('session');
  });
});

describe('keepsStoredSession', () => {
  const OTHER = jwt({ account: 7, exp: IN_AN_HOUR });
  const OWN = jwt({ address: LOGIN_ADDRESS, exp: IN_AN_HOUR });
  const check = (started?: string) => () => keepsStoredSession(started, 'Passkey', LOGIN_ADDRESS);

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(ACTIVE_WALLET_KEY, 'Passkey');
  });

  it("refuses once another account's session is stored since the sign-in started", () => {
    localStorage.setItem(SESSION_KEY, OTHER);
    expect(check()).toThrow(StoredSessionChanged);
    expect(check(OWN)).toThrow(StoredSessionChanged);
    expect(check(jwt({ account: 8, exp: IN_AN_HOUR }))).toThrow(StoredSessionChanged);
  });

  it("passes with the session it started with, without one, and with the wallet's own", () => {
    expect(check()).not.toThrow();
    expect(check(OTHER)).not.toThrow();
    localStorage.setItem(SESSION_KEY, OTHER);
    expect(check(OTHER)).not.toThrow();
    localStorage.setItem(SESSION_KEY, OWN);
    expect(check()).not.toThrow();
    expect(check(OTHER)).not.toThrow();
  });
});

describe('storedSessionReplacedBy', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('replaces nothing while no session is stored', () => {
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(false);
  });

  it('replaces the stored session of a mail sign-in (an account claim, no address), read at the call', () => {
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(false);
    // another tab signs in by mail
    localStorage.setItem(SESSION_KEY, jwt({ account: 7, exp: IN_AN_HOUR }));
    localStorage.setItem(ACTIVE_WALLET_KEY, 'Mail');
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(true);
  });

  it('replaces the session of another address, also of another passkey wallet', () => {
    localStorage.setItem(SESSION_KEY, jwt({ address: 'bcrt1qother', exp: IN_AN_HOUR }));
    localStorage.setItem(ACTIVE_WALLET_KEY, 'Passkey');
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(true);
  });

  it('replaces the session of the same address signed in by another wallet', () => {
    localStorage.setItem(SESSION_KEY, jwt({ address: LOGIN_ADDRESS, exp: IN_AN_HOUR }));
    localStorage.setItem(ACTIVE_WALLET_KEY, 'CliBtc');
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(true);
  });

  it("does not replace the wallet's own stored session, also without an expiry", () => {
    localStorage.setItem(ACTIVE_WALLET_KEY, 'Passkey');
    localStorage.setItem(SESSION_KEY, jwt({ address: LOGIN_ADDRESS, exp: IN_AN_HOUR }));
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(false);
    localStorage.setItem(SESSION_KEY, jwt({ address: LOGIN_ADDRESS }));
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(false);
  });

  it('replaces nothing over an expired session', () => {
    localStorage.setItem(SESSION_KEY, jwt({ account: 7, exp: Math.floor(Date.now() / 1000) - 1 }));
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(false);
  });

  it('counts a stored token it cannot read as a session (the caller asks)', () => {
    localStorage.setItem(SESSION_KEY, 'not-a-jwt');
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(true);
  });

  // A JWT whose payload is valid JSON but no object of claims: read as a session, never a TypeError.
  it.each([
    ['null', null],
    ['a number', 42],
    ['a string', 'claims'],
    ['an array', [LOGIN_ADDRESS]],
  ])('counts a token whose payload is %s as a session', (_name, payload) => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    localStorage.setItem(ACTIVE_WALLET_KEY, 'Passkey');
    localStorage.setItem(SESSION_KEY, `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.x`);
    expect(storedSessionReplacedBy('Passkey', LOGIN_ADDRESS)).toBe(true);
  });
});
