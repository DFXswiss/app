// Behaviour of AppHandlingContextProvider: parameter loading for the standalone app and the
// embedded widget, what a logout clears in each mode, and how closing hands the result back.

const mockReadBalances = jest.fn();
const mockSendMessage = jest.fn();
const mockRouterNavigate = jest.fn();
let mockSession: { isInitialized: boolean; isLoggedIn: boolean; availableBlockchains?: string[] };
// a session without isLoggedIn counts as one that had already expired at the start (SEC-275)
let mockAuth: { isInitialized: boolean; isLoggedIn?: boolean; session?: { account: number } };
let mockIsUsedByIframe = false;
const mockCall = jest.fn();
// getInviteConfig of the package sends this request
const mockGetInviteConfig = () => mockCall({ url: 'auth/invite/config', method: 'GET', token: false });

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { Bitcoin: 'Bitcoin', Ethereum: 'Ethereum' },
  useSessionContext: () => mockSession,
  useAuthContext: () => mockAuth,
  useApi: () => ({ call: mockCall }),
  useAuth: () => ({ getInviteConfig: mockGetInviteConfig }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: mockReadBalances }),
}));

jest.mock('../hooks/iframe.hook', () => ({
  useIframe: () => ({ isUsedByIframe: mockIsUsedByIframe, sendMessage: mockSendMessage }),
}));

import type { DataRouter as Router } from 'react-router-dom';
import { act, render } from '@testing-library/react';
import type { JSX } from 'react';
import {
  AppHandlingContextProvider,
  AppParams,
  CloseType,
  INVITE_SWITCHES_TIMEOUT_MS,
  useAppHandlingContext,
} from '../contexts/app-handling.context';
import { FeatureFlags } from '../config/feature-flags';
import { TRADE_RESET, walletParam } from '../util/app-param-names';
import { InviteSwitches, inviteSwitchesKnown, setInviteSwitches } from '../util/invite-switches';
import { LOGIN_RETURN_KEY, LOGIN_RETURN_TTL_MS, pendingLoginReturn, rememberLoginReturn } from '../util/login-return';

type Context = ReturnType<typeof useAppHandlingContext>;

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const REDIRECT_URI_KEY = 'dfx.srv.redirectUri';
const LAUNCH_CREDENTIALS_KEY = 'dfx.srv.launchCredentials';
const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
const DELIVERED_INVITE_KEY = 'dfx.srv.deliveredInvite';
// keys of pending invites as the DFX API returns them: 43 characters of base64url
const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const NEW_KEY = 'Z'.repeat(43);

const sell = {
  routeId: 7,
  amount: 0.5,
  asset: { name: 'BTC', blockchain: 'Bitcoin' },
} as never;
const swap = {
  routeId: 8,
  amount: 1.5,
  sourceAsset: { name: 'ETH', blockchain: 'Ethereum' },
} as never;
const sellWithUid = { ...(sell as object), uid: 'S-order-1' } as never;
const swapWithUid = { ...(swap as object), uid: 'W-order-2' } as never;

let ctx: Context;

// The switches of the invitation flow, as the DFX API reports them (GET auth/invite/config); preset, so the provider
// sends no request for them unless a case makes them unknown.
let inviteSwitches: InviteSwitches = { invitation: true, pendingInvite: true };

function switchInvite(change: Partial<InviteSwitches>) {
  inviteSwitches = { ...inviteSwitches, ...change };
  setInviteSwitches(inviteSwitches);
}

function Probe() {
  ctx = useAppHandlingContext();
  return null;
}

function fakeRouter(pathname = '/buy'): Router {
  return { state: { location: { pathname } }, navigate: mockRouterNavigate } as unknown as Router;
}

interface ProviderOptions {
  isWidget?: boolean;
  params?: AppParams;
  closeCallback?: jest.Mock;
  pathname?: string;
}

function provider({ isWidget = false, params, closeCallback, pathname = '/buy' }: ProviderOptions = {}): JSX.Element {
  return (
    <AppHandlingContextProvider
      isWidget={isWidget}
      params={params}
      router={fakeRouter(pathname)}
      closeCallback={closeCallback}
      service={undefined}
    >
      <Probe />
    </AppHandlingContextProvider>
  );
}

async function renderProvider(options?: ProviderOptions) {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(provider(options));
  });
  return result as ReturnType<typeof render>;
}

async function setLoggedIn(result: ReturnType<typeof render>, isLoggedIn: boolean, options?: ProviderOptions) {
  mockSession = { ...mockSession, isLoggedIn };
  await act(async () => {
    result.rerender(provider(options));
  });
}

function storedQueryParams(): AppParams | undefined {
  const value = localStorage.getItem(QUERY_PARAMS_KEY);
  return value ? JSON.parse(value) : undefined;
}

const originalLocation = window.location;
let assigned: string | undefined;

function recordLocation() {
  Object.defineProperty(window, 'location', {
    configurable: true,
    get: () => originalLocation,
    set: (value: string) => (assigned = value),
  });
}

function restoreLocation() {
  Object.defineProperty(window, 'location', { configurable: true, writable: true, value: originalLocation });
}

function advance(ms: number) {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}

async function renderWithRedirectUri(redirectUri: string) {
  sessionStorage.setItem(REDIRECT_URI_KEY, redirectUri);
  const result = await renderProvider();
  recordLocation();
  return result;
}

