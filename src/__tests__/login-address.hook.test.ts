const mockCall = jest.fn();
let mockToken: string | undefined;
let mockUser: Record<string, unknown> | undefined;
let mockLoading = false;

// The SDK's own sign-in calls (`useAuth`) run as published; only the request function below them is replaced.
jest.mock('@dfx.swiss/react/dist/hooks/api.hook', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useAuth: jest.requireActual('@dfx.swiss/react/dist/hooks/auth.hook').useAuth,
  useAuthContext: () => ({ getAuthToken: () => mockToken }),
  useSessionContext: () => ({ isLoggedIn: mockToken !== undefined }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockLoading }),
}));

import { act, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { useLoginAddress } from '../hooks/login-address.hook';

const SESSION_KEY = 'dfx.authenticationToken';
const session = (account: number, mark = 'x') =>
  `x.${Buffer.from(JSON.stringify({ account })).toString('base64url')}.${mark}`;
const SESSION = session(7);
const CAN_ADD = { canAddLoginAddress: true };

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
    mockLoading = false;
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
      ['the API answer is malformed', () => (mockUser = { ...mockUser, capabilities: { canAddLoginAddress: 'yes' } })],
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

  describe('accountLoaded', () => {
    // Whether it resolved within the turns of this act.
    async function resolves(loaded: () => Promise<void>): Promise<boolean> {
      let done = false;
      void loaded().then(() => (done = true));
      await act(async () => undefined);
      return done;
    }

    it.each<[string, () => void]>([
      ['the account is loaded', () => undefined],
      ['the loaded account is only read again', () => (mockLoading = true)],
      ['no session is open', () => ((mockToken = undefined), (mockUser = undefined))],
      ['the load of the account failed before', () => (mockUser = undefined)],
      [
        'another tab stored another session',
        () => ((mockLoading = true), (mockUser = undefined), localStorage.setItem(SESSION_KEY, session(8))),
      ],
      ['the session names no account', () => ((mockLoading = true), (mockUser = undefined), signedIn('session'))],
    ])('waits for nothing when %s', async (_name, change) => {
      change();
      expect(await resolves(hook().accountLoaded)).toBe(true);
    });

    it.each<[string, () => void, boolean]>([
      ['the user', () => (mockUser = { accountId: 7, mail: 'jane@example.com', capabilities: CAN_ADD }), true],
      ['a user without the capability', () => (mockUser = { accountId: 7, mail: 'jane@example.com' }), false],
      ['a failure', () => undefined, false],
    ])('waits for the load of the open account until it ends with %s', async (_name, end, offered) => {
      mockUser = undefined;
      mockLoading = true;
      const { result, rerender } = renderHook(() => useLoginAddress());
      let done = false;
      void result.current.accountLoaded().then(() => (done = true));
      rerender();
      await act(async () => undefined);
      expect(done).toBe(false);

      end();
      mockLoading = false;
      rerender();
      await act(async () => undefined);
      expect(done).toBe(true);
      expect(result.current.openAccount() !== undefined).toBe(offered);
      expect(mockCall).not.toHaveBeenCalled();
    });

    // The SDK reports the load only in the render after the login: asked in between, the hook waits too.
    it('waits for a load the SDK has not reported yet', async () => {
      mockUser = undefined;
      let done = false;
      const { rerender } = renderHook(() => {
        const { accountLoaded } = useLoginAddress();
        useEffect(() => {
          void accountLoaded().then(() => (done = true));
          mockLoading = true;
        }, []);
      });
      await act(async () => undefined);
      expect(done).toBe(false);

      mockLoading = false;
      rerender();
      await act(async () => undefined);
      expect(done).toBe(true);
    });
  });

  describe('isAddressKnown', () => {
    const sign = jest.fn();
    const without = { token: false, skipAuthHandling: true };

    beforeEach(() => sign.mockReset().mockResolvedValue('signature'));

    it.each([true, false])('signs the login message and answers %s, without the session', async (known) => {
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
            token: false,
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

    it('asks the read of the sign message no more once the page is gone', async () => {
      jest.useFakeTimers();
      try {
        // lets the promise callbacks run, then the time pass, then the callbacks of what the time started
        const pass = async (ms: number) => {
          for (let i = 0; i < 10; i++) await Promise.resolve();
          jest.advanceTimersByTime(ms);
          for (let i = 0; i < 10; i++) await Promise.resolve();
        };
        const failure = { statusCode: 503 };
        mockCall.mockRejectedValue(failure);
        const { result, unmount } = renderHook(() => useLoginAddress());

        const ended = result.current.isAddressKnown('bc1q', sign).catch((e: unknown) => e);
        await pass(1_000);
        expect(mockCall).toHaveBeenCalledTimes(2);

        unmount();
        await pass(600_000);
        expect(mockCall).toHaveBeenCalledTimes(2);
        expect(await ended).toBe(failure);
        expect(sign).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('sends nothing when the device does not sign', async () => {
      sign.mockRejectedValue(new Error('not the login text'));
      mockCall.mockResolvedValueOnce({ message: 'another text' });
      await expect(hook().isAddressKnown('bc1q', sign)).rejects.toThrow('not the login text');
      expect(mockCall).toHaveBeenCalledTimes(1);
    });
  });
});
