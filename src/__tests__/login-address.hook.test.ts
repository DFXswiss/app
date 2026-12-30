const mockCall = jest.fn();
let mockToken: string | undefined;
let mockUser: Record<string, unknown> | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useAuthContext: () => ({ getAuthToken: () => mockToken }),
  useUserContext: () => ({ user: mockUser }),
}));

import { renderHook } from '@testing-library/react';
import { useLoginAddress } from '../hooks/login-address.hook';

const SESSION_KEY = 'dfx.authenticationToken';
const session = (account: number, mark = 'x') =>
  `x.${Buffer.from(JSON.stringify({ account })).toString('base64url')}.${mark}`;
const SESSION = session(7);

function signedIn(token = SESSION): void {
  mockToken = token;
  localStorage.setItem(SESSION_KEY, token);
}

function hook() {
  return renderHook(() => useLoginAddress()).result.current;
}

describe('useLoginAddress', () => {
  beforeEach(() => {
    localStorage.clear();
    mockCall.mockReset();
    signedIn();
    mockUser = { accountId: 7, mail: 'jane@example.com', capabilities: { canAddLoginAddress: true } };
  });

  describe('openAccount', () => {
    it('names the open account with its session and asks the API for nothing', () => {
      const account = hook().openAccount();
      expect(account).toMatchObject({ accountId: 7, token: SESSION, hint: 'j***@example.com' });
      expect(account?.isCurrent()).toBe(true);
      expect(mockCall).not.toHaveBeenCalled();
    });

    it.each<[string, () => void]>([
      ['no session is open', () => (mockToken = undefined)],
      ['another tab stored another session', () => localStorage.setItem(SESSION_KEY, session(8))],
      ['another tab signed out', () => localStorage.removeItem(SESSION_KEY)],
      ['the account is not loaded', () => (mockUser = undefined)],
      ['the loaded account is the one of the session before', () => (mockUser = { ...mockUser, accountId: 8 })],
      ['the session names no account', () => signedIn('session')],
      ['the API says nothing about it', () => (mockUser = { ...mockUser, capabilities: undefined })],
      ['the API does not allow it', () => (mockUser = { ...mockUser, capabilities: { canAddLoginAddress: false } })],
      ['the answer of the API is malformed', () => (mockUser = { ...mockUser, capabilities: { canAddLoginAddress: 'yes' } })],
      ['nothing names the account to its owner', () => (mockUser = { ...mockUser, mail: undefined })],
    ])('offers no account when %s', (_name, change) => {
      change();
      expect(hook().openAccount()).toBeUndefined();
    });

    it('sees a later change of the session in this tab and in another one', () => {
      const account = hook().openAccount();
      localStorage.setItem(SESSION_KEY, session(8));
      expect(account?.isCurrent()).toBe(false);
      localStorage.setItem(SESSION_KEY, SESSION);
      expect(account?.isCurrent()).toBe(true);
      mockToken = undefined;
      expect(account?.isCurrent()).toBe(false);
    });

    it('does not offer a session the API refused again, but a new one of the same account', () => {
      const { result, rerender } = renderHook(() => useLoginAddress());
      const account = result.current.openAccount();
      if (!account) throw new Error('no account offered');
      result.current.refuse(account);
      rerender();
      expect(result.current.openAccount()).toBeUndefined();

      signedIn(session(7, 'new'));
      expect(result.current.openAccount()).toMatchObject({ accountId: 7 });
    });
  });

  describe('isAddressKnown', () => {
    const sign = jest.fn();
    const without = { token: false, skipAuthHandling: true };

    beforeEach(() => sign.mockReset().mockResolvedValue('signature'));

    it.each([true, false])('signs the login message of the address and answers %s, without the session', async (known) => {
      mockCall.mockResolvedValueOnce({ message: 'login text' }).mockResolvedValueOnce({ known });

      await expect(hook().isAddressKnown('bc1 q&x', sign)).resolves.toBe(known);

      expect(sign.mock.calls).toEqual([['login text']]);
      expect(mockCall.mock.calls).toEqual([
        [{ url: 'auth/signMessage?address=bc1%20q%26x', method: 'GET', ...without }],
        [
          {
            url: 'auth/addressStatus',
            method: 'POST',
            data: { address: 'bc1 q&x', signature: 'signature' },
            ...without,
          },
        ],
      ]);
      // nothing else changed
      expect(localStorage.getItem(SESSION_KEY)).toBe(SESSION);
    });

    it.each([0, 400, 401, 404, 429, 500])('fails when the API answers %s', async (statusCode) => {
      mockCall.mockResolvedValueOnce({ message: 'login text' }).mockRejectedValueOnce({ statusCode });
      await expect(hook().isAddressKnown('bc1q', sign)).rejects.toEqual({ statusCode });
    });

    it('fails for an answer that says neither yes nor no', async () => {
      mockCall.mockResolvedValueOnce({ message: 'login text' }).mockResolvedValueOnce({});
      await expect(hook().isAddressKnown('bc1q', sign)).rejects.toThrow('did not say');
    });

    it('sends nothing when the device does not sign', async () => {
      sign.mockRejectedValue(new Error('not the login text'));
      mockCall.mockResolvedValueOnce({ message: 'another text' });
      await expect(hook().isAddressKnown('bc1q', sign)).rejects.toThrow('not the login text');
      expect(mockCall).toHaveBeenCalledTimes(1);
    });
  });
});