describe('AppHandlingContextProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.removeItem('dfx.kyc.redirect');
    sessionStorage.removeItem(REDIRECT_URI_KEY);
    sessionStorage.removeItem(LAUNCH_CREDENTIALS_KEY);
    window.history.pushState({}, '', '/');
    mockSession = { isInitialized: true, isLoggedIn: false, availableBlockchains: ['Bitcoin', 'Ethereum'] };
    mockAuth = { isInitialized: true, session: undefined };
    mockIsUsedByIframe = false;
    // every case sets the switches of the DFX API itself; this file's cases start from both on
    inviteSwitches = { invitation: true, pendingInvite: true };
    setInviteSwitches(inviteSwitches);
  });

  it('restores a stored kyc redirect before the first render', async () => {
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc?wallet=RealUnit');
    try {
      await renderProvider();
      expect(ctx.redirectPath).toBe('/kyc?wallet=RealUnit');
    } finally {
      sessionStorage.removeItem('dfx.kyc.redirect');
    }
  });

  it('ignores a stored redirect outside kyc before the first render', async () => {
    sessionStorage.setItem('dfx.kyc.redirect', '/sell');
    try {
      await renderProvider();
      expect(ctx.redirectPath).toBeUndefined();
    } finally {
      sessionStorage.removeItem('dfx.kyc.redirect');
    }
  });

  // A reload of /login, the passkey wallet or an external wallet return: the sign-in target of the partner
  // onboarding-fee page outlives the page load of this tab (LOGIN_RETURN_PATHS).
  describe('the sign-in target of a login return page', () => {
    const PAGE = '/partner/onboarding-fee';

    afterEach(() => sessionStorage.removeItem(LOGIN_RETURN_KEY));

    it('restores a fresh target before the first render', async () => {
      rememberLoginReturn(PAGE);
      await renderProvider();
      expect(ctx.redirectPath).toBe(PAGE);
    });

    it('prefers a stored kyc redirect', async () => {
      rememberLoginReturn(PAGE);
      sessionStorage.setItem('dfx.kyc.redirect', '/kyc?wallet=RealUnit');
      await renderProvider();
      expect(ctx.redirectPath).toBe('/kyc?wallet=RealUnit');
    });

    it('restores no stale or foreign target', async () => {
      rememberLoginReturn(PAGE, Date.now() - LOGIN_RETURN_TTL_MS - 1);
      await renderProvider();
      expect(ctx.redirectPath).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });

    it('stores the page as the target, and drops it for another target or none', async () => {
      await renderProvider();

      act(() => ctx.setRedirectPath(PAGE));
      expect(ctx.redirectPath).toBe(PAGE);
      expect(pendingLoginReturn()).toBe(PAGE);

      act(() => ctx.setRedirectPath('/settings'));
      expect(ctx.redirectPath).toBe('/settings');
      expect(pendingLoginReturn()).toBeUndefined();

      act(() => ctx.setRedirectPath(PAGE));
      act(() => ctx.setRedirectPath(undefined));
      expect(ctx.redirectPath).toBeUndefined();
      expect(pendingLoginReturn()).toBeUndefined();
    });
  });

  // The verification-call link of the mails (LOGIN_RETURN_ANCHORS): a wallet sign-in that loads /login again (a reload,
  // the return of an external wallet) still returns to the section the guard of /settings kept. Each case unmounts the
  // provider and mounts it again, as a page load of the tab does.
  describe('the verification-call section across a page load of the sign-in', () => {
    const SECTION = '/settings?a=call';

    afterEach(() => sessionStorage.removeItem(LOGIN_RETURN_KEY));

    it('keeps the section the guard set for the next page load of this tab', async () => {
      const first = await renderProvider({ pathname: '/login' });
      act(() => ctx.setRedirectPath(SECTION));
      first.unmount();

      await renderProvider({ pathname: '/login' });
      expect(ctx.redirectPath).toBe(SECTION);
    });

    it('restores a consumed section no more: it is used once', async () => {
      rememberLoginReturn(SECTION);
      const first = await renderProvider({ pathname: '/login' });
      expect(ctx.redirectPath).toBe(SECTION);
      act(() => ctx.setRedirectPath(undefined));
      first.unmount();

      await renderProvider({ pathname: '/login' });
      expect(ctx.redirectPath).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });

    it('restores no section older than 30 minutes', async () => {
      rememberLoginReturn(SECTION, Date.now() - LOGIN_RETURN_TTL_MS - 1);
      await renderProvider({ pathname: '/login' });
      expect(ctx.redirectPath).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });

    it('prefers a stored kyc redirect', async () => {
      rememberLoginReturn(SECTION);
      sessionStorage.setItem('dfx.kyc.redirect', '/kyc?wallet=RealUnit');
      try {
        await renderProvider({ pathname: '/login' });
        expect(ctx.redirectPath).toBe('/kyc?wallet=RealUnit');
      } finally {
        sessionStorage.removeItem('dfx.kyc.redirect');
      }
    });

    // No other value of the anchor and no other parameter (code=, user=, session=) is kept for a page load, nor restored
    // from the store when something else wrote it there.
    it.each(['/settings?a=call&code=kyc-hash', '/settings?a=delete', '/settings?a=call&session=token'])(
      'keeps %s for no page load',
      async (path) => {
        const first = await renderProvider({ pathname: '/login' });
        act(() => ctx.setRedirectPath(path));
        expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
        first.unmount();

        sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify({ path, at: Date.now() }));
        await renderProvider({ pathname: '/login' });
        expect(ctx.redirectPath).toBeUndefined();
        expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
      },
    );
  });

  it('leaves the redirect unset when sessionStorage.getItem throws', async () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: (key: string, value: string) => original.setItem(key, value),
        removeItem: (key: string) => original.removeItem(key),
        clear: () => original.clear(),
        key: (index: number) => original.key(index),
        get length() {
          return original.length;
        },
      },
    });
    try {
      await renderProvider();
      expect(ctx.redirectPath).toBeUndefined();
    } finally {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
      sessionStorage.removeItem('dfx.kyc.redirect');
    }
  });

  describe('standalone', () => {
    it('waits for the session before reading the parameters', async () => {
      mockSession = { ...mockSession, isInitialized: false };
      window.history.pushState({}, '', '/buy?wallet=Partner');

      await renderProvider();

      expect(ctx.isInitialized).toBe(false);
      expect(ctx.params).toEqual({});
    });

    it('reads the URL parameters, stores the storable ones and strips them from the address bar', async () => {
      window.history.pushState(
        {},
        '',
        '/buy?wallet=Partner&mode=partner&special-code=CODE&blockchain=ethereum&session=jwt&balances=BTC:1' +
          '&redirect-uri=https://app.coinsnap.io/done&mail=customer@example.com',
      );

      await renderProvider();

      expect(ctx.isInitialized).toBe(true);
      expect(ctx.isWidget).toBe(false);
      expect(ctx.isEmbedded).toBe(false);
      expect(ctx.widgetPersonalIban).toBeUndefined();
      expect(ctx.hasSession).toBe(true);
      expect(ctx.canClose).toBe(true);
      expect(ctx.params).toMatchObject({
        wallet: 'Partner',
        mode: 'partner',
        specialCode: 'CODE',
        blockchain: 'Ethereum',
        session: 'jwt',
        mail: 'customer@example.com',
      });
      expect(mockReadBalances).toHaveBeenCalledWith('BTC:1');
      expect(storedQueryParams()).toEqual({
        wallet: 'Partner',
        mode: 'partner',
        blockchain: 'Ethereum',
        balances: 'BTC:1',
      });
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBe('https://app.coinsnap.io/done');
      expect(localStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
      expect(window.location.search).toBe('');
      expect(mockRouterNavigate).toHaveBeenCalledWith('/buy', { replace: true });
    });

    it('ignores and removes a redirect URI an older version left in localStorage', async () => {
      localStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/old');
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ wallet: 'Stored', redirectUri: 'https://app.coinsnap.io/old' }),
      );

      await renderProvider();

      expect(ctx.canClose).toBe(false);
      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.params.redirectUri).toBeUndefined();
      expect(localStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
    });

    it('keeps the redirect URI on a reload in the same session', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/done');
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));

      await renderProvider();

      expect(ctx.canClose).toBe(true);
      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.params.redirectUri).toBe('https://app.coinsnap.io/done');
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBe('https://app.coinsnap.io/done');
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
    });

    it('keeps the redirect URI in the parameters on a reload with other URL parameters in the same session', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/done');
      window.history.pushState({}, '', '/buy?wallet=Partner');

      await renderProvider();

      expect(ctx.params).toMatchObject({ wallet: 'Partner', redirectUri: 'https://app.coinsnap.io/done' });
      expect(ctx.canClose).toBe(true);
      expect(storedQueryParams()).toMatchObject({ wallet: 'Partner' });
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
      expect(localStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
    });

    it('prefers the redirect URI in the URL over the one of the session', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/old');
      window.history.pushState({}, '', '/buy?redirect-uri=https://app.coinsnap.io/new');

      await renderProvider();

      expect(ctx.params.redirectUri).toBe('https://app.coinsnap.io/new');
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBe('https://app.coinsnap.io/new');
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
    });

    it('has no redirect URI in the parameters in a new session', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));

      await renderProvider();

      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.params.redirectUri).toBeUndefined();
      expect(ctx.canClose).toBe(false);
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
    });

    it('keeps the session redirect URI out of the stored parameters on a parameter update', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/done');

      await renderProvider();
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      expect(ctx.params).toMatchObject({ assetIn: 'EUR', redirectUri: 'https://app.coinsnap.io/done' });
      expect(storedQueryParams()).toMatchObject({ assetIn: 'EUR' });
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
    });

    it('accepts an address/signature pair as a session and ignores an unknown blockchain', async () => {
      window.history.pushState({}, '', '/buy?address=addr&signature=sig&blockchain=unknown');

      await renderProvider();

      expect(ctx.hasSession).toBe(true);
      expect(ctx.params.blockchain).toBeUndefined();
      expect(mockReadBalances).toHaveBeenCalledWith(undefined);
    });

    // SEC-084: a launch signature is used for the launch login only, never kept to sign in again.
    it('keeps the launch address and signature nowhere and removes them from the address bar', async () => {
      window.history.pushState({}, '', '/sell?address=addr&signature=sig&pubkey=pk&amount-in=0.1');

      await renderProvider();

      expect(ctx.params).toMatchObject({ address: 'addr', signature: 'sig', pubkey: 'pk' });
      expect(sessionStorage.getItem(LAUNCH_CREDENTIALS_KEY)).toBeNull();
      expect(localStorage.getItem(LAUNCH_CREDENTIALS_KEY)).toBeNull();
      const sessionValues = Array.from({ length: sessionStorage.length }, (_, i) =>
        sessionStorage.getItem(sessionStorage.key(i) as string),
      );
      expect(sessionValues.join('\n')).not.toContain('sig');
      expect(storedQueryParams()).toMatchObject({ amountIn: '0.1' });
      expect(storedQueryParams()).not.toHaveProperty('signature');
      expect(window.location.search).toBe('');
    });

    it('removes the launch credentials an older version kept in this tab', async () => {
      sessionStorage.setItem(LAUNCH_CREDENTIALS_KEY, JSON.stringify({ address: 'addr', signature: 'sig' }));

      await renderProvider();

      expect(sessionStorage.getItem(LAUNCH_CREDENTIALS_KEY)).toBeNull();
    });

    it('falls back to the stored parameters when the URL carries none', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored', blockchains: 'bitcoin' }));

      await renderProvider();

      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.hasSession).toBe(false);
      expect(mockReadBalances).not.toHaveBeenCalled();
      expect(ctx.availableBlockchains).toEqual(['Bitcoin']);
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });

    // pendingInvite off: the device keeps the invite itself, as before the DFX API kept it
    describe('invitation link', () => {
      beforeEach(() => {
        switchInvite({ pendingInvite: false });
      });

      it('sends nothing to the DFX API, keeps the delivery record and removes a stored invite key', async () => {
        switchInvite({ invitation: true });
        localStorage.setItem(DELIVERED_INVITE_KEY, '["Partner"]');
        localStorage.setItem(INVITE_KEY_KEY, KEY);
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();

        expect(mockCall).not.toHaveBeenCalled();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBe('["Partner"]');
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      });

      it('removes a stored invite key while invitation is off', async () => {
        switchInvite({ invitation: false });
        switchInvite({ pendingInvite: true });
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();

        expect(mockCall).not.toHaveBeenCalled();
        expect(ctx.inviteKey).toBeUndefined();
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      });

      it('reads invite from the URL, stores it and strips it from the address bar while switched on', async () => {
        switchInvite({ invitation: true });
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();

        expect(ctx.params.invite).toBe('Partner');
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner' });
        expect(window.location.search).toBe('');
      });

      it('keeps a stored invite on a later visit without parameters while switched on', async () => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));

        await renderProvider();

        expect(ctx.params.invite).toBe('Partner');
      });

      it('keeps a stored invite when a later link brings other parameters but no invite', async () => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));
        window.history.pushState({}, '', '/buy?blockchain=ethereum');

        await renderProvider();

        expect(ctx.params.invite).toBe('Partner');
        expect(ctx.params.wallet).toBeUndefined();
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner', blockchain: 'Ethereum' });
        expect(storedQueryParams()).not.toHaveProperty('wallet');
      });

      it('signs in with a stored invite also when a later link names its own wallet', async () => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
        window.history.pushState({}, '', '/buy?wallet=Other');

        await renderProvider();

        expect(ctx.params.invite).toBe('Partner');
        expect(ctx.params.wallet).toBe('Other');
        expect(walletParam(ctx.params)).toBe('Partner');
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner', wallet: 'Other' });
      });

      it('replaces a stored invite with the one a later link brings', async () => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Old' }));
        window.history.pushState({}, '', '/buy?invite=New');

        await renderProvider();

        expect(ctx.params.invite).toBe('New');
        expect(storedQueryParams()).toMatchObject({ invite: 'New' });
      });

      it.each(['', '%20'])('keeps a stored invite when a later link brings an empty invite (%p)', async (empty) => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
        window.history.pushState({}, '', `/buy?invite=${empty}&wallet=Other`);

        await renderProvider();

        expect(ctx.params.invite).toBe('Partner');
        expect(walletParam(ctx.params)).toBe('Partner');
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner', wallet: 'Other' });
      });

      it('signs in with the wallet of a link whose invite is empty and nothing is stored', async () => {
        switchInvite({ invitation: true });
        window.history.pushState({}, '', '/buy?invite=&wallet=Link');

        await renderProvider();

        expect(ctx.params.invite).toBeUndefined();
        expect(walletParam(ctx.params)).toBe('Link');
        expect(storedQueryParams()).not.toHaveProperty('invite');
      });

      it('reads no invite from the URL, the store or the widget while switched off', async () => {
        switchInvite({ invitation: false });
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');
        const fromUrl = await renderProvider();
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Link');
        expect(storedQueryParams()).not.toHaveProperty('invite');
        fromUrl.unmount();

        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));
        const fromStore = await renderProvider();
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Stored');
        fromStore.unmount();

        await renderProvider({ isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } });
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Widget');
      });

      it('leaves an invite in the address bar while switched off', async () => {
        switchInvite({ invitation: false });
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();

        expect(window.location.search).toBe('?invite=Partner');
        expect(mockRouterNavigate).not.toHaveBeenCalled();
      });

      // SEC-275: the invitation ends at a logout with the rest of the session state
      it('ends the invite at a logout and drops the rest of the session state', async () => {
        switchInvite({ invitation: true });
        mockSession = { ...mockSession, isLoggedIn: true };
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link&mode=partner');
        const result = await renderProvider();
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner' });

        await setLoggedIn(result, false);

        expect(ctx.params).toEqual({});
        expect(storedQueryParams()).toBeUndefined();
        expect(walletParam(ctx.params)).toBeUndefined();
      });

      it.each([42, null, { name: 'Partner' }])('reads no invite a damaged store holds (%p)', async (damaged) => {
        switchInvite({ invitation: true });
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: damaged, wallet: 'Stored' }));

        await renderProvider();

        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Stored');
      });

      it.each([42, null])('keeps no damaged invite through a logout (%p)', async (damaged) => {
        switchInvite({ invitation: true });
        mockSession = { ...mockSession, isLoggedIn: true };
        const result = await renderProvider();
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: damaged }));

        await setLoggedIn(result, false);

        expect(ctx.params).toEqual({});
        expect(storedQueryParams()).toBeUndefined();
      });

      it('keeps no invite through a logout while switched off', async () => {
        switchInvite({ invitation: false });
        mockSession = { ...mockSession, isLoggedIn: true };
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
        const result = await renderProvider();

        await setLoggedIn(result, false);

        expect(ctx.params).toEqual({});
        expect(storedQueryParams()).toBeUndefined();
      });

      // SEC-275: the widget keeps its other attributes, but its invitation ended with the logout
      it('gives a widget its attributes back after a logout without its invite in both positions', async () => {
        const options = { isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } };
        mockSession = { ...mockSession, isLoggedIn: true };

        switchInvite({ invitation: true });
        const switchedOnWidget = await renderProvider(options);
        expect(ctx.params).toEqual({ invite: 'Partner', wallet: 'Widget' });
        await setLoggedIn(switchedOnWidget, false, options);
        expect(ctx.params).toEqual({ wallet: 'Widget' });
        switchedOnWidget.unmount();
        localStorage.clear();

        mockSession = { ...mockSession, isLoggedIn: true };
        switchInvite({ invitation: false });
        const switchedOffWidget = await renderProvider(options);
        await setLoggedIn(switchedOffWidget, false, options);
        expect(ctx.params).toEqual({ wallet: 'Widget' });
      });

      // SEC-076: the host page's storage may hold the invite of an earlier standalone visit or another widget
      it('gives a widget no invite of the host page storage after a logout', async () => {
        switchInvite({ invitation: true });
        const options = { isWidget: true, params: { wallet: 'Widget' } };
        mockSession = { ...mockSession, isLoggedIn: true };
        const result = await renderProvider(options);
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'HostPage' }));

        await setLoggedIn(result, false, options);

        expect(ctx.params).toEqual({ wallet: 'Widget' });
        expect(storedQueryParams()).toBeUndefined();
      });
    });

    // pendingInvite on (with invitation): the DFX API keeps the invite, the device only its key
    describe('pending invitation on the DFX API', () => {
      beforeEach(() => {
        mockCall.mockReset();
        switchInvite({ invitation: true, pendingInvite: true });
      });

      async function settle() {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      function answer({ key = KEY, status = 'Pending' }: { key?: string; status?: string } = {}) {
        mockCall.mockImplementation(({ method }: { method: string }) =>
          Promise.resolve(method === 'POST' ? { key, expires: '2026-12-19T00:00:00.000Z' } : { status }),
        );
      }

      it('sends the invite of the link to the DFX API and keeps only its key on the device', async () => {
        answer();
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');

        await renderProvider();
        await settle();

        expect(mockCall).toHaveBeenCalledTimes(1);
        expect(mockCall).toHaveBeenCalledWith({
          url: 'auth/invite',
          method: 'POST',
          data: { invite: 'Partner' },
          token: false,
        });
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(ctx.inviteKey).toBe(KEY);
        expect(ctx.invitePending).toBe(true);
        // the invite of this visit stays in memory only
        expect(ctx.params.invite).toBe('Partner');
        expect(storedQueryParams()).toEqual({ wallet: 'Link' });
        expect(window.location.search).toBe('');
      });

      it('keeps the invite out of the store on a parameter update', async () => {
        answer();
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();
        await settle();
        act(() => ctx.setParams({ assetIn: 'EUR' }));

        expect(ctx.params).toMatchObject({ invite: 'Partner', assetIn: 'EUR' });
        expect(storedQueryParams()).toEqual({ assetIn: 'EUR' });
      });

      it('restores the other stored parameters for a link that brings only an invite', async () => {
        answer();
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();
        await settle();

        expect(ctx.params).toMatchObject({ invite: 'Partner', wallet: 'Stored' });
        expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      });

      it('removes the delivery record and a stored invite at the start and keeps the other parameters', async () => {
        localStorage.setItem(DELIVERED_INVITE_KEY, '["Partner"]');
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));

        await renderProvider();

        expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBeNull();
        expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Stored');
        expect(mockCall).not.toHaveBeenCalled();
      });

      it('removes stored parameters that held only an invite', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));

        await renderProvider();

        expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBeNull();
        expect(ctx.params.invite).toBeUndefined();
      });

      it('keeps the key through a reload while the DFX API reports its invite as pending', async () => {
        answer({ status: 'Pending' });
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();
        await settle();

        expect(mockCall).toHaveBeenCalledWith({ url: `auth/invite?key=${KEY}`, method: 'GET', token: false });
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(ctx.inviteKey).toBe(KEY);
        expect(ctx.invitePending).toBe(true);
        expect(ctx.params.invite).toBeUndefined();
      });

      it.each(['Redeemed', 'Expired'])('deletes a key whose invite is %s', async (status) => {
        answer({ status });
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
      });

      it('deletes a key the DFX API does not know (404)', async () => {
        mockCall.mockRejectedValue({ statusCode: 404 });
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
      });

      it.each([{ statusCode: 500 }, undefined])('keeps the key when the status cannot be read (%p)', async (error) => {
        mockCall.mockRejectedValue(error);
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(ctx.inviteKey).toBe(KEY);
        expect(ctx.invitePending).toBe(false);
      });

      it('removes a stored value that is no key without asking the DFX API', async () => {
        localStorage.setItem(INVITE_KEY_KEY, 'Partner');

        await renderProvider();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(mockCall).not.toHaveBeenCalled();
      });

      it.each(['Pending', 'Expired'])(
        'replaces the key of an earlier link with the one of a newer link (earlier invite %s)',
        async (status) => {
          answer({ key: NEW_KEY, status });
          localStorage.setItem(INVITE_KEY_KEY, KEY);
          window.history.pushState({}, '', '/buy?invite=New');

          await renderProvider();
          await settle();

          expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(NEW_KEY);
          expect(ctx.inviteKey).toBe(NEW_KEY);
          expect(ctx.invitePending).toBe(true);
        },
      );

      it('keeps nothing when the DFX API refuses the invite', async () => {
        mockCall.mockRejectedValue({ statusCode: 400 });
        window.history.pushState({}, '', '/buy?invite=Unknown');

        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        expect(storedQueryParams()).toBeUndefined();
      });

      it('keeps no answer that is no key', async () => {
        answer({ key: 'not a key' });
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
      });

      it('sends an empty invite nowhere', async () => {
        window.history.pushState({}, '', '/buy?invite=%20&wallet=Link');

        await renderProvider();
        await settle();

        expect(mockCall).not.toHaveBeenCalled();
        expect(ctx.params.invite).toBeUndefined();
      });

      // SEC-275: a logout ends the pending invitation; the next account that signs in on this device carries no key
      it('deletes the key at a logout and drops the invite of the visit', async () => {
        answer();
        mockSession = { ...mockSession, isLoggedIn: true };
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');
        const result = await renderProvider();
        await settle();
        expect(ctx.inviteKey).toBe(KEY);

        await setLoggedIn(result, false);

        expect(ctx.params).toEqual({});
        expect(storedQueryParams()).toBeUndefined();
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
      });

      it('deletes the key once a sign-in carried it, and only that key', async () => {
        answer();
        window.history.pushState({}, '', '/buy?invite=Partner');
        await renderProvider();
        await settle();

        act(() => ctx.inviteRedeemed(NEW_KEY));
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(ctx.inviteKey).toBe(KEY);

        act(() => ctx.inviteRedeemed(KEY));
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
      });

      it('gives a widget the key of its own invite in memory only and reads none of the host page', async () => {
        answer();
        localStorage.setItem(INVITE_KEY_KEY, NEW_KEY);
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'HostPage' }));

        await renderProvider({ isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } });
        await settle();

        expect(mockCall).toHaveBeenCalledTimes(1);
        expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', data: { invite: 'Partner' } }));
        expect(ctx.inviteKey).toBe(KEY);
        expect(ctx.invitePending).toBe(true);
        expect(ctx.params).toEqual({ invite: 'Partner', wallet: 'Widget' });
        // the host page's storage is left as it is
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(NEW_KEY);
        expect(storedQueryParams()).toEqual({ invite: 'HostPage' });

        act(() => ctx.inviteRedeemed(KEY));
        expect(ctx.inviteKey).toBeUndefined();
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(NEW_KEY);
      });

      // Review 2 of #1933: a sign-in that starts before the DFX API answered the registration waits for its key
      it('gives a sign-in started before the key answered the key once the registration answers', async () => {
        let answerRegistration: (answer: { key: string; expires: string }) => void = () => undefined;
        mockCall.mockReturnValue(new Promise((resolve) => (answerRegistration = resolve)));
        window.history.pushState({}, '', '/buy?invite=Partner&address=addr&signature=sig');

        await renderProvider();
        expect(ctx.isInitialized).toBe(true);
        expect(ctx.inviteKey).toBeUndefined();

        let signInKey: string | undefined = 'not answered';
        const keyForSignIn = ctx.inviteKeyForSignIn().then((key) => (signInKey = key));
        await settle();
        expect(signInKey).toBe('not answered');

        await act(async () => {
          answerRegistration({ key: KEY, expires: '2026-12-19T00:00:00.000Z' });
          await keyForSignIn;
        });

        expect(signInKey).toBe(KEY);
        expect(ctx.inviteKey).toBe(KEY);
      });

      it('lets a sign-in go on with the key kept before when the registration fails', async () => {
        mockCall.mockImplementation(({ method }: { method: string }) =>
          method === 'POST' ? Promise.reject({ statusCode: 400 }) : Promise.resolve({ status: 'Pending' }),
        );
        localStorage.setItem(INVITE_KEY_KEY, KEY);
        window.history.pushState({}, '', '/buy?invite=Unknown');

        await renderProvider();
        let signInKey: string | undefined;
        await act(async () => {
          signInKey = await ctx.inviteKeyForSignIn();
        });

        expect(signInKey).toBe(KEY);
      });

      it('gives a sign-in without a registration the current key at once, and none after it was redeemed', async () => {
        answer();
        localStorage.setItem(INVITE_KEY_KEY, KEY);

        await renderProvider();
        await settle();
        await expect(ctx.inviteKeyForSignIn()).resolves.toBe(KEY);

        act(() => ctx.inviteRedeemed(KEY));
        await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
      });

      it('sends the invite of a widget only once when its parameters are read again', async () => {
        answer();
        const options = { isWidget: true, params: { invite: 'Partner' } };
        const result = await renderProvider(options);
        await settle();

        // the session starts again, so the parameters are read again
        mockSession = { ...mockSession, isInitialized: false };
        await act(async () => {
          result.rerender(provider(options));
        });
        mockSession = { ...mockSession, isInitialized: true };
        await act(async () => {
          result.rerender(provider(options));
        });
        await settle();

        expect(ctx.params.invite).toBe('Partner');
        expect(mockCall).toHaveBeenCalledTimes(1);
      });

      it('is effective only together with invitation', async () => {
        switchInvite({ invitation: false });
        localStorage.setItem(INVITE_KEY_KEY, KEY);
        localStorage.setItem(DELIVERED_INVITE_KEY, '["Partner"]');
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();
        await settle();

        expect(mockCall).not.toHaveBeenCalled();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        expect(ctx.params.invite).toBeUndefined();
        expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBe('["Partner"]');
      });
    });

    // The switches come from the DFX API (GET auth/invite/config), once per page load; init waits for them on a start
    // with an invitation (below, 'the wait for the switches'), and while
    // they are unknown both count as off and nothing the device keeps of an invitation is deleted, until a change of the
    // DFX session ends it (SEC-275).
    describe('switches of the DFX API', () => {
      const CONFIG = { url: 'auth/invite/config', method: 'GET', token: false };

      beforeEach(() => {
        mockCall.mockReset();
        setInviteSwitches(undefined);
      });

      function answerConfig(config: () => Promise<unknown>) {
        mockCall.mockImplementation(({ url }: { url: string }) =>
          url === CONFIG.url ? config() : Promise.reject({ statusCode: 500 }),
        );
      }

      it('asks the DFX API once and follows its answer', async () => {
        answerConfig(() => Promise.resolve({ invitation: true, pendingInvite: false }));
        window.history.pushState({}, '', '/buy?invite=Partner');

        const result = await renderProvider();
        result.unmount();
        await renderProvider();

        expect(mockCall).toHaveBeenCalledTimes(1);
        expect(mockCall).toHaveBeenCalledWith(CONFIG);
        expect(ctx.isInitialized).toBe(true);
        expect(storedQueryParams()).toEqual({ invite: 'Partner' });
      });

      it('initialises only once the DFX API has answered', async () => {
        let answer: (value: unknown) => void = () => undefined;
        const pending = new Promise((resolve) => (answer = resolve));
        answerConfig(() => pending);
        window.history.pushState({}, '', '/buy?invite=Partner');

        await renderProvider();
        expect(ctx.isInitialized).toBe(false);
        expect(window.location.search).toBe('?invite=Partner');

        await act(async () => answer({ invitation: true, pendingInvite: false }));

        expect(ctx.isInitialized).toBe(true);
        expect(ctx.params.invite).toBe('Partner');
        expect(window.location.search).toBe('');
      });

      it.each([
        ['a failed request', () => Promise.reject({ statusCode: 404 })],
        ['an answer without the switches', () => Promise.resolve({ invitation: 'yes' })],
      ])('counts both as off and deletes nothing after %s', async (_, config) => {
        answerConfig(config);
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));
        localStorage.setItem(INVITE_KEY_KEY, KEY);
        localStorage.setItem(DELIVERED_INVITE_KEY, '["Partner"]');
        mockSession = { ...mockSession, isLoggedIn: true };
        window.history.pushState({}, '', '/buy?invite=Other&blockchain=ethereum');

        const result = await renderProvider();

        expect(ctx.isInitialized).toBe(true);
        expect(mockCall).toHaveBeenCalledTimes(1);
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        expect(window.location.search).toBe('?invite=Other');
        expect(storedQueryParams()).toEqual({ invite: 'Partner', blockchain: 'Ethereum' });

        act(() => ctx.setParams({ assetIn: 'EUR' }));
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner', assetIn: 'EUR' });
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBe('["Partner"]');

        // SEC-275: a logout is no unknown answer; it ends the invitation and its key whatever the switches say
        await setLoggedIn(result, false);
        expect(ctx.params).toEqual({});
        expect(storedQueryParams()).toBeUndefined();
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBe('["Partner"]');
      });

      it('initialises without the switches after the timeout and ignores a later answer', async () => {
        jest.useFakeTimers();
        try {
          let answer: (value: unknown) => void = () => undefined;
          const pending = new Promise((resolve) => (answer = resolve));
          answerConfig(() => pending);
          window.history.pushState({}, '', '/buy?invite=Partner');

          await renderProvider();
          expect(ctx.isInitialized).toBe(false);

          await act(async () => {
            jest.advanceTimersByTime(INVITE_SWITCHES_TIMEOUT_MS);
          });
          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.invite).toBeUndefined();

          await act(async () => answer({ invitation: true, pendingInvite: true }));
          expect(inviteSwitchesKnown()).toBe(false);
          expect(ctx.params.invite).toBeUndefined();
          expect(mockCall).toHaveBeenCalledTimes(1);
        } finally {
          jest.useRealTimers();
        }
      });

      // While init waits for the switches (a start with an invitation; here the key an earlier visit kept), a screen of
      // the opened page may already clear parameters it has taken: the KYC screen its `address`, the support issue
      // every parameter of its link. Init still reads them as this page load's own (the address as the page load opened
      // it), and nothing a screen cleared comes back into the address bar. Before, a KYC link whose session belongs to
      // another wallet lost its `address` and showed the KYC flow instead of the wallet mismatch.
      describe('a screen that clears parameters before the switches settle', () => {
        const TOKEN = 'header.payload.signature';
        const ADDRESS = '0x2222222222222222222222222222222222222222';

        // late answer, failed request and no answer at all (the timeout)
        const settles: [string, (answer: (value: unknown) => void, fail: (reason: unknown) => void) => void][] = [
          ['a late answer', (answer) => answer({ invitation: false, pendingInvite: false })],
          ['a failed request', (_, fail) => fail({ statusCode: 503 })],
          ['no answer', () => jest.advanceTimersByTime(INVITE_SWITCHES_TIMEOUT_MS)],
        ];

        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        async function renderWaiting(path: string) {
          let answer: (value: unknown) => void = () => undefined;
          let fail: (reason: unknown) => void = () => undefined;
          const pending = new Promise((resolve, reject) => {
            answer = resolve;
            fail = reject;
          });
          answerConfig(() => pending);
          localStorage.setItem(INVITE_KEY_KEY, KEY);
          window.history.pushState({}, '', path);
          const result = await renderProvider({ pathname: path.split('?')[0] });
          expect(ctx.isInitialized).toBe(false);
          return { result, answer, fail };
        }

        it.each(settles)('keeps the address the KYC screen cleared, after %s', async (_, settle) => {
          const { answer, fail } = await renderWaiting(
            `/kyc?session=${TOKEN}&address=${ADDRESS}&client=Aktionariat&wallet=RealUnit&code=handbook`,
          );
          // the KYC screen took the address and cleared it (kyc.screen.tsx)
          window.history.replaceState({}, '', `/kyc?session=${TOKEN}&client=Aktionariat&wallet=RealUnit&code=handbook`);

          await act(async () => settle(answer, fail));

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.address).toBe(ADDRESS);
          expect(ctx.params.session).toBe(TOKEN);
          expect(ctx.params.wallet).toBe('RealUnit');
          expect(ctx.hasSession).toBe(true);
          // the address stays cleared, and init still takes the session and the wallet out of the address bar
          expect(window.location.search).toBe('?client=Aktionariat&code=handbook');
          // a launch credential is never stored (SEC-084)
          expect(storedQueryParams()).toEqual({ wallet: 'RealUnit' });
        });

        it.each(settles)(
          'reads the link of a support issue that cleared every parameter, after %s',
          async (_, settle) => {
            const { answer, fail } = await renderWaiting(
              `/support/issue?session=${TOKEN}&tx=42&wallet=Partner&lang=de`,
            );
            // the support issue screen latched its parameters and cleared all of them (support-issue.screen.tsx)
            window.history.replaceState({}, '', '/support/issue');

            await act(async () => settle(answer, fail));

            expect(ctx.isInitialized).toBe(true);
            expect(ctx.params.session).toBe(TOKEN);
            expect(ctx.params.wallet).toBe('Partner');
            expect(ctx.params.lang).toBe('de');
            expect(ctx.hasSession).toBe(true);
            // nothing the screen cleared comes back into the address bar
            expect(window.location.search).toBe('');
            expect(mockRouterNavigate).not.toHaveBeenCalled();
          },
        );

        // SEC-075/084: the address of the opened page is read once; a later init (here after a logout and a new
        // start of the session) reads the address bar as it is then and brings back no session or credential
        it('reads the opened address only for the first init', async () => {
          const { result, answer } = await renderWaiting(`/kyc?session=${TOKEN}&address=${ADDRESS}`);
          await act(async () => answer({ invitation: false, pendingInvite: false }));
          expect(ctx.params.session).toBe(TOKEN);
          expect(window.location.search).toBe('');

          mockSession = { ...mockSession, isLoggedIn: true };
          await act(async () => {
            result.rerender(provider({ pathname: '/kyc' }));
          });
          await setLoggedIn(result, false, { pathname: '/kyc' });
          expect(ctx.params).toEqual({});

          mockSession = { ...mockSession, isInitialized: false };
          await act(async () => {
            result.rerender(provider({ pathname: '/kyc' }));
          });
          mockSession = { ...mockSession, isInitialized: true };
          await act(async () => {
            result.rerender(provider({ pathname: '/kyc' }));
          });

          expect(ctx.params.session).toBeUndefined();
          expect(ctx.params.address).toBeUndefined();
          expect(ctx.hasSession).toBe(false);
        });
      });

      // Init waits for the switches only on a start with an invitation: an `invite` in the opened address or the widget's
      // attributes, the key of a pending invite or an `invite` an earlier visit kept on the device. Every other start
      // initialises at once, as before the app followed the switches, and takes them when they arrive.
      describe('the wait for the switches', () => {
        const TOKEN = 'header.payload.signature';
        const ADDRESS = '0x2222222222222222222222222222222222222222';
        let answer: (value: unknown) => void = () => undefined;

        beforeEach(() => {
          jest.useFakeTimers();
          answerConfig(() => new Promise((resolve) => (answer = resolve)));
        });
        afterEach(() => jest.useRealTimers());

        async function advanceToTimeout() {
          await act(async () => {
            jest.advanceTimersByTime(INVITE_SWITCHES_TIMEOUT_MS - 1);
          });
          expect(ctx.isInitialized).toBe(false);
          await act(async () => {
            jest.advanceTimersByTime(1);
          });
        }

        // a KYC link whose session belongs to another wallet: the KYC screen shows the mismatch with the `address`
        it('initialises a KYC link without an invitation at once, also when the DFX API never answers', async () => {
          window.history.pushState(
            {},
            '',
            `/kyc?session=${TOKEN}&address=${ADDRESS}&client=Aktionariat&wallet=RealUnit&code=handbook`,
          );

          await renderProvider({ pathname: '/kyc' });

          expect(mockCall).toHaveBeenCalledWith(CONFIG);
          expect(inviteSwitchesKnown()).toBe(false);
          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.address).toBe(ADDRESS);
          expect(ctx.params.session).toBe(TOKEN);
          expect(ctx.params.wallet).toBe('RealUnit');
          expect(ctx.hasSession).toBe(true);
          expect(window.location.search).toBe('?client=Aktionariat&code=handbook');
          // a launch credential is never stored (SEC-084)
          expect(storedQueryParams()).toEqual({ wallet: 'RealUnit' });
        });

        it('initialises a support link without an invitation at once', async () => {
          window.history.pushState({}, '', `/support/issue?session=${TOKEN}&tx=42&wallet=Partner&lang=de`);

          await renderProvider({ pathname: '/support/issue' });

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.session).toBe(TOKEN);
          expect(ctx.params.wallet).toBe('Partner');
          expect(ctx.params.lang).toBe('de');
          expect(ctx.hasSession).toBe(true);
        });

        it('initialises a widget without an invitation at once', async () => {
          await renderProvider({ isWidget: true, params: { wallet: 'Widget' } });

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params).toEqual({ wallet: 'Widget' });
        });

        it.each([
          ['an invite in the opened address', () => window.history.pushState({}, '', '/buy?invite=Partner')],
          ['an empty invite in the opened address', () => window.history.pushState({}, '', '/buy?invite=')],
          ['the key of a pending invite an earlier visit kept', () => localStorage.setItem(INVITE_KEY_KEY, KEY)],
          [
            'an invite an earlier visit stored',
            () => localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' })),
          ],
        ])('waits with %s until the switches arrive', async (_, start) => {
          start();
          await renderProvider();
          expect(ctx.isInitialized).toBe(false);

          await act(async () => answer({ invitation: true, pendingInvite: false }));

          expect(ctx.isInitialized).toBe(true);
        });

        it.each([
          ['an invite in the opened address', () => window.history.pushState({}, '', '/buy?invite=Partner')],
          ['the key of a pending invite an earlier visit kept', () => localStorage.setItem(INVITE_KEY_KEY, KEY)],
          [
            'an invite an earlier visit stored',
            () => localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' })),
          ],
        ])('waits with %s at most until the timeout', async (_, start) => {
          start();
          await renderProvider();

          await advanceToTimeout();

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.invite).toBeUndefined();
        });

        it('waits for a widget with an invitation', async () => {
          await renderProvider({ isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } });
          expect(ctx.isInitialized).toBe(false);

          await advanceToTimeout();

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params).toEqual({ wallet: 'Widget' });
        });

        // the switches that arrive after init are taken: what the device kept of an invitation is cleaned with them, as
        // on a start that waited, and nothing init loaded changes, since the address brought nothing they decide on
        it.each([
          [{ invitation: true, pendingInvite: true }, null],
          [{ invitation: true, pendingInvite: false }, '["Partner"]'],
          [{ invitation: false, pendingInvite: false }, '["Partner"]'],
        ])('takes the switches %j that arrive after init', async (switches, delivered) => {
          localStorage.setItem(DELIVERED_INVITE_KEY, '["Partner"]');
          window.history.pushState({}, '', '/buy?wallet=Link&asset-out=ETH');
          await renderProvider();
          expect(ctx.isInitialized).toBe(true);
          const initialised = { ...ctx.params };

          await act(async () => answer(switches));

          expect(inviteSwitchesKnown()).toBe(true);
          expect(ctx.params).toEqual(initialised);
          expect(storedQueryParams()).toEqual({ wallet: 'Link', assetOut: 'ETH' });
          expect(localStorage.getItem(DELIVERED_INVITE_KEY)).toBe(delivered);
          expect(ctx.inviteKey).toBeUndefined();
          expect(ctx.signInParams(true).invite).toBeUndefined();
        });

        // The stored parameters were cleaned and taken for a restore on mount, before init: switches that arrive later
        // do not take them again, so a change of the account drops only what an earlier visit stored (SEC-075), never
        // what this visit set meanwhile.
        it('restores only what an earlier visit stored when the switches arrive after init', async () => {
          localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));
          const result = await renderProvider();
          expect(ctx.params.wallet).toBe('Stored');

          act(() => ctx.setParams({ assetIn: 'EUR' }));
          await act(async () => answer({ invitation: true, pendingInvite: true }));

          mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 1 } };
          await act(async () => {
            result.rerender(provider());
          });
          expect(ctx.params.wallet).toBeUndefined();
          expect(ctx.params.assetIn).toBe('EUR');
        });

        // A start that does not wait reads the address bar as init finds it, as before the app followed the switches;
        // only the first init of a start that waits reads the address as the page load opened it.
        it('reads the address bar as init finds it when the start does not wait', async () => {
          mockSession = { ...mockSession, isInitialized: false };
          window.history.pushState({}, '', `/kyc?address=${ADDRESS}&wallet=RealUnit`);
          const result = await renderProvider({ pathname: '/kyc' });
          window.history.replaceState({}, '', '/kyc?wallet=RealUnit');

          mockSession = { ...mockSession, isInitialized: true };
          await act(async () => {
            result.rerender(provider({ pathname: '/kyc' }));
          });

          expect(ctx.isInitialized).toBe(true);
          expect(ctx.params.wallet).toBe('RealUnit');
          expect(ctx.params.address).toBeUndefined();
        });

        // A key another tab stores after this start counts as on a start that waited: once the switches say the DFX
        // API keeps the invite and the API reports it as pending; with pending invites off it is removed.
        it.each([
          [{ invitation: true, pendingInvite: true }, KEY, true],
          [{ invitation: true, pendingInvite: false }, undefined, false],
        ])('checks a key stored after the start with the switches %j', async (switches, inviteKey, pending) => {
          await renderProvider();
          expect(ctx.isInitialized).toBe(true);
          localStorage.setItem(INVITE_KEY_KEY, KEY);
          mockCall.mockImplementation(({ url }: { url: string }) =>
            url === CONFIG.url ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ status: 'Pending' }),
          );

          await act(async () => answer(switches));

          expect(ctx.inviteKey).toBe(inviteKey);
          expect(ctx.invitePending).toBe(pending);
          expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(inviteKey ?? null);
        });

        // An invitation that reaches the page after the start without a reload (an in-app navigation to a link with an
        // invite) is not read: init ran once, as it did before the app followed the switches.
        it('reads no invite of an address the app navigates to after init', async () => {
          await renderProvider();
          expect(ctx.isInitialized).toBe(true);

          window.history.pushState({}, '', '/buy?invite=Partner');
          await act(async () => answer({ invitation: true, pendingInvite: false }));

          expect(ctx.params.invite).toBeUndefined();
          expect(ctx.signInParams(true).invite).toBeUndefined();
          expect(ctx.signInParams(false).invite).toBeUndefined();
          expect(storedQueryParams()).toBeUndefined();
        });
      });

      // SEC-275: a change to another identity before the switches settle ended this page load's own invitation; the
      // settled switches do not bring it back: not into the parameters, the store or any sign-in
      it('keeps an invitation ended before the switches settle ended', async () => {
        let answer: (value: unknown) => void = () => undefined;
        answerConfig(() => new Promise((resolve) => (answer = resolve)));
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');
        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 1 } };
        const result = await renderProvider();

        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 2 } };
        await act(async () => {
          result.rerender(provider());
        });
        await act(async () => answer({ invitation: true, pendingInvite: false }));

        expect(ctx.isInitialized).toBe(true);
        expect(ctx.params.invite).toBeUndefined();
        expect(storedQueryParams()?.invite).toBeUndefined();
        expect(ctx.signInParams(false).invite).toBeUndefined();
        expect(ctx.signInParams(true).invite).toBeUndefined();
        // the rest of the link still applies
        expect(ctx.params.wallet).toBe('Link');
      });

      // SEC-275: a logout while init waits for the switches ends the link's invitation for what init loads, as if init
      // had run first and the logout had cleared it; only a sign-in that replaces the session still sends it
      it('loads no invitation of the link after a logout during the wait', async () => {
        let answer: (value: unknown) => void = () => undefined;
        mockCall.mockImplementation(({ url }: { url: string }) =>
          url === CONFIG.url ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ key: NEW_KEY }),
        );
        window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');
        mockSession = { ...mockSession, isLoggedIn: true };
        const result = await renderProvider();
        expect(ctx.isInitialized).toBe(false);

        await setLoggedIn(result, false);
        await act(async () => answer({ invitation: true, pendingInvite: true }));

        expect(ctx.isInitialized).toBe(true);
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Link');
        expect(storedQueryParams()?.invite).toBeUndefined();
        expect(ctx.signInParams(false).invite).toBeUndefined();
        expect(mockCall).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'auth/invite' }));
        expect(ctx.signInParams(true).invite).toBe('Partner');
        expect(window.location.search).toBe('');
      });

      // SEC-275: a change of the identity after init ends a widget's invitation for good: a later init (a new start of
      // the session) does not load it from the widget's attributes again
      it('loads no ended widget invitation in a later init', async () => {
        answerConfig(() => Promise.resolve({ invitation: true, pendingInvite: false }));
        const options = { isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } };
        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 1 } };
        const result = await renderProvider(options);
        expect(ctx.params.invite).toBe('Partner');

        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 2 } };
        await act(async () => {
          result.rerender(provider(options));
        });
        mockSession = { ...mockSession, isInitialized: false };
        await act(async () => {
          result.rerender(provider(options));
        });
        mockSession = { ...mockSession, isInitialized: true };
        await act(async () => {
          result.rerender(provider(options));
        });

        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBe('Widget');
      });

      // A key an earlier visit kept is checked once the switches settle; when this visit's own invitation has a new key
      // by the time the DFX API answers for the old one, that answer changes nothing of the new key.
      it.each(['Pending', 'Redeemed'])(
        'keeps the new key of this visit when the old key turns out %s later',
        async (answered) => {
          let status: (value: unknown) => void = () => undefined;
          mockCall.mockImplementation(({ url }: { url: string }) => {
            if (url === CONFIG.url) return Promise.resolve({ invitation: true, pendingInvite: true });
            if (url === 'auth/invite') return Promise.resolve({ key: NEW_KEY });
            return new Promise((resolve) => (status = resolve));
          });
          localStorage.setItem(INVITE_KEY_KEY, KEY);
          window.history.pushState({}, '', '/buy?invite=Partner');

          await renderProvider();
          expect(ctx.inviteKey).toBe(NEW_KEY);

          await act(async () => status({ status: answered }));

          expect(ctx.inviteKey).toBe(NEW_KEY);
          expect(ctx.invitePending).toBe(true);
          expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(NEW_KEY);
          await expect(ctx.inviteKeyForSignIn()).resolves.toBe(NEW_KEY);
        },
      );

      // SEC-275: a change of the account is no unknown answer; the invitation ends with it whatever the switches say
      it('ends a stored invite at a change of the account also while the switches are unknown', async () => {
        answerConfig(() => Promise.reject({ statusCode: 503 }));
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));
        localStorage.setItem(INVITE_KEY_KEY, KEY);
        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 1 } };
        const result = await renderProvider();
        expect(storedQueryParams()).toEqual({ invite: 'Partner', wallet: 'Stored' });
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);

        mockAuth = { isInitialized: true, isLoggedIn: true, session: { account: 2 } };
        await act(async () => {
          result.rerender(provider());
        });

        expect(storedQueryParams()).toBeUndefined();
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.params.invite).toBeUndefined();
        expect(ctx.params.wallet).toBeUndefined();
      });

      it('keeps a stored invite for a trade reset while the switches are unknown', async () => {
        answerConfig(() => Promise.reject({ statusCode: 503 }));
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
        window.history.pushState({}, '', `/sell?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`);

        await renderProvider({ pathname: '/sell' });

        expect(ctx.params.invite).toBeUndefined();
        expect(storedQueryParams()).toMatchObject({ invite: 'Partner' });
      });

      it('gives a widget nothing of the host page storage while the switches are unknown', async () => {
        answerConfig(() => Promise.reject({ statusCode: 503 }));
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'HostPage' }));
        const options = { isWidget: true, params: { invite: 'Partner', wallet: 'Widget' } };
        mockSession = { ...mockSession, isLoggedIn: true };
        const result = await renderProvider(options);

        await setLoggedIn(result, false, options);

        expect(ctx.params).toEqual({ wallet: 'Widget' });
      });
    });

    describe('the lang link parameter', () => {
      const switchedOn = FeatureFlags.languageFromAccount;

      afterEach(() => {
        FeatureFlags.languageFromAccount = switchedOn;
      });

      it('applies lang to its visit only and neither stores nor restores it while languageFromAccount is on', async () => {
        FeatureFlags.languageFromAccount = true;
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Partner', lang: 'de' }));
        window.history.pushState({}, '', '/buy?lang=fr&refcode=url-ref');

        const first = await renderProvider();

        expect(ctx.params).toMatchObject({ lang: 'fr', refcode: 'url-ref' });
        expect(storedQueryParams()).toEqual({ refcode: 'url-ref' });
        expect(window.location.search).toBe('');

        first.unmount();
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Partner', lang: 'de' }));
        window.history.pushState({}, '', '/buy');
        await renderProvider();

        expect(ctx.params.wallet).toBe('Partner');
        expect(ctx.params.lang).toBeUndefined();
        expect(storedQueryParams()).toEqual({ wallet: 'Partner' });
      });

      it('stores lang and restores it on a later visit while languageFromAccount is off', async () => {
        FeatureFlags.languageFromAccount = false;
        window.history.pushState({}, '', '/buy?lang=fr&refcode=url-ref');

        const first = await renderProvider();

        expect(storedQueryParams()).toMatchObject({ lang: 'fr', refcode: 'url-ref' });

        first.unmount();
        window.history.pushState({}, '', '/buy');
        await renderProvider();

        expect(ctx.params.lang).toBe('fr');
      });
    });

    it('consumes a cross-trade marker once, preserves unrelated state and persists the sanitized params', async () => {
      // the stored lang outlives the marker only while languageFromAccount is off (see the lang link parameter above)
      const languageFromAccount = FeatureFlags.languageFromAccount;
      FeatureFlags.languageFromAccount = false;
      try {
        await consumesCrossTradeMarker();
      } finally {
        FeatureFlags.languageFromAccount = languageFromAccount;
      }
    });

    async function consumesCrossTradeMarker() {
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({
          wallet: 'Partner',
          mode: 'partner',
          lang: 'de',
          refcode: 'stored-ref',
          redirectUri: 'https://partner.example/legacy',
          blockchain: 'Ethereum',
          amountIn: '200',
          amountOut: '0.07',
          assets: 'ETH,USDC',
          assetIn: 'CHF',
          assetOut: 'ETH',
          paymentMethod: 'Bank',
          bankAccount: 'stored-account',
          externalTransactionId: 'old-order',
          personalIban: 'legacy',
        }),
      );
      window.history.pushState(
        {},
        '',
        `/sell?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}&flags=compact&refcode=url-ref&feature=trade-tabs`,
      );

      const first = await renderProvider({ pathname: '/sell' });

      expect(ctx.params).toMatchObject({
        wallet: 'Partner',
        mode: 'partner',
        lang: 'de',
        flags: 'compact',
        refcode: 'url-ref',
      });
      for (const key of Object.keys(TRADE_RESET.appParams) as (keyof AppParams)[]) {
        expect(ctx.params[key]).toBeUndefined();
        expect(storedQueryParams()).not.toHaveProperty(key);
      }
      expect(storedQueryParams()).toMatchObject({
        wallet: 'Partner',
        mode: 'partner',
        lang: 'de',
        flags: 'compact',
        refcode: 'url-ref',
      });
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
      expect(window.location.search).toBe('?feature=trade-tabs');
      expect(mockRouterNavigate).toHaveBeenLastCalledWith('/sell?feature=trade-tabs', { replace: true });

      first.unmount();
      mockRouterNavigate.mockClear();
      window.history.pushState({}, '', '/sell');
      await renderProvider({ pathname: '/sell' });

      expect(ctx.params).toMatchObject({
        wallet: 'Partner',
        mode: 'partner',
        lang: 'de',
        flags: 'compact',
        refcode: 'url-ref',
      });
      for (const key of Object.keys(TRADE_RESET.appParams) as (keyof AppParams)[]) {
        expect(ctx.params[key]).toBeUndefined();
      }
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    }

    it('does not consume the marker outside a standalone trade entry', async () => {
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' }),
      );
      window.history.pushState({}, '', `/?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`);

      await renderProvider({ pathname: '/' });

      expect(ctx.params).toMatchObject({ wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' });
      expect(storedQueryParams()).toMatchObject({ amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' });
      expect(window.location.search).toBe('');
    });

    it('consumes a marked standalone trade entry without previously stored params', async () => {
      window.history.pushState({}, '', `/swap?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`);

      await renderProvider({ pathname: '/swap' });

      for (const key of Object.keys(TRADE_RESET.appParams) as (keyof AppParams)[]) {
        expect(ctx.params[key]).toBeUndefined();
        expect(storedQueryParams()).not.toHaveProperty(key);
      }
      expect(window.location.search).toBe('');
      expect(mockRouterNavigate).toHaveBeenCalledWith('/swap', { replace: true });
    });

    it('leaves stored trade params intact on an ordinary unmarked trade launch', async () => {
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' }),
      );
      window.history.pushState({}, '', '/sell');

      await renderProvider({ pathname: '/sell' });

      expect(ctx.params).toMatchObject({ wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' });
      expect(storedQueryParams()).toMatchObject({ amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' });
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });

    it('starts without parameters when neither the URL nor the store has any', async () => {
      await renderProvider();

      expect(ctx.params).toMatchObject({ wallet: undefined });
      expect(ctx.availableBlockchains).toEqual(['Bitcoin', 'Ethereum']);
      expect(ctx.canClose).toBe(false);
    });

    it('drops an unsafe redirect URI', async () => {
      window.history.pushState({}, '', '/buy?redirect-uri=javascript:alert(1)');

      await renderProvider();

      expect(ctx.canClose).toBe(false);
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
      expect(localStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
    });

    it.each([
      ['an https URL', 'https://partner.example/done'],
      ['a custom scheme', 'mywallet://callback'],
      ['a look-alike host', 'https://app.coinsnap.io.evil.example/'],
    ])('ignores %s in the URL that is not a known return target', async (_, redirectUri) => {
      window.history.pushState({}, '', `/buy?wallet=Partner&redirect-uri=${encodeURIComponent(redirectUri)}`);

      await renderProvider();

      expect(ctx.isInitialized).toBe(true);
      expect(ctx.params.wallet).toBe('Partner');
      expect(ctx.params.redirectUri).toBeUndefined();
      expect(ctx.canClose).toBe(false);
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
      expect(window.location.search).toBe('');
      expect(ctx.closeServices({ type: CloseType.CANCEL }, false)).toBe(false);
    });

    it('keeps the redirect URI of the session when the URL brings one that is not a known return target', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/done');
      window.history.pushState({}, '', '/buy?redirect-uri=https://partner.example/new');

      await renderProvider();

      expect(ctx.params.redirectUri).toBe('https://app.coinsnap.io/done');
      expect(ctx.canClose).toBe(true);
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBe('https://app.coinsnap.io/done');
    });

    it('ignores and removes a redirect URI of the session that is not a known return target', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://partner.example/done');
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));

      await renderProvider();

      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.params.redirectUri).toBeUndefined();
      expect(ctx.canClose).toBe(false);
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
    });

    it('merges parameter updates and stores them without credentials or the redirect URI', async () => {
      await renderProvider();

      act(() => ctx.setParams({ wallet: 'Partner', session: 'jwt', redirectUri: 'https://app.coinsnap.io/done' }));
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      expect(ctx.params).toMatchObject({
        wallet: 'Partner',
        session: 'jwt',
        assetIn: 'EUR',
        redirectUri: 'https://app.coinsnap.io/done',
      });
      expect(storedQueryParams()).toMatchObject({ wallet: 'Partner', assetIn: 'EUR' });
      expect(storedQueryParams()?.session).toBeUndefined();
      expect(storedQueryParams()).not.toHaveProperty('redirectUri');
    });

    // SEC-077: the unsigned `bank-account` link parameter applies to this visit only and is never stored.
    it('uses the bank-account link parameter for this visit without storing it', async () => {
      window.history.pushState({}, '', '/sell?wallet=Partner&bank-account=DE89370400440532013000');

      await renderProvider();

      expect(ctx.params).toMatchObject({ wallet: 'Partner', bankAccount: 'DE89370400440532013000' });
      expect(storedQueryParams()).toMatchObject({ wallet: 'Partner' });
      expect(storedQueryParams()).not.toHaveProperty('bankAccount');

      act(() => ctx.setParams({ assetIn: 'EUR' }));

      expect(ctx.params.bankAccount).toBe('DE89370400440532013000');
      expect(storedQueryParams()).toMatchObject({ wallet: 'Partner', assetIn: 'EUR' });
      expect(storedQueryParams()).not.toHaveProperty('bankAccount');
    });

    it('keeps the stored parameters when the URL carries only the bank-account link parameter', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));
      window.history.pushState({}, '', '/sell?bank-account=DE89370400440532013000');

      await renderProvider();

      expect(ctx.params).toMatchObject({ wallet: 'Stored', bankAccount: 'DE89370400440532013000' });
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
    });

    it('keeps the redirect path', async () => {
      await renderProvider();

      act(() => ctx.setRedirectPath('/sell'));

      expect(ctx.redirectPath).toBe('/sell');
    });

    it('keeps the parameters when the customer logs in', async () => {
      window.history.pushState({}, '', '/buy?wallet=Partner');
      const result = await renderProvider();

      await setLoggedIn(result, true);

      expect(ctx.params.wallet).toBe('Partner');
    });

    it('clears the parameters, the stored parameters and the redirect URI on logout', async () => {
      mockSession = { ...mockSession, isLoggedIn: true };
      window.history.pushState({}, '', '/buy?wallet=Partner&mode=partner&redirect-uri=https://app.coinsnap.io/done');
      const result = await renderProvider();
      expect(ctx.canClose).toBe(true);

      await setLoggedIn(result, false);

      expect(ctx.params).toEqual({});
      expect(ctx.canClose).toBe(false);
      expect(storedQueryParams()).toBeUndefined();
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
    });

    // SEC-074: a link opened as a page of its own must not hide the receiving address
    describe('hide-target-selection', () => {
      it('ignores it in a link opened as a page of its own, stores nothing of it and strips it', async () => {
        window.history.pushState({}, '', '/buy?session=author-jwt&hide-target-selection=true&redirect=/buy');

        await renderProvider();

        expect(ctx.isEmbedded).toBe(false);
        expect(ctx.params).toMatchObject({ session: 'author-jwt', redirect: '/buy' });
        expect(ctx.params.hideTargetSelection).toBeUndefined();
        expect(storedQueryParams()).not.toHaveProperty('hideTargetSelection');
        expect(window.location.search).toBe('');
      });

      it('ignores it when it is the only parameter of the link and keeps the stored parameters', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));
        window.history.pushState({}, '', '/buy?hide-target-selection=true');

        await renderProvider();

        expect(ctx.params.wallet).toBe('Stored');
        expect(ctx.params.hideTargetSelection).toBeUndefined();
        expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      });

      it('does not take the value an older version stored, and removes it from the store', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored', hideTargetSelection: 'true' }));

        await renderProvider();

        expect(ctx.params.wallet).toBe('Stored');
        expect(ctx.params.hideTargetSelection).toBeUndefined();
        expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      });

      it('accepts it inside an iframe, for this page only', async () => {
        mockIsUsedByIframe = true;
        window.history.pushState({}, '', '/buy?wallet=Partner&hide-target-selection=true');

        await renderProvider();

        expect(ctx.isEmbedded).toBe(true);
        expect(ctx.params).toMatchObject({ wallet: 'Partner', hideTargetSelection: 'true' });
        expect(storedQueryParams()).toEqual({ wallet: 'Partner' });
        expect(window.location.search).toBe('');

        act(() => ctx.setParams({ assetIn: 'EUR' }));

        expect(ctx.params).toMatchObject({ assetIn: 'EUR', hideTargetSelection: 'true' });
        expect(storedQueryParams()).toEqual({ wallet: 'Partner', assetIn: 'EUR' });
      });
    });
  });

  describe('widget', () => {
    const widgetParams: AppParams = {
      mode: 'partner',
      wallet: 'Partner',
      specialCode: 'CODE',
      lang: 'de',
      mail: 'customer@example.com',
      session: 'jwt',
      address: 'addr',
      signature: 'sig',
      pubkey: 'pk',
      autoStart: 'true',
      personalIban: 'frick',
    };

    it('reads the widget attributes, ignores session, redirect and type of the host URL and keeps personalIban live', async () => {
      window.history.pushState({}, '', '/host?session=host-jwt&redirect=/sell&type=Address');

      await renderProvider({ isWidget: true, params: { wallet: 'Partner', personalIban: 'frick' } });

      expect(ctx.isWidget).toBe(true);
      expect(ctx.isEmbedded).toBe(true);
      expect(ctx.widgetPersonalIban).toBe('frick');
      expect(ctx.params).toEqual({ wallet: 'Partner' });
      expect(ctx.params.personalIban).toBeUndefined();
      expect(ctx.hasSession).toBe(false);
      expect(mockReadBalances).not.toHaveBeenCalled();
    });

    it('takes session, redirect and type only from the widget attributes', async () => {
      window.history.pushState({}, '', '/host?session=host-jwt&redirect=/buy&type=Mail');

      await renderProvider({
        isWidget: true,
        params: { wallet: 'Partner', session: 'widget-jwt', redirect: '/sell', type: 'Address' },
      });

      expect(ctx.params).toEqual({ wallet: 'Partner', session: 'widget-jwt', redirect: '/sell', type: 'Address' });
      expect(ctx.hasSession).toBe(true);
    });

    it('does not take an address/signature pair from the host URL', async () => {
      window.history.pushState({}, '', '/host?address=addr&signature=sig');

      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(ctx.params).toEqual({ wallet: 'Partner' });
      expect(ctx.hasSession).toBe(false);
    });

    it('leaves the host page address and the router as they are', async () => {
      window.history.pushState({}, '', '/host?session=host-jwt&wallet=Other&lang=fr&headless=true');

      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(window.location.pathname).toBe('/host');
      expect(window.location.search).toBe('?session=host-jwt&wallet=Other&lang=fr&headless=true');
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });

    it('does not consume a cross-trade marker for a widget', async () => {
      window.history.pushState({}, '', `/host?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`);

      await renderProvider({
        isWidget: true,
        pathname: '/sell',
        params: { wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' },
      });

      expect(ctx.params).toMatchObject({ wallet: 'Partner', amountIn: '200', assetIn: 'CHF', assetOut: 'ETH' });
    });

    it('ignores attributes that are not strings', async () => {
      await renderProvider({ isWidget: true, params: { wallet: 'Partner', mode: 1 as never } });

      expect(ctx.params.wallet).toBe('Partner');
      expect(ctx.params.mode).toBeUndefined();
    });

    it('does not take the redirect URI an earlier widget left in the session store', async () => {
      sessionStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/earlier-widget');

      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(ctx.params.wallet).toBe('Partner');
      expect(ctx.params.redirectUri).toBeUndefined();
      expect(ctx.canClose).toBe(false);
    });

    it('does not restore parameters an earlier mount or an older version stored on the host page (SEC-076)', async () => {
      const earlier = JSON.stringify({ redirect: '/sell', type: 'Address', mail: 'earlier@example.com', wallet: 'X' });
      localStorage.setItem(QUERY_PARAMS_KEY, earlier);

      await renderProvider({ isWidget: true, params: { session: 'widget-jwt' } });

      expect(ctx.params).toEqual({ session: 'widget-jwt' });
      expect(ctx.hasSession).toBe(true);
      expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBe(earlier);
    });

    it('does not store its attributes or later parameters on the host page', async () => {
      await renderProvider({ isWidget: true, params: { wallet: 'Partner', mail: 'customer@example.com' } });
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      expect(ctx.params).toEqual({ wallet: 'Partner', mail: 'customer@example.com', assetIn: 'EUR' });
      expect(storedQueryParams()).toBeUndefined();
    });

    it('keeps a redirect URI of the widget attributes that is not a known return target', async () => {
      await renderProvider({ isWidget: true, params: { redirectUri: 'https://partner.example/done' } });

      expect(ctx.params.redirectUri).toBe('https://partner.example/done');
      expect(ctx.canClose).toBe(true);
    });

    it('drops an unsafe redirect URI of the widget attributes', async () => {
      await renderProvider({ isWidget: true, params: { redirectUri: 'javascript:alert(1)' } });

      expect(ctx.canClose).toBe(false);
    });

    it('does not take a redirect URI from the host URL', async () => {
      window.history.pushState({}, '', '/host?redirect-uri=https://app.coinsnap.io/done');

      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(ctx.params.redirectUri).toBeUndefined();
      expect(ctx.canClose).toBe(false);
    });

    it('keeps the widget attributes without the credentials after a forced logout', async () => {
      mockSession = { ...mockSession, isLoggedIn: true };
      window.history.pushState({}, '', '/host?redirect=/sell&type=Address');
      const options = { isWidget: true, params: widgetParams };
      const result = await renderProvider(options);
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      await setLoggedIn(result, false, options);

      // the next sign-in after a forced logout may be another customer: the mail and special code of the
      // attributes do not pre-fill that customer's forms (SEC-075)
      expect(ctx.params).toEqual({
        mode: 'partner',
        wallet: 'Partner',
        lang: 'de',
      });
      expect(ctx.widgetPersonalIban).toBe('frick');
      expect(storedQueryParams()).toBeUndefined();
    });

    // SEC-077 drops the unsigned link parameter only from the stored parameters; a widget's `bank-account` attribute
    // is host configuration and returns with the other attributes after a forced logout.
    it('keeps its bank-account attribute after a forced logout and never stores it', async () => {
      mockSession = { ...mockSession, isLoggedIn: true };
      const options = { isWidget: true, params: { wallet: 'Partner', bankAccount: 'DE89370400440532013000' } };
      const result = await renderProvider(options);
      expect(ctx.params.bankAccount).toBe('DE89370400440532013000');
      act(() => ctx.setParams({ assetIn: 'EUR' }));
      expect(ctx.params).toMatchObject({ wallet: 'Partner', assetIn: 'EUR' });
      // a widget stores no parameters at all (SEC-076)
      expect(storedQueryParams()).toBeUndefined();

      await setLoggedIn(result, false, options);

      expect(ctx.params).toEqual({ wallet: 'Partner', bankAccount: 'DE89370400440532013000' });
      expect(storedQueryParams()).toBeUndefined();
    });

    it('keeps no launch credentials from the widget attributes and removes those an older version kept', async () => {
      sessionStorage.setItem(LAUNCH_CREDENTIALS_KEY, JSON.stringify({ address: 'addr', signature: 'sig' }));

      await renderProvider({ isWidget: true, params: widgetParams });

      expect(ctx.params).toMatchObject({ address: 'addr', signature: 'sig' });
      expect(sessionStorage.getItem(LAUNCH_CREDENTIALS_KEY)).toBeNull();
    });

    // SEC-074: the widget attribute stays the partner's setting, also after a forced logout, but is never stored
    it('keeps the hideTargetSelection attribute without storing it', async () => {
      mockSession = { ...mockSession, isLoggedIn: true };
      window.history.pushState({}, '', '/host?hide-target-selection=false');
      const options = { isWidget: true, params: { wallet: 'Partner', hideTargetSelection: 'true' } };
      const result = await renderProvider(options);

      expect(ctx.params).toMatchObject({ wallet: 'Partner', hideTargetSelection: 'true' });
      // a widget stores no parameters at all (SEC-076)
      expect(storedQueryParams()).toBeUndefined();

      await setLoggedIn(result, false, options);

      expect(ctx.params).toEqual({ wallet: 'Partner', hideTargetSelection: 'true' });
    });
  });

  describe('closeServices', () => {
    it('hands the result to the widget callback, mapping unknown types to cancel', async () => {
      const closeCallback = jest.fn();
      await renderProvider({ isWidget: true, params: { wallet: 'Partner' }, closeCallback });

      expect(ctx.closeServices({ type: CloseType.BUY, isComplete: true }, false)).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.BUY, isComplete: true });

      expect(ctx.closeServices({ type: CloseType.PAYMENT }, false)).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.PAYMENT });

      expect(ctx.closeServices({ type: 'other' } as never, false)).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.CANCEL });
    });

    it('does not mark an open sell or swap as a hand-off', async () => {
      const closeCallback = jest.fn();
      await renderProvider({ isWidget: true, params: { wallet: 'Partner' }, closeCallback });

      expect(ctx.closeServices({ type: CloseType.SELL, isComplete: false, sell }, false)).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.SELL, isComplete: false, sell });
      expect(ctx.isHandingOff).toBe(false);

      expect(ctx.closeServices({ type: CloseType.SWAP, isComplete: false, swap }, false)).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.SWAP, isComplete: false, swap });
      expect(ctx.isHandingOff).toBe(false);
    });

    it('does not close a widget without a callback unless it navigates', async () => {
      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(ctx.closeServices({ type: CloseType.CANCEL }, false)).toBe(false);
      expect(ctx.closeServices({ type: CloseType.CANCEL }, true)).toBe(true);
      expect(mockRouterNavigate).toHaveBeenCalledWith('/account');
    });

    it('posts the result to the parent frame', async () => {
      mockIsUsedByIframe = true;
      await renderProvider();

      expect(ctx.isEmbedded).toBe(true);
      expect(ctx.closeServices({ type: CloseType.SELL, isComplete: true, sell }, false)).toBe(true);
      expect(mockSendMessage).toHaveBeenCalledWith({ type: CloseType.SELL, isComplete: true, sell });
    });

    it('does nothing standalone without a frame or redirect URI', async () => {
      await renderProvider();

      expect(ctx.closeServices({ type: CloseType.CANCEL }, false)).toBe(false);
    });

    describe('redirect', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        assigned = undefined;
      });

      afterEach(() => {
        jest.useRealTimers();
        restoreLocation();
      });

      function close(params: Parameters<Context['closeServices']>[0]): boolean {
        let closed = false;
        act(() => {
          closed = ctx.closeServices(params, false);
        });
        return closed;
      }

      async function closeWith(redirectUri: string, params: Parameters<Context['closeServices']>[0]) {
        await renderWithRedirectUri(redirectUri);

        return close(params);
      }

      it('redirects a buy to <uri>/buy and forgets the redirect URI', async () => {
        expect(await closeWith('https://app.coinsnap.io/done', { type: CloseType.BUY, isComplete: true })).toBe(true);
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe('https://app.coinsnap.io/done/buy');
        expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(ctx.canClose).toBe(false);
      });

      it('redirects an open sell after two seconds and forgets the redirect URI', async () => {
        const closed = await closeWith('https://app.coinsnap.io/', { type: CloseType.SELL, isComplete: false, sell });

        expect(closed).toBe(true);
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe(
          'https://app.coinsnap.io/sell?routeId=7&amount=0.5&asset=BTC&blockchain=Bitcoin&isComplete=false',
        );
        expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(ctx.canClose).toBe(false);
        expect(ctx.isHandingOff).toBe(false);
      });

      it('redirects an open swap after two seconds and forgets the redirect URI', async () => {
        expect(await closeWith('dfxtaro://', { type: CloseType.SWAP, isComplete: false, swap })).toBe(true);
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe('dfxtaro://swap/?routeId=8&amount=1.5&asset=ETH&blockchain=Ethereum&isComplete=false');
        expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(ctx.canClose).toBe(false);
        expect(ctx.isHandingOff).toBe(false);
      });

      it('redirects a completed sell after two seconds and forgets the redirect URI', async () => {
        await closeWith('https://app.coinsnap.io/', { type: CloseType.SELL, isComplete: true, sell });
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe(
          'https://app.coinsnap.io/sell?routeId=7&amount=0.5&asset=BTC&blockchain=Bitcoin&isComplete=true',
        );
        expect(ctx.canClose).toBe(false);
        expect(ctx.isHandingOff).toBe(false);
      });

      it('names the confirmed sell order in the redirect', async () => {
        await closeWith('https://app.coinsnap.io/', { type: CloseType.SELL, isComplete: true, sell: sellWithUid });
        advance(2000);

        expect(assigned).toBe(
          'https://app.coinsnap.io/sell?routeId=7&amount=0.5&asset=BTC&blockchain=Bitcoin&isComplete=true' +
            '&orderUid=S-order-1',
        );
      });

      it('names the confirmed swap order in a deep link redirect', async () => {
        await closeWith('dfxtaro://', { type: CloseType.SWAP, isComplete: true, swap: swapWithUid });
        advance(2000);

        expect(assigned).toBe(
          'dfxtaro://swap/?routeId=8&amount=1.5&asset=ETH&blockchain=Ethereum&isComplete=true&orderUid=W-order-2',
        );
      });

      it('leaves the order out of the redirect when the payment info has no uid', async () => {
        await closeWith('https://app.coinsnap.io/', { type: CloseType.SELL, isComplete: true, sell });
        advance(2000);

        expect(new URL(assigned as string).searchParams.has('orderUid')).toBe(false);
      });

      it('does not redirect a buy when only an older version left a redirect URI in localStorage', async () => {
        localStorage.setItem(REDIRECT_URI_KEY, 'https://app.coinsnap.io/old');
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ redirectUri: 'https://app.coinsnap.io/old' }));
        await renderProvider();
        recordLocation();

        expect(ctx.canClose).toBe(false);
        expect(close({ type: CloseType.BUY, isComplete: true })).toBe(false);
        advance(2000);

        expect(assigned).toBeUndefined();
        expect(localStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(storedQueryParams()).toEqual({});
      });

      it('adds the swap details to a deep link redirect', async () => {
        await closeWith('dfxtaro://', { type: CloseType.SWAP, isComplete: true, swap });
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe('dfxtaro://swap/?routeId=8&amount=1.5&asset=ETH&blockchain=Ethereum&isComplete=true');
      });

      it('appends the type to the path of a deep link redirect', async () => {
        await closeWith('dfxtaro:/callback', { type: CloseType.BUY, isComplete: true });
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe('dfxtaro:/callback/buy/');
      });

      it('redirects a payment to the redirect URI as is', async () => {
        await closeWith('dfxtaro:', { type: CloseType.PAYMENT });
        advance(1999);
        expect(assigned).toBeUndefined();
        advance(1);

        expect(assigned).toBe('dfxtaro:');
      });

      it('discards an unsafe stored redirect URI', async () => {
        expect(await closeWith('javascript:alert(1)', { type: CloseType.CANCEL })).toBe(false);
        advance(2000);

        expect(assigned).toBeUndefined();
        expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(ctx.canClose).toBe(false);
      });

      it.each(['https://partner.example/', 'mywallet://'])(
        'does not redirect to the stored redirect URI %s that is not a known return target',
        async (redirectUri) => {
          expect(await closeWith(redirectUri, { type: CloseType.SELL, isComplete: true, sell })).toBe(false);
          advance(2000);

          expect(assigned).toBeUndefined();
          expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
          expect(ctx.canClose).toBe(false);
        },
      );
    });
  });

  describe('handOff', () => {
    const sellUri = 'https://app.coinsnap.io/sell?routeId=7&amount=0.5&asset=BTC&blockchain=Bitcoin&isComplete=false';

    beforeEach(() => {
      jest.useFakeTimers();
      assigned = undefined;
    });

    afterEach(() => {
      jest.useRealTimers();
      restoreLocation();
    });

    function handOff(params: Parameters<Context['handOff']>[0]): boolean {
      let closed = false;
      act(() => {
        closed = ctx.handOff(params);
      });
      return closed;
    }

    it('starts without a hand-off', async () => {
      await renderProvider();

      expect(ctx.isHandingOff).toBe(false);
    });

    it('redirects a sell at once and keeps the redirect URI for this page', async () => {
      await renderWithRedirectUri('https://app.coinsnap.io/');

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(true);
      expect(assigned).toBe(sellUri);
      expect(ctx.canClose).toBe(true);
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBe('https://app.coinsnap.io/');
      expect(ctx.isHandingOff).toBe(true);
      expect(mockRouterNavigate).not.toHaveBeenCalled();

      assigned = undefined;
      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(true);
      expect(assigned).toBe(sellUri);
    });

    it('a reload after a hand-off keeps the hand-off page', async () => {
      const result = await renderWithRedirectUri('https://app.coinsnap.io/');
      handOff({ type: CloseType.SELL, isComplete: false, sell });
      result.unmount();

      await renderProvider();

      expect(ctx.canClose).toBe(true);
      assigned = undefined;
      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(true);
      expect(assigned).toBe(sellUri);
    });

    it('redirects a swap to a deep link at once', async () => {
      await renderWithRedirectUri('dfxtaro://');

      expect(handOff({ type: CloseType.SWAP, isComplete: false, swap })).toBe(true);
      expect(assigned).toBe('dfxtaro://swap/?routeId=8&amount=1.5&asset=ETH&blockchain=Ethereum&isComplete=false');
      expect(ctx.canClose).toBe(true);
    });

    it('names the confirmed order in the hand-off to a deep link', async () => {
      await renderWithRedirectUri('dfxtaro://');

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell: sellWithUid })).toBe(true);
      expect(assigned).toBe(
        'dfxtaro://sell/?routeId=7&amount=0.5&asset=BTC&blockchain=Bitcoin&isComplete=false&orderUid=S-order-1',
      );
    });

    it('ends the hand-off state after three seconds', async () => {
      await renderWithRedirectUri('https://app.coinsnap.io/');
      handOff({ type: CloseType.SELL, isComplete: false, sell });

      advance(2999);
      expect(ctx.isHandingOff).toBe(true);
      advance(1);
      expect(ctx.isHandingOff).toBe(false);
    });

    it('restarts the three seconds on another hand-off', async () => {
      await renderWithRedirectUri('https://app.coinsnap.io/');
      handOff({ type: CloseType.SELL, isComplete: false, sell });
      advance(2000);
      handOff({ type: CloseType.SELL, isComplete: false, sell });

      advance(2999);
      expect(ctx.isHandingOff).toBe(true);
      advance(1);
      expect(ctx.isHandingOff).toBe(false);
    });

    it('stops the hand-off timer on unmount', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const result = await renderWithRedirectUri('https://app.coinsnap.io/');
        handOff({ type: CloseType.SELL, isComplete: false, sell });
        result.unmount();

        // React 19 queues its own work as a microtask, which the fake timers count; run those jobs, no timer.
        jest.runAllTicks();
        expect(jest.getTimerCount()).toBe(0);
        advance(3000);
        expect(consoleError).not.toHaveBeenCalled();
      } finally {
        consoleError.mockRestore();
      }
    });

    it('discards an unsafe stored redirect URI', async () => {
      await renderWithRedirectUri('javascript:alert(1)');

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(false);
      advance(3000);

      expect(assigned).toBeUndefined();
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
      expect(ctx.canClose).toBe(false);
      expect(ctx.isHandingOff).toBe(false);
    });

    it.each(['https://partner.example/', 'mywallet://'])(
      'does not hand off to the stored redirect URI %s that is not a known return target',
      async (redirectUri) => {
        await renderWithRedirectUri(redirectUri);

        expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(false);
        advance(3000);

        expect(assigned).toBeUndefined();
        expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();
        expect(ctx.canClose).toBe(false);
        expect(ctx.isHandingOff).toBe(false);
      },
    );

    it('hands off through the widget callback', async () => {
      const closeCallback = jest.fn();
      await renderProvider({ isWidget: true, params: { wallet: 'Partner' }, closeCallback });

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(true);
      expect(closeCallback).toHaveBeenLastCalledWith({ type: CloseType.SELL, isComplete: false, sell });
      expect(ctx.isHandingOff).toBe(true);
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });

    it('does not hand off a widget without a callback', async () => {
      await renderProvider({ isWidget: true, params: { wallet: 'Partner' } });

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(false);
      expect(ctx.isHandingOff).toBe(false);
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });

    it('posts the hand-off to the parent frame', async () => {
      mockIsUsedByIframe = true;
      await renderProvider();

      expect(handOff({ type: CloseType.SWAP, isComplete: false, swap })).toBe(true);
      expect(mockSendMessage).toHaveBeenCalledWith({ type: CloseType.SWAP, isComplete: false, swap });
      expect(ctx.isHandingOff).toBe(true);
    });

    it('does nothing standalone without a frame or redirect URI', async () => {
      await renderProvider();

      expect(handOff({ type: CloseType.SELL, isComplete: false, sell })).toBe(false);
      expect(ctx.isHandingOff).toBe(false);
      expect(mockRouterNavigate).not.toHaveBeenCalled();
    });
  });

  it('reports a dfx.swiss host', async () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, search: '', hostname: 'app.dfx.swiss' },
    });

    try {
      await renderProvider();
      expect(ctx.isDfxHosted).toBe(true);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });
});
