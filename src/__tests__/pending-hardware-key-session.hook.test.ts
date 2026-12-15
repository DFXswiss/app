// usePendingHardwareKeySession: the session token is the pending account token of a staff account.

let mockToken: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ getAuthToken: () => mockToken }),
}));

import { renderHook } from '@testing-library/react';
import { usePendingHardwareKeySession } from 'src/hooks/pending-hardware-key-session.hook';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

describe('usePendingHardwareKeySession', () => {
  it('is true for the pending account token of a staff account', () => {
    mockToken = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });
    expect(renderHook(() => usePendingHardwareKeySession()).result.current).toBe(true);
  });

  it.each([
    ['no token', undefined],
    ['a token it cannot read', 'not-a-token'],
    ['a customer account token', jwt({ role: 'Account', account: 7 })],
    ['a customer user token', jwt({ role: 'User', address: '0xA' })],
    ['a proven staff token', jwt({ role: 'Admin', address: '0xA', hardwareKey: 3 })],
  ])('is false for %s', (_name, token) => {
    mockToken = token;
    expect(renderHook(() => usePendingHardwareKeySession()).result.current).toBe(false);
  });

  it('follows a new token of the session', () => {
    mockToken = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });
    const { result, rerender } = renderHook(() => usePendingHardwareKeySession());
    expect(result.current).toBe(true);

    mockToken = jwt({ role: 'Admin', address: '0xA', hardwareKey: 3 });
    rerender();
    expect(result.current).toBe(false);
  });
});
