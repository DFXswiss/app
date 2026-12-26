jest.mock('@dfx.swiss/react', () => ({
  CustodyAccessLevel: { READ: 'Read', WRITE: 'Write' },
}));

import { CustodyAccessLevel, CustodyAccount } from '@dfx.swiss/react';
import { canActOn, isOwnAccount } from '../safe-account';

function account(overrides: Partial<CustodyAccount>): CustodyAccount {
  return {
    id: 1,
    title: 'Safe',
    isLegacy: false,
    accessLevel: CustodyAccessLevel.WRITE,
    isOwner: true,
    ...overrides,
  };
}

/**
 * Whether a Safe may be acted on decides whether the screen offers deposits, withdrawals and
 * swaps at all. It went wrong twice during review, and until now only a Playwright run covered
 * it — and that is explicitly not a CI gate. This is.
 */
describe('canActOn', () => {
  it('allows acting on an own account with write access', () => {
    expect(canActOn(account({ accessLevel: CustodyAccessLevel.WRITE }))).toBe(true);
  });

  it('refuses acting on an own account the owner narrowed to read', () => {
    expect(canActOn(account({ accessLevel: CustodyAccessLevel.READ }))).toBe(false);
  });

  it('refuses acting on a foreign account held by inspection only', () => {
    expect(canActOn(account({ accessLevel: CustodyAccessLevel.READ, owner: { id: 42 } }))).toBe(false);
  });

  it('allows acting on a foreign account held under a write mandate', () => {
    // The case this predicate exists for. Orders now go through the account resource, so a
    // write mandate books against the selected Safe rather than the caller.
    expect(canActOn(account({ accessLevel: CustodyAccessLevel.WRITE, owner: { id: 42 } }))).toBe(true);
  });

  it("allows acting on the legacy Safe, which is the caller's own by definition", () => {
    expect(
      canActOn(account({ id: null, isLegacy: true, accessLevel: CustodyAccessLevel.WRITE, owner: { id: 7 } })),
    ).toBe(true);
  });
});

describe('isOwnAccount', () => {
  it('follows isOwner true of the API', () => {
    expect(isOwnAccount(account({ isOwner: true }))).toBe(true);
  });

  it('follows isOwner false of the API', () => {
    expect(isOwnAccount(account({ isOwner: false, owner: { id: 42 } }))).toBe(false);
  });

  it('counts an own account the API sends with its owner set (the API sends the owner on own accounts too)', () => {
    expect(isOwnAccount(account({ isOwner: true, owner: { id: 100 } }))).toBe(true);
  });

  it('counts a foreign account the API sends without an owner as foreign', () => {
    expect(isOwnAccount(account({ isOwner: false, owner: undefined }))).toBe(false);
  });

  it('counts the legacy Safe as own when the API says so', () => {
    expect(isOwnAccount(account({ id: null, isLegacy: true, isOwner: true, owner: { id: 7 } }))).toBe(true);
  });

  it('decides nothing from isLegacy alone', () => {
    expect(isOwnAccount(account({ id: null, isLegacy: true, isOwner: false }))).toBe(false);
  });

  it('counts an answer without isOwner as not own (fail closed)', () => {
    const { isOwner: _omitted, ...withoutField } = account({});
    expect(isOwnAccount(withoutField as CustodyAccount)).toBe(false);
  });
});
