// The error reporter pulls in the SDK, which Jest does not transform; storage itself stays real.
jest.mock('../util/client-error', () => ({ reportClientError: jest.fn() }));

import { setInviteSwitches } from '../util/invite-switches';
import {
  checkLinkSession,
  getPendingUrlLogin,
  headerList,
  installLinkSessionCheck,
  isAuthorization,
  isSameAddress,
  keepCurrentLogin,
  prepareUrlLogin,
  requestUrl,
  switchToUrlLogin,
  takeReplacedSession,
} from '../util/url-login';

const SESSION_KEY = 'dfx.authenticationToken';
const ACTIVE_WALLET_KEY = 'dfx.srv.activeWallet';
const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const NOW = Date.UTC(2026, 11, 4);

function base64Url(value: object): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// An unsigned token of the shape the API issues; the browser only reads its claims.
function jwt(claims: object): string {
  return `${base64Url({ alg: 'none', typ: 'JWT' })}.${base64Url(claims)}.signature`;
}

const CURRENT = jwt({ account: 1, address: '0xAbC0000000000000000000000000000000000001', exp: NOW / 1000 + 3600 });
const FOREIGN = jwt({ account: 2, address: 'bc1qforeign', exp: NOW / 1000 + 3600 });

const mockReplace = jest.fn();
const mockReplaceState = jest.spyOn(window.history, 'replaceState');

function openUrl(search: string, pathname = '/buy', hash = ''): void {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { origin: 'https://app.example', pathname, search, hash, replace: mockReplace },
  });
}

function signIn(token: string = CURRENT, wallet = 'MetaMask'): void {
  localStorage.setItem(SESSION_KEY, token);
  localStorage.setItem(ACTIVE_WALLET_KEY, wallet);
  localStorage.setItem(QUERY_PARAMS_KEY, '{"wallet":"own"}');
  sessionStorage.setItem('dfx.srv.redirectUri', 'https://partner.example');
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mockReplace.mockReset();
  mockReplaceState.mockReset();
  openUrl('');
  prepareUrlLogin(NOW);
});

describe('prepareUrlLogin without login credentials in the URL', () => {
  it.each(['', '?lang=de', '?address=0x1', '?signature=sig'])('changes nothing for %s', (search) => {
    signIn();
    openUrl(search);

    expect(prepareUrlLogin(NOW)).toBe('none');
    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(getPendingUrlLogin()).toBeUndefined();
    expect(mockReplaceState).not.toHaveBeenCalled();
  });
});

describe('prepareUrlLogin without a usable session', () => {
  it.each([
    ['no stored session', undefined],
    ['an undecodable stored session', 'not-a-jwt'],
    ['a stored session without an account', jwt({ address: 'x' })],
    ['an expired stored session', jwt({ account: 1, exp: NOW / 1000 - 1 })],
  ])('signs in with the link and clears the stored login for %s', (_case, token) => {
    if (token) signIn(token);
    openUrl(`?session=${FOREIGN}`);

    expect(prepareUrlLogin(NOW)).toBe('login');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBeNull();
    expect(getPendingUrlLogin()).toBeUndefined();
    expect(takeReplacedSession()).toBeUndefined();
    expect(mockReplaceState).not.toHaveBeenCalled();
  });

  it('keeps the documented direct login for a malformed session as before', () => {
    openUrl('?session=not-a-jwt');

    expect(prepareUrlLogin(NOW)).toBe('login');
  });

  it('signs in with address and signature', () => {
    openUrl('?address=0x1&signature=sig');

    expect(prepareUrlLogin(NOW)).toBe('login');
  });
});

