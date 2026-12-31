import {
  AddToAccountRefused,
  accountHint,
  addToAccountRefusal,
  canAddLoginAddress,
  readAddressKnown,
  sessionAccount,
} from '../util/login-address.util';

function token(payload: unknown): string {
  return `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.x`;
}

describe('canAddLoginAddress', () => {
  it('is on only for a literal true', () => {
    expect(canAddLoginAddress({ capabilities: { canAddLoginAddress: true } })).toBe(true);
  });

  it.each([
    ['no user', undefined],
    ['an API without capabilities', {}],
    ['an API without this capability', { capabilities: { other: true } }],
    ['null capabilities', { capabilities: null }],
    ['false', { capabilities: { canAddLoginAddress: false } }],
    ['a text', { capabilities: { canAddLoginAddress: 'true' } }],
    ['a number', { capabilities: { canAddLoginAddress: 1 } }],
  ])('is off for %s', (_name, user) => {
    expect(canAddLoginAddress(user as object | undefined)).toBe(false);
  });
});

describe('readAddressKnown', () => {
  it.each([true, false])('reads the answer %s', (known) => {
    expect(readAddressKnown({ known })).toBe(known);
  });

  // An unclear answer is a failure: read as "unknown" it would offer a choice, as "known" it would hide one.
  it.each([undefined, null, {}, { known: null }, { known: 'false' }, 'known'])('fails for %p', (answer) => {
    expect(() => readAddressKnown(answer)).toThrow('did not say');
  });
});

describe('addToAccountRefusal', () => {
  it.each([
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session-changed'],
    [401, 'ACCOUNT_MERGED', 'account-merged'],
    [401, undefined, 'session-changed'],
    [403, 'ACCOUNT_CANNOT_ADD_ADDRESS', 'not-allowed'],
    [403, 'TFA_REQUIRED', 'not-allowed'],
    [403, undefined, 'not-allowed'],
    [400, 'INVALID_SIGNATURE', undefined],
    [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'address-linked'],
    [409, 'ACCOUNT_UPDATE_IN_PROGRESS', undefined],
    [409, undefined, undefined],
    [429, undefined, undefined],
    [400, undefined, undefined],
    [500, undefined, undefined],
    [0, undefined, undefined],
  ])('reads %s %s as %s', (statusCode, code, refusal) => {
    expect(addToAccountRefusal({ statusCode, code })).toBe(refusal);
  });

  it('is an error that names its reason', () => {
    const refused = new AddToAccountRefused('not-allowed', true);
    expect(refused).toMatchObject({ name: 'AddToAccountRefused', reason: 'not-allowed', byApi: true });
    expect(refused.message).toContain('not-allowed');
  });
});

describe('sessionAccount', () => {
  it('reads the account of a session', () => {
    expect(sessionAccount(token({ account: 7 }))).toBe(7);
  });

  it.each([
    ['no JWT', 'session'],
    ['no account', token({ address: 'bc1q' })],
    ['an account that is no number', token({ account: '7' })],
    ['no claims', token(null)],
  ])('reads none from a token with %s', (_name, value) => {
    expect(sessionAccount(value)).toBeUndefined();
  });
});

describe('accountHint', () => {
  const address = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
  const activeAddress = { address } as never;

  it.each([
    ['jane.doe@example.com', 'j***@example.com'],
    ['jan@example.com', 'j***@example.com'],
    // the first character would show all or half of such a name
    ['jo@example.com', '***@example.com'],
    ['j@example.com', '***@example.com'],
    ['j@x.io', '***@x.io'],
    ['"a@b"@example.com', '"***@example.com'],
    ['😀nna@example.com', '😀***@example.com'],
    ['😀a@example.com', '***@example.com'],
  ])('masks the mail %s', (mail, hint) => {
    expect(accountHint({ mail, activeAddress })).toBe(hint);
  });

  // The login address of an account without a mail, of every form and length.
  it.each([
    ['a@wos.io', '***@wos.io'],
    ['ab@wos.io', '***@wos.io'],
    ['satoshi@wos.io', 's***@wos.io'],
    ['ü', '***'],
    ['1', '***'],
    ['12', '***'],
    ['123', '***'],
    ['1234', '1...4'],
    ['@wos', '@...s'],
    ['123456789012', '123...012'],
    ['1234567890123', '123...123'],
    ['123456789012345678901234', '123456...901234'],
    ['😀bcdefg😎', '😀b...g😎'],
    ['0x0123456789abcdef0123456789abcdef01234567', '0x0123...234567'],
    [address, 'bc1qar...wf5mdq'],
  ])('masks the login address %s', (login, hint) => {
    expect(accountHint({ activeAddress: { address: login } as never })).toBe(hint);
  });

  it('shows at most half of a login address, whatever its length', () => {
    for (let length = 1; length <= 60; length++) {
      const login = Array.from({ length }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('');
      const hint = accountHint({ activeAddress: { address: login } as never }) ?? '';
      expect(Array.from(hint).filter((c) => login.includes(c)).length).toBeLessThanOrEqual(length / 2);
    }
  });

  it.each([undefined, '', 'no-mail', '@example.com'])('shortens the address without a usable mail (%p)', (mail) => {
    expect(accountHint({ mail, activeAddress })).toBe('bc1qar...wf5mdq');
  });

  it('names no account without a mail and an address', () => {
    expect(accountHint({})).toBeUndefined();
  });
});
