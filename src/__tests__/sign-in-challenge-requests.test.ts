import { renderHook } from '@testing-library/react';
import { useSignInChallenge } from '../hooks/sign-in-challenge.hook';

// What leaves the device for the sign-in calls that go through the SDK (DFXswiss/packages#468): the published bytes of the
// package's useAuth and useApi run; only its session store (the auth context) and the network are replaced. The account
// choice of a new wallet depends on it: the captured session is sent, never the open one, a refusal leaves the open
// session alone, and nothing is sent a second time.

const mockGetAuthToken = jest.fn<string | undefined, []>();
const mockSetAuthToken = jest.fn<void, [string | undefined]>();

jest.mock('@dfx.swiss/react/dist/contexts/auth.context', () => ({
  useAuthContext: () => ({ getAuthToken: mockGetAuthToken, setAuthToken: mockSetAuthToken }),
}));

const token = (account: number, mark: string) =>
  `x.${Buffer.from(JSON.stringify({ account })).toString('base64url')}.${mark}`;
const SHOWN = token(7, 'shown');
const OPEN = token(7, 'open');

const fetchMock = jest.fn();

function answers(status: number, body: unknown): void {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: () => Promise.resolve(body),
  });
}

function sent() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    path: new URL(url).pathname,
    method: init.method,
    authorization: init.headers.Authorization,
    body: JSON.parse(init.body),
  }));
}

function hook() {
  return renderHook(() => useSignInChallenge()).result.current;
}

function signIn(accountId?: number): Promise<string> {
  const none = undefined;
  const addTo = accountId === undefined ? none : { accountId, token: SHOWN, isCurrent: () => true };
  return hook().authenticate('bc1q', 'sig', none, none, none, none, none, none, 'EN', none, none, false, addTo);
}

describe('the sign-in requests of the installed @dfx.swiss/react', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = fetchMock as unknown as typeof fetch;
    mockGetAuthToken.mockReturnValue(OPEN);
  });

  it('asks for the status of an address without the open session', async () => {
    answers(201, { known: true });

    await expect(hook().addressKnown('bc1q', 'sig')).resolves.toBe(true);

    expect(sent()).toEqual([
      {
        path: '/v1/auth/addressStatus',
        method: 'POST',
        authorization: '',
        body: { address: 'bc1q', signature: 'sig' },
      },
    ]);
  });

  it('leaves the open session alone when the status is refused with 401', async () => {
    answers(401, { statusCode: 401, code: 'INVALID_SIGNATURE' });

    await expect(hook().addressKnown('bc1q', 'sig')).rejects.toMatchObject({ statusCode: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('adds an address with the session shown, not with the open one', async () => {
    answers(201, { accessToken: SHOWN });

    await expect(signIn(7)).resolves.toBe(SHOWN);

    expect(sent()).toEqual([
      {
        path: '/v1/auth',
        method: 'POST',
        authorization: `Bearer ${SHOWN}`,
        body: { address: 'bc1q', signature: 'sig', language: 'EN', accountId: 7 },
      },
    ]);
  });

  it.each([
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session-changed', OPEN],
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session-changed', SHOWN],
    [401, 'ACCOUNT_MERGED', 'account-merged', SHOWN],
    [403, 'ACCOUNT_CANNOT_ADD_ADDRESS', 'not-allowed', SHOWN],
    [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'address-linked', SHOWN],
  ])('sends the add once and keeps the open session on %s %s', async (status, code, reason, open) => {
    mockGetAuthToken.mockReturnValue(open);
    answers(status, { statusCode: status, code });

    await expect(signIn(7)).rejects.toMatchObject({ reason, byApi: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('signs in with the open session and, after a 409, once more without it', async () => {
    answers(409, { statusCode: 409 });
    answers(201, { accessToken: 'other-account' });

    await expect(signIn()).resolves.toBe('other-account');

    const body = { address: 'bc1q', signature: 'sig', language: 'EN' };
    expect(sent()).toEqual([
      { path: '/v1/auth', method: 'POST', authorization: `Bearer ${OPEN}`, body },
      { path: '/v1/auth', method: 'POST', authorization: '', body },
    ]);
  });
});