describe('prepareUrlLogin with a session of another account', () => {
  it('asks before a link session of another account replaces the current one', () => {
    signIn();
    openUrl(`?session=${FOREIGN}&redirect=/buy&hide-target-selection=true&lang=de`, '/buy', '#top');

    expect(prepareUrlLogin(NOW)).toBe('confirm');
    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(localStorage.getItem(ACTIVE_WALLET_KEY)).toBe('MetaMask');
    expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBe('{"wallet":"own"}');
    expect(sessionStorage.getItem('dfx.srv.redirectUri')).toBe('https://partner.example');
    expect(getPendingUrlLogin()).toEqual({
      current: { account: 1, address: '0xAbC0000000000000000000000000000000000001' },
      target: { account: 2, address: 'bc1qforeign' },
      switchUrl: `https://app.example/buy?session=${FOREIGN}&redirect=%2Fbuy&lang=de#top`,
    });
    expect(mockReplaceState).toHaveBeenCalledWith(window.history.state, '', '/buy#top');
  });

  it('asks before an address login of another address replaces the current session', () => {
    signIn();
    openUrl('?address=bc1qforeign&signature=sig');

    expect(prepareUrlLogin(NOW)).toBe('confirm');
    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(getPendingUrlLogin()?.target).toEqual({ address: 'bc1qforeign' });
    expect(getPendingUrlLogin()?.switchUrl).toBe('https://app.example/buy?address=bc1qforeign&signature=sig');
    expect(mockReplaceState).toHaveBeenCalledWith(window.history.state, '', '/buy');
  });

  it('asks when the current session names no address', () => {
    signIn(jwt({ account: 1 }));
    openUrl('?address=bc1qforeign&signature=sig');

    expect(prepareUrlLogin(NOW)).toBe('confirm');
    expect(getPendingUrlLogin()?.current).toEqual({ account: 1, address: undefined });
  });

  it('keeps only the credentials when the switch drops the last other parameter', () => {
    signIn();
    openUrl(`?session=${FOREIGN}&hide-target-selection=true`, '/');
    prepareUrlLogin(NOW);

    expect(getPendingUrlLogin()?.switchUrl).toBe(`https://app.example/?session=${FOREIGN}`);
  });
});

describe('prepareUrlLogin with a malformed link and a session', () => {
  it.each([
    ['a session that is no token', '?session=not-a-jwt'],
    ['an empty session', '?session='],
    ['a session without an account', `?session=${jwt({ account: 'two' })}`],
    ['an expired session', `?session=${jwt({ account: 2, exp: NOW / 1000 - 1 })}`],
    ['an address with an empty signature', '?address=bc1qforeign&signature='],
  ])('keeps the current session for %s', (_case, search) => {
    signIn();
    openUrl(search);

    expect(prepareUrlLogin(NOW)).toBe('ignored');
    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(localStorage.getItem(ACTIVE_WALLET_KEY)).toBe('MetaMask');
    expect(getPendingUrlLogin()).toBeUndefined();
    expect(mockReplaceState).toHaveBeenCalledWith(window.history.state, '', '/buy');
  });
});

describe('prepareUrlLogin with a link of the current account', () => {
  it('signs in silently with a session of the same account and keeps the replaced session', () => {
    signIn();
    const sameAccount = jwt({ account: 1, address: 'bc1qother' });
    openUrl(`?session=${sameAccount}`);

    expect(prepareUrlLogin(NOW)).toBe('login');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(getPendingUrlLogin()).toBeUndefined();
    expect(mockReplaceState).not.toHaveBeenCalled();
    expect(takeReplacedSession()).toEqual({ token: CURRENT, wallet: 'MetaMask' });
    expect(takeReplacedSession()).toBeUndefined();
  });

  it('signs in silently with the address of the current session in another case', () => {
    signIn();
    openUrl('?address=0xabc0000000000000000000000000000000000001&signature=sig');

    expect(prepareUrlLogin(NOW)).toBe('login');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(takeReplacedSession()).toEqual({ token: CURRENT, wallet: 'MetaMask' });
  });

  it('takes address and signature over a session, as the wallet context does', () => {
    signIn();
    openUrl(`?address=0xabc0000000000000000000000000000000000001&signature=sig&session=${FOREIGN}`);

    expect(prepareUrlLogin(NOW)).toBe('login');
  });

  it('reads the current time by default', () => {
    signIn(jwt({ account: 1 }));
    openUrl(`?session=${jwt({ account: 1 })}`);

    expect(prepareUrlLogin()).toBe('login');
  });
});

