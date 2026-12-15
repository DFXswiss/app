// SEC-275: an invitation (the stored `invite`, the key of a pending invite and the invite of the visit) belongs to the
// browser before the sign-in that carries it. It ends at every change of the DFX session after the start: the sign-in
// that carried it (it is used once), a switch to another account or address, and the end of the session. On develop
// before the fix, the cases "ends", "deletes" and "keeps no key" fail.

const mockReadBalances = jest.fn();
let mockSession: { isInitialized: boolean; isLoggedIn: boolean; availableBlockchains?: string[] };
let mockAuth: { isInitialized: boolean; session?: { account: number; address?: string } };
const mockCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { Bitcoin: 'Bitcoin', Ethereum: 'Ethereum' },
  useSessionContext: () => mockSession,
  useAuthContext: () => mockAuth,
  useApi: () => ({ call: mockCall }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: mockReadBalances }),
}));

jest.mock('../hooks/iframe.hook', () => ({
  useIframe: () => ({ isUsedByIframe: false, sendMessage: jest.fn() }),
}));

import { act, render } from '@testing-library/react';
import type { JSX } from 'react';
import type { DataRouter as Router } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { AppHandlingContextProvider, AppParams, useAppHandlingContext } from '../contexts/app-handling.context';
import { walletParam } from '../util/app-param-names';

type Context = ReturnType<typeof useAppHandlingContext>;

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
// keys of pending invites as the DFX API returns them: 43 characters of base64url
const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const HOST_KEY = 'Z'.repeat(43);
const EXPIRES = '2026-12-19T00:00:00.000Z';

let ctx: Context;

function Probe() {
  ctx = useAppHandlingContext();
  return null;
}

function provider(params?: AppParams): JSX.Element {
  const router = { state: { location: { pathname: '/buy' } }, navigate: jest.fn() } as unknown as Router;
  return (
    <AppHandlingContextProvider isWidget={Boolean(params)} params={params} router={router}>
      <Probe />
    </AppHandlingContextProvider>
  );
}

async function renderProvider(params?: AppParams) {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(provider(params));
  });
  return result as ReturnType<typeof render>;
}

