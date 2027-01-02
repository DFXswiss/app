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
    body: init.body === undefined ? undefined : JSON.parse(init.body),
  }));
}

// the same requests with the bytes of their bodies
function sentBytes() {
  return fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.headers.Authorization, init.body]);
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

// The requests of a sign-in that leave the stored session as it is (`leavesSession`): the published `call` of the
// package runs, so what it does with the session on a 401 is the package's own behaviour, not that of a mock.
describe('the requests of a sign-in that leave the stored session as it is', () => {
  const none = undefined;
  // every field of the sign-in, with a wallet name and with a wallet id
  type Fields = (string | undefined)[];
  const FIELDS: Fields[] = [
    ['bc1q', 'sig', 'key', 'special', 'Partner', 'ref', 'WebWallet', 'rec', 'EN'],
    ['bc1q', 'sig', none, none, '42', none, none, none, 'EN'],
  ];

  const signIn = (...args: unknown[]) =>
    (hook().authenticate as unknown as (...args: unknown[]) => Promise<string>)(...args);
  const plain = (fields: Fields) => signIn(...fields, none);
  const leaving = (fields: Fields, withoutSession = false) => signIn(...fields, none, none, withoutSession, none, true);

  beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = fetchMock as unknown as typeof fetch;
    mockGetAuthToken.mockReturnValue(OPEN);
  });

  it.each(FIELDS.map((fields) => [fields]))(
    'sends the sign-in as the sign-in of the package is sent: address, body, session and the repeat after a 409 (%#)',
    async (fields) => {
      answers(409, { statusCode: 409 });
      answers(201, { accessToken: 'other-account' });
      await expect(plain(fields)).resolves.toBe('other-account');
      const ofThePackage = sentBytes();
      expect(ofThePackage).toHaveLength(2);

      fetchMock.mockReset();
      answers(409, { statusCode: 409 });
      answers(201, { accessToken: 'other-account' });
      await expect(leaving(fields)).resolves.toBe('other-account');

      expect(sentBytes()).toEqual(ofThePackage);
      expect(sent().map(({ authorization }) => authorization)).toEqual([`Bearer ${OPEN}`, '']);
    },
  );

  it.each(FIELDS.map((fields) => [fields]))(
    'sends the same two requests when the sign-in is still the current one at the 409 (%#)',
    async (fields) => {
      answers(409, { statusCode: 409 });
      answers(201, { accessToken: 'other-account' });
      await expect(leaving(fields)).resolves.toBe('other-account');
      const withoutCheck = sentBytes();

      fetchMock.mockReset();
      answers(409, { statusCode: 409 });
      answers(201, { accessToken: 'other-account' });
      const isCurrent = jest.fn(() => true);
      await expect(signIn(...fields, none, none, false, none, true, isCurrent)).resolves.toBe('other-account');

      expect(sentBytes()).toEqual(withoutCheck);
      expect(isCurrent).toHaveBeenCalledTimes(1);
    },
  );

  it('sends nothing more after a 409 once the sign-in is no longer the current one', async () => {
    // the sign-in ends while its request is on its way
    let isCurrent = true;
    fetchMock.mockImplementationOnce(() => {
      isCurrent = false;
      const body = { statusCode: 409, message: 'Conflict' };
      return Promise.resolve({ ok: false, status: 409, statusText: '', json: () => Promise.resolve(body) });
    });

    await expect(signIn(...FIELDS[0], none, none, false, none, true, () => isCurrent)).rejects.toMatchObject({
      statusCode: 409,
    });

    expect(sent().map(({ path, authorization }) => [path, authorization])).toEqual([['/v1/auth', `Bearer ${OPEN}`]]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('sends the challenge with a sign-in that leaves the stored session as it is', async () => {
    answers(201, { accessToken: 'session' });

    await expect(signIn(...FIELDS[1], 'challenge-1', none, false, none, true)).resolves.toBe('session');

    expect(sent()).toEqual([
      {
        path: '/v1/auth',
        method: 'POST',
        authorization: `Bearer ${OPEN}`,
        body: { address: 'bc1q', signature: 'sig', walletId: 42, language: 'EN', challenge: 'challenge-1' },
      },
    ]);
  });

  it('keeps the stored session when the sign-in is answered 401, and sends it once', async () => {
    answers(401, { statusCode: 401, message: 'Unauthorized' });

    await expect(leaving(FIELDS[0])).rejects.toMatchObject({ statusCode: 401 });

    expect(sent().map(({ path, authorization }) => [path, authorization])).toEqual([['/v1/auth', `Bearer ${OPEN}`]]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('keeps the stored session when the read of the sign message is answered 401, and asks once', async () => {
    answers(401, { statusCode: 401, message: 'Unauthorized' });

    await expect(hook().getSignInfo('bc1q', none, none, true)).rejects.toMatchObject({ statusCode: 401 });

    expect(sent()).toEqual([
      { path: '/v1/auth/signMessage', method: 'GET', authorization: `Bearer ${OPEN}`, body: undefined },
    ]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it.each([
    ['the sign-in', () => leaving(FIELDS[0])],
    ['the read of the sign message', () => hook().getSignInfo('bc1q', none, none, true)],
  ])('does not send %s again with a session that was renewed meanwhile', async (_name, request) => {
    // by the time of the answer the device stores another token of the same account
    let isAnswered = false;
    mockGetAuthToken.mockImplementation(() => (isAnswered ? SHOWN : OPEN));
    fetchMock.mockImplementationOnce(() => {
      isAnswered = true;
      const body = { statusCode: 401, message: 'Unauthorized' };
      return Promise.resolve({ ok: false, status: 401, statusText: '', json: () => Promise.resolve(body) });
    });

    await expect(request()).rejects.toMatchObject({ statusCode: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('changes nothing when a sign-in sent without the session is answered 401', async () => {
    answers(401, { statusCode: 401, message: 'Unauthorized' });

    await expect(leaving(FIELDS[0], true)).rejects.toMatchObject({ statusCode: 401 });

    expect(sent().map(({ path, authorization }) => [path, authorization])).toEqual([['/v1/auth', '']]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  // every other caller of the read keeps the behaviour of the package
  it('leaves the read of the sign message of every other caller to the package', async () => {
    answers(401, { statusCode: 401, message: 'Unauthorized' });

    await expect(hook().getSignInfo('bc1q')).rejects.toMatchObject({ statusCode: 401 });

    expect(mockSetAuthToken.mock.calls).toEqual([[undefined]]);
  });
});