describe('the decision of the visitor', () => {
  beforeEach(() => {
    signIn();
    openUrl(`?session=${FOREIGN}&hide-target-selection=true`);
    prepareUrlLogin(NOW);
  });

  it('keeps the current account', () => {
    keepCurrentLogin();

    expect(getPendingUrlLogin()).toBeUndefined();
    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('switches: clears the current login and loads the link again without hide-target-selection', () => {
    switchToUrlLogin();

    expect(getPendingUrlLogin()).toBeUndefined();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBeNull();
    expect(sessionStorage.getItem('dfx.srv.redirectUri')).toBeNull();
    expect(mockReplace).toHaveBeenCalledWith(`https://app.example/buy?session=${FOREIGN}`);
  });

  it('does nothing on a switch without a pending link', () => {
    keepCurrentLogin();
    switchToUrlLogin();

    expect(localStorage.getItem(SESSION_KEY)).toBe(CURRENT);
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe('the check of a same-account link session by the API', () => {
  // Another token with the visitor's account claim (it differs from the visitor's session only in its issue time); the
  // browser cannot tell whether the API signed it.
  const LINK = jwt({
    account: 1,
    address: '0xAbC0000000000000000000000000000000000001',
    iat: NOW / 1000,
    exp: NOW / 1000 + 3600,
  });
  const USER_URL = 'https://api.example/v2/user';
  // A public endpoint: the API answers it with 200 also for a session it rejects.
  const ASSET_URL = 'https://api.example/v1/asset';
  const originalFetch = window.fetch;
  const mockRestore = jest.fn();
  let mockFetch: jest.Mock;
  let session: string | undefined;
  let uninstall: () => void;

  function answer(status: number): Response {
    return { status, ok: status >= 200 && status < 300 } as Response;
  }

  function send(token?: string, url = USER_URL, method?: string): Promise<Response> {
    const init = token ? { method, headers: { Authorization: `Bearer ${token}`, Accept: 'json' } } : undefined;
    return window.fetch(url, init);
  }

  beforeEach(() => {
    mockFetch = jest.fn();
    window.fetch = mockFetch;
    mockRestore.mockReset();
    // Like the SDK, the restore makes the kept session the current one at once.
    mockRestore.mockImplementation((replaced: { token: string }) => {
      session = replaced.token;
    });
    // The boot step cleared the visitor's session of account 1 for a link of the same account and kept it.
    signIn();
    openUrl(`?session=${LINK}`);
    expect(prepareUrlLogin(NOW)).toBe('login');
    session = LINK;
    uninstall = installLinkSessionCheck(mockRestore, () => session);
  });

  afterEach(() => {
    uninstall();
    window.fetch = originalFetch;
  });

  it('passes every answer on while no link session is on trial', async () => {
    mockFetch.mockResolvedValue(answer(401));

    expect((await send(LINK)).status).toBe(401);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('puts no link session on trial when it replaced no session', async () => {
    takeReplacedSession();
    checkLinkSession(LINK);
    mockFetch.mockResolvedValue(answer(401));

    expect((await send(LINK)).status).toBe(401);
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('restores the replaced session when the API rejects the link session and sends the request again with it', async () => {
    checkLinkSession(LINK);
    const retried = answer(200);
    mockFetch.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(retried);

    expect(await send(LINK)).toBe(retried);
    expect(mockRestore).toHaveBeenCalledWith({ token: CURRENT, wallet: 'MetaMask' }, LINK);
    expect(mockFetch).toHaveBeenLastCalledWith(USER_URL, {
      headers: [
        ['Accept', 'json'],
        ['Authorization', `Bearer ${CURRENT}`],
      ],
    });
  });

  it('answers later requests with the rejected link session from the restored session without restoring twice', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValue(answer(401));
    await send(LINK);
    session = CURRENT;
    mockFetch.mockReset().mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));

    expect((await send(LINK)).status).toBe(200);
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // A success of a rejected link session does not accept it.
    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    await send(LINK);
    expect((await send(LINK)).status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('accepts the link session with a successful answer to GET user and drops the replaced session', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(401));

    expect((await send(LINK)).status).toBe(200);
    expect((await send(LINK)).status).toBe(401);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('accepts the link session with GET user in another version, with a query or a Request', async () => {
    for (const request of [
      () => send(LINK, 'https://api.example/v1/user/?details=true'),
      () => window.fetch({ url: USER_URL } as Request, { headers: { Authorization: `Bearer ${LINK}` } }),
    ]) {
      checkLinkSession(LINK);
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(401));

      await request();
      expect((await send(LINK)).status).toBe(401);
      expect(mockRestore).not.toHaveBeenCalled();
      // The next round needs a replaced session again.
      signIn();
      openUrl(`?session=${LINK}`);
      prepareUrlLogin(NOW);
    }
  });

  it('restores the replaced session when a public answer with 200 comes before the 401 of GET user', async () => {
    checkLinkSession(LINK);
    const retried = answer(200);
    mockFetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(retried);

    expect((await send(LINK, ASSET_URL)).status).toBe(200);
    expect(await send(LINK)).toBe(retried);
    expect(mockRestore).toHaveBeenCalledWith({ token: CURRENT, wallet: 'MetaMask' }, LINK);
    expect(mockFetch).toHaveBeenLastCalledWith(USER_URL, {
      headers: [
        ['Accept', 'json'],
        ['Authorization', `Bearer ${CURRENT}`],
      ],
    });
  });

  it('does not accept the link session with a successful answer to another method or path of user', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(200));
    mockFetch.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));

    await send(LINK, USER_URL, 'put');
    await send(LINK, 'https://api.example/v2/user/ref');
    await send(LINK);
    expect(mockRestore).toHaveBeenCalledTimes(1);
  });

  it('passes on a late 401 of the rejected link session after the visitor left the kept session', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValue(answer(401));
    await send(LINK);
    expect(session).toBe(CURRENT);
    session = 'another-login';
    mockFetch.mockReset().mockResolvedValue(answer(401));

    expect((await send(LINK)).status).toBe(401);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    session = undefined;
    expect((await send(LINK)).status).toBe(401);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockRestore).toHaveBeenCalledTimes(1);
  });

  it('keeps the link session on trial after an answer that is neither a success nor a 401', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValueOnce(answer(500)).mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));

    expect((await send(LINK)).status).toBe(500);
    expect((await send(LINK)).status).toBe(200);
    expect(mockRestore).toHaveBeenCalledTimes(1);
  });

  it('passes on answers to requests without the link session', async () => {
    checkLinkSession(LINK);
    mockFetch.mockResolvedValue(answer(401));

    expect((await send()).status).toBe(401);
    expect((await send(CURRENT)).status).toBe(401);
    expect((await window.fetch(USER_URL, { headers: [['Authorization', `Basic ${LINK}`]] })).status).toBe(401);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('passes on the 401 of a link session that another login has replaced already', async () => {
    checkLinkSession(LINK);
    session = 'another-login';
    mockFetch.mockResolvedValue(answer(401));

    expect((await send(LINK)).status).toBe(401);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('gives the original fetch back when it is removed', () => {
    uninstall();

    expect(window.fetch).toBe(mockFetch);
  });
});

// SEC-275: an invitation belongs to the browser before the sign-in that carries it. A launch over a stored token, also
// an expired one, or a switch to another account ends what an earlier identity left; without any token the stored
// invitation stays for the launch's sign-in, and an invitation in the launch's own URL stays in every case.
describe('the invitation at a launch (SEC-275)', () => {
  const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
  const KEY = 'Z'.repeat(43);
  const EXPIRED = jwt({ account: 1, address: '0xa', exp: NOW / 1000 - 1 });
  function storeInvitation(): void {
    localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier', wallet: 'own' }));
    localStorage.setItem(INVITE_KEY_KEY, KEY);
  }

  // the switches of the DFX API (invite-switches.ts) as a case sets them
  beforeEach(() => {
    setInviteSwitches({ invitation: true, pendingInvite: false });
  });

  afterEach(() => {
    setInviteSwitches(undefined);
  });

  // a launch runs before React starts, so before the DFX API answered: the switches are unknown there in the real app
  it.each([
    ['pendingInvite off', { invitation: true, pendingInvite: false }],
    ['pendingInvite on', { invitation: true, pendingInvite: true }],
    ['switches unknown', undefined],
  ])(
    'ends the invite and key an earlier visit left over an expired session (%s)',
    (_case, switches) => {
      setInviteSwitches(switches);
      localStorage.setItem(SESSION_KEY, EXPIRED);
      storeInvitation();
      openUrl('?address=0x1&signature=sig');

      expect(prepareUrlLogin(NOW)).toBe('login');
      expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBeNull();
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
    },
  );

  it('ends the invite and key at a switch to another account through the gate', () => {
    signIn();
    storeInvitation();
    openUrl(`?session=${FOREIGN}`);
    expect(prepareUrlLogin(NOW)).toBe('confirm');

    switchToUrlLogin();

    expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBeNull();
    expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
  });

  it.each([
    ['pendingInvite off', { invitation: true, pendingInvite: false }],
    ['switches unknown', undefined],
  ])('keeps the invite and key of this visit for the launch when no session token is stored at all (%s)', (_case, switches) => {
    setInviteSwitches(switches);
    storeInvitation();
    openUrl('?address=0x1&signature=sig');

    expect(prepareUrlLogin(NOW)).toBe('login');
    expect(JSON.parse(localStorage.getItem(QUERY_PARAMS_KEY) ?? 'null')).toEqual({ invite: 'Earlier' });
    expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
  });

  it('keeps the invite the launch link brings itself, over an expired session and through the gate', () => {
    localStorage.setItem(SESSION_KEY, EXPIRED);
    openUrl('?address=0x1&signature=sig&invite=Partner');

    expect(prepareUrlLogin(NOW)).toBe('login');
    expect(window.location.search).toBe('?address=0x1&signature=sig&invite=Partner');

    signIn();
    openUrl(`?session=${FOREIGN}&invite=Partner`);
    expect(prepareUrlLogin(NOW)).toBe('confirm');
    switchToUrlLogin();
    expect(mockReplace).toHaveBeenCalledWith(`https://app.example/buy?session=${FOREIGN}&invite=Partner`);
  });
});

// The request helpers came from session-renewal.ts, which SEC-084 removed together with the launch-signature replay.
describe('the request helpers of the link-session check', () => {
  it('reads header pairs, a Headers object, a plain object and no headers', () => {
    expect(headerList([['Authorization', 'Bearer a']])).toEqual([['Authorization', 'Bearer a']]);
    expect(headerList(new Headers({ Authorization: 'Bearer b' }))).toEqual([['authorization', 'Bearer b']]);
    expect(headerList({ Authorization: 'Bearer c' })).toEqual([['Authorization', 'Bearer c']]);
    expect(headerList()).toEqual([]);
  });

  it('finds the authorization header in any letter case', () => {
    expect(isAuthorization(['AUTHORIZATION', 'x'])).toBe(true);
    expect(isAuthorization(['Content-Type', 'x'])).toBe(false);
  });

  it('takes the address of a string, a URL and a request', () => {
    expect(requestUrl('https://api.example/v2/user')).toBe('https://api.example/v2/user');
    expect(requestUrl(new URL('https://api.example/v2/user'))).toBe('https://api.example/v2/user');
    expect(requestUrl({ url: 'https://api.example/v1/auth' } as Request)).toBe('https://api.example/v1/auth');
  });

  it('compares hex addresses in any letter case and other addresses exactly', () => {
    expect(isSameAddress('0xabcdef', '0xABCDEF')).toBe(true);
    expect(isSameAddress('bc1qabc', 'bc1qabc')).toBe(true);
    expect(isSameAddress('1AbC', '1abc')).toBe(false);
    expect(isSameAddress(undefined, '0xabc')).toBe(false);
    expect(isSameAddress('0xabc', '0xabd')).toBe(false);
  });
});