async function setAuth(result: ReturnType<typeof render>, auth: typeof mockAuth, params?: AppParams) {
  mockAuth = auth;
  await act(async () => {
    result.rerender(provider(params));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function storedQueryParams(): AppParams | undefined {
  const value = localStorage.getItem(QUERY_PARAMS_KEY);
  return value ? JSON.parse(value) : undefined;
}

describe('AppHandlingContextProvider: the invitation ends at a change of the DFX session (SEC-275)', () => {
  const invitationSwitch = FeatureFlags.walletInvitation;
  const pendingInviteSwitch = FeatureFlags.walletPendingInvite;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCall.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');
    mockSession = { isInitialized: true, isLoggedIn: false, availableBlockchains: [] };
    mockAuth = { isInitialized: true, session: undefined };
    FeatureFlags.walletInvitation = true;
  });

  afterEach(() => {
    FeatureFlags.walletInvitation = invitationSwitch;
    FeatureFlags.walletPendingInvite = pendingInviteSwitch;
  });

  describe('invite kept on the device (walletInvitation)', () => {
    beforeEach(() => {
      FeatureFlags.walletPendingInvite = false;
    });

    it('signs up with the invite of the link, then ends it once that sign-in opened a session', async () => {
      window.history.pushState({}, '', '/buy?invite=Partner&wallet=Link');
      const result = await renderProvider();
      // the normal flow: the first sign-in after the link carries the invitation
      expect(walletParam(ctx.params)).toBe('Partner');
      expect(storedQueryParams()).toEqual({ invite: 'Partner', wallet: 'Link' });

      await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });

      expect(ctx.params.invite).toBeUndefined();
      expect(walletParam(ctx.params)).toBe('Link');
      // the other parameters of this page load's link stay
      expect(storedQueryParams()).toEqual({ wallet: 'Link' });
    });

    it('ends the invite of this page load when another account takes over the session', async () => {
      window.history.pushState({}, '', '/buy?invite=Partner&asset-out=BTC');
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      expect(ctx.params.invite).toBe('Partner');

      await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });

      expect(ctx.params.invite).toBeUndefined();
      expect(ctx.params.assetOut).toBe('BTC');
      expect(storedQueryParams()).toEqual({ assetOut: 'BTC' });
    });

    it('ends it when the session changes to another address of the same account', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      expect(ctx.params.invite).toBe('Partner');

      await setAuth(result, { isInitialized: true, session: { account: 1, address: '0xc' } });

      expect(ctx.params.invite).toBeUndefined();
      // the same account keeps its other stored parameters (SEC-075)
      expect(ctx.params.wallet).toBe('Stored');
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
    });

    it('ends it when the session ends without a logout of the app (an expired session)', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(ctx.params.invite).toBeUndefined();
      expect(storedQueryParams()).toBeUndefined();
    });

    it('keeps it while the same session stays', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 1, address: '0xa' } });

      expect(ctx.params.invite).toBe('Partner');
      expect(storedQueryParams()).toEqual({ invite: 'Partner' });
    });

    it('takes the first session it sees after the start as the one the invitation was kept for', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      mockAuth = { isInitialized: false, session: undefined };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 1, address: '0xa' } });

      expect(ctx.params.invite).toBe('Partner');
      expect(storedQueryParams()).toEqual({ invite: 'Partner' });
    });

    it('leaves the parameters alone at a change of the session when there is no invitation', async () => {
      window.history.pushState({}, '', '/buy?wallet=Link');
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(ctx.params.wallet).toBe('Link');
      expect(storedQueryParams()).toEqual({ wallet: 'Link' });
    });

    // SEC-076: the host page's storage stays as it is; the widget's own invite ends in its memory
    it('ends the invite of a widget and leaves the host page storage alone', async () => {
      const attributes = { invite: 'Partner', wallet: 'Widget' };
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'HostPage' }));
      localStorage.setItem(INVITE_KEY_KEY, HOST_KEY);
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider(attributes);
      expect(ctx.params).toEqual(attributes);

      await setAuth(result, { isInitialized: true, session: { account: 2 } }, attributes);

      expect(ctx.params).toEqual({ wallet: 'Widget' });
      expect(storedQueryParams()).toEqual({ invite: 'HostPage' });
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(HOST_KEY);
    });
  });

  describe('pending invite on the DFX API (walletPendingInvite)', () => {
    beforeEach(() => {
      FeatureFlags.walletPendingInvite = true;
      mockCall.mockImplementation(({ method }: { method: string }) =>
        Promise.resolve(method === 'POST' ? { key: KEY, expires: EXPIRES } : { status: 'Pending' }),
      );
    });

    it('signs up with the key of the link, then ends the invitation once that sign-in opened a session', async () => {
      window.history.pushState({}, '', '/buy?invite=Partner');
      const result = await renderProvider();
      await settle();
      // the normal flow: the first sign-in after the link carries the key and the invitation's wallet
      await expect(ctx.inviteKeyForSignIn()).resolves.toBe(KEY);
      expect(walletParam(ctx.params)).toBe('Partner');
      expect(ctx.invitePending).toBe(true);

      await setAuth(result, { isInitialized: true, session: { account: 5, address: '0xe' } });

      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      expect(ctx.inviteKey).toBeUndefined();
      expect(ctx.invitePending).toBe(false);
      expect(ctx.params.invite).toBeUndefined();
      await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
    });

    it('deletes the key a link left on the device when another account takes over the session', async () => {
      localStorage.setItem(INVITE_KEY_KEY, KEY);
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      await settle();
      expect(ctx.inviteKey).toBe(KEY);

      await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });

      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      expect(ctx.inviteKey).toBeUndefined();
      expect(ctx.invitePending).toBe(false);
      await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
    });

    it('keeps no key of a registration that answers after the invitation ended', async () => {
      let answerRegistration: (answer: { key: string; expires: string }) => void = () => undefined;
      mockCall.mockReturnValue(new Promise((resolve) => (answerRegistration = resolve)));
      window.history.pushState({}, '', '/buy?invite=Partner');
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: undefined });
      await act(async () => {
        answerRegistration({ key: KEY, expires: EXPIRES });
      });
      await settle();

      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      expect(ctx.inviteKey).toBeUndefined();
      expect(ctx.invitePending).toBe(false);
      await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
    });

    it('ends the key of a widget in its memory and leaves the key of the host page alone', async () => {
      const attributes = { invite: 'Partner', wallet: 'Widget' };
      localStorage.setItem(INVITE_KEY_KEY, HOST_KEY);
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider(attributes);
      await settle();
      expect(ctx.inviteKey).toBe(KEY);

      await setAuth(result, { isInitialized: true, session: { account: 2 } }, attributes);

      expect(ctx.inviteKey).toBeUndefined();
      expect(ctx.params).toEqual({ wallet: 'Widget' });
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(HOST_KEY);
    });
  });
});
