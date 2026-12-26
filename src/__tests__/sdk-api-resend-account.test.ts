import { useApi } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';

// The installed @dfx.swiss/react sends a call the API refused with 401 again only with a refreshed session of the
// account the call was made for (DFXswiss/packages#404, released in 2.0.0-beta.9): never with the session of another
// account that signed in meanwhile, and never a call made without a session. These cases run the published bytes of
// the package's useApi; only its session store (the auth context) and the network are replaced.

const mockGetAuthToken = jest.fn<string | undefined, []>();
const mockSetAuthToken = jest.fn<void, [string | undefined]>();

jest.mock('@dfx.swiss/react/dist/contexts/auth.context', () => ({
  useAuthContext: () => ({ getAuthToken: mockGetAuthToken, setAuthToken: mockSetAuthToken }),
}));

function token(account: number, iat: number): string {
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ account, user: account, iat, exp: iat + 3600 })}.signature`;
}

function answer(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: () => Promise.resolve(body),
  };
}

const fetchMock = jest.fn();

function authorizations(): (string | undefined)[] {
  return fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>).Authorization);
}

describe('the 401 resend of the installed @dfx.swiss/react', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('sends the call again with a refreshed session of the same account', async () => {
    const refused = token(7, 1);
    const refreshed = token(7, 2);
    mockGetAuthToken.mockReturnValue(refreshed);
    fetchMock.mockResolvedValueOnce(answer(401, { statusCode: 401 })).mockResolvedValueOnce(answer(200, { id: 7 }));
    const { result } = renderHook(() => useApi());

    await expect(result.current.call({ url: 'user', method: 'GET', token: refused })).resolves.toEqual({ id: 7 });

    expect(authorizations()).toEqual([`Bearer ${refused}`, `Bearer ${refreshed}`]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('does not send the call again with the session of another account that signed in meanwhile', async () => {
    const refused = token(7, 1);
    mockGetAuthToken.mockReturnValue(token(8, 2));
    fetchMock.mockResolvedValue(answer(401, { statusCode: 401 }));
    const { result } = renderHook(() => useApi());

    await expect(result.current.call({ url: 'user', method: 'GET', token: refused })).rejects.toMatchObject({
      statusCode: 401,
    });

    expect(authorizations()).toEqual([`Bearer ${refused}`]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('does not send a call made without a session again with a session that started meanwhile', async () => {
    mockGetAuthToken.mockReturnValueOnce(undefined).mockReturnValue(token(8, 2));
    fetchMock.mockResolvedValue(answer(401, { statusCode: 401 }));
    const { result } = renderHook(() => useApi());

    await expect(result.current.call({ url: 'user', method: 'GET' })).rejects.toMatchObject({ statusCode: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('forgets a stored session the API refused, as before', async () => {
    const refused = token(7, 1);
    mockGetAuthToken.mockReturnValue(refused);
    fetchMock.mockResolvedValue(answer(401, { statusCode: 401 }));
    const { result } = renderHook(() => useApi());

    await expect(result.current.call({ url: 'user', method: 'GET' })).rejects.toMatchObject({ statusCode: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSetAuthToken).toHaveBeenCalledWith(undefined);
  });
});
