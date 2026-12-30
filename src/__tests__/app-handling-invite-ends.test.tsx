// SEC-275: an invitation (the stored `invite`, the key of a pending invite and the invite of the visit) belongs to the
// browser before the sign-in that carries it. It ends at every change of the DFX session after the start: the sign-in
// that carried it (it is used once), a switch to another account or address, and the end of the session. A session
// that had already expired at the start counts as none: what an earlier visit stored ends at once, and this page load's
// invitation survives a failed first sign-in. On develop before the fix, the cases "ends", "deletes" and "keeps no key"
// fail. The session a launch link brings itself (`session`) carries no invitation: the invite of that link stays through
// it; before that fix, the cases "keeps the invite of a launch link" and "keeps the key of a launch link" fail.

const mockReadBalances = jest.fn();
let mockSession: { isInitialized: boolean; isLoggedIn: boolean; availableBlockchains?: string[] };
// The SDK keeps an expired session set with isLoggedIn false; it drops the session only at a logout or a 401. A case
// that sets a session without isLoggedIn means a live one.
let mockAuth: { isInitialized: boolean; isLoggedIn?: boolean; session?: { account: number; address?: string } };
const mockCall = jest.fn();
// getInviteConfig of the package sends this request
const mockGetInviteConfig = () => mockCall({ url: 'auth/invite/config', method: 'GET', token: false });
// The token the SDK holds in memory; its setAuthToken(undefined) removes the stored token as the SDK's store does.
let mockHeldToken: string | undefined;
const mockSetAuthToken = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { Bitcoin: 'Bitcoin', Ethereum: 'Ethereum' },
  useSessionContext: () => mockSession,
  useAuthContext: () => ({
    isLoggedIn: Boolean(mockAuth.session),
    ...mockAuth,
    getAuthToken: () => mockHeldToken,
    setAuthToken: (token?: string) => {
      mockSetAuthToken(token);
      // globalThis: a jest.mock factory may reference no outer variable, and Node before 25 has no global localStorage
      if (!token) globalThis.localStorage.removeItem('dfx.authenticationToken');
      mockHeldToken = token;
    },
  }),
  useApi: () => ({ call: mockCall }),
  useAuth: () => ({ getInviteConfig: mockGetInviteConfig }),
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
import { AppHandlingContextProvider, AppParams, useAppHandlingContext } from '../contexts/app-handling.context';
import { walletParam } from '../util/app-param-names';
import { setInviteSwitches } from '../util/invite-switches';

type Context = ReturnType<typeof useAppHandlingContext>;

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
// keys of pending invites as the DFX API returns them: 43 characters of base64url
const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const HOST_KEY = 'Z'.repeat(43);
const EARLIER_KEY = 'Y'.repeat(43);
const TOKEN_KEY = 'dfx.authenticationToken';
const EXPIRED_TOKEN = 'expired-token-of-a';
const EXPIRES = '2026-12-19T00:00:00.000Z';
// the session a launch link brings (`?session=`), for example that of a mail sign-in
const LAUNCH_TOKEN = 'launch-session-of-the-mail-account';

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

// The switches of the invitation flow, as the DFX API reports them (GET auth/invite/config); preset, so the provider
// sends no request for them (invite-switches.ts).
describe('AppHandlingContextProvider: the invitation ends at a change of the DFX session (SEC-275)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCall.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');
    mockSession = { isInitialized: true, isLoggedIn: false, availableBlockchains: [] };
    mockAuth = { isInitialized: true, session: undefined };
    mockHeldToken = undefined;
  });

  afterEach(() => {
    setInviteSwitches(undefined);
  });

  describe('invite kept on the device (invitation)', () => {
    beforeEach(() => {
      setInviteSwitches({ invitation: true, pendingInvite: false });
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

    it('ends it when the SDK drops the session (a logout or a 401)', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(ctx.params.invite).toBeUndefined();
      expect(storedQueryParams()).toBeUndefined();
    });

    // the connect flow logs the session out and signs the next account in at once (connect-base.tsx)
    it('gives a sign-in that replaces the session no invite an earlier visit stored, before and after the logout', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier' }));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      expect(ctx.signInParams().invite).toBe('Earlier');
      expect(ctx.signInParams(true).invite).toBeUndefined();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(ctx.signInParams().invite).toBeUndefined();
      expect(ctx.signInParams(true).invite).toBeUndefined();
    });

    // what a sign-in sends next to the invite: the API takes `wallet` (with `invite` in its place), `refcode` and the
    // recommendation code, so a stored `wallet` of an earlier visit would be the same invitation
    it('gives a sign-in that replaces the session no wallet or codes an earlier visit stored', async () => {
      const earlier = { wallet: 'Earlier', refcode: 'REF-EARLIER', recommendationCode: 'REC-EARLIER' };
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify(earlier));
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      expect(ctx.signInParams()).toEqual({ ...earlier, invite: undefined });

      expect(ctx.signInParams(true)).toEqual({
        wallet: undefined,
        refcode: undefined,
        recommendationCode: undefined,
        invite: undefined,
      });

      await setAuth(result, { isInitialized: true, session: undefined });
      expect(ctx.signInParams(true).wallet).toBeUndefined();
    });

    it('gives a sign-in that replaces the session what this page load own link brought, also after the logout', async () => {
      window.history.pushState({}, '', '/buy?wallet=Link&refcode=REF-LINK&recommendation-code=REC-LINK&invite=Partner');
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(ctx.signInParams().invite).toBeUndefined();
      expect(ctx.signInParams(true)).toEqual({
        wallet: 'Link',
        refcode: 'REF-LINK',
        recommendationCode: 'REC-LINK',
        invite: 'Partner',
      });
    });

    it('ends it when the session expires during the visit: the SDK keeps it set, no longer logged in', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      const session = { account: 1, address: '0xa' };
      mockSession = { ...mockSession, isLoggedIn: true };
      mockAuth = { isInitialized: true, isLoggedIn: true, session };
      const result = await renderProvider();
      expect(ctx.params.invite).toBe('Partner');

      mockSession = { ...mockSession, isLoggedIn: false };
      await setAuth(result, { isInitialized: true, isLoggedIn: false, session });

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

    // passkey-wallet.spec.ts: the session of the launch link carried no invitation, the passkey wallet's sign-in does
    it('keeps the invite of a launch link through the session it brought, until a sign-in carries it', async () => {
      window.history.pushState({}, '', `/buy?invite=Partner&session=${LAUNCH_TOKEN}`);
      const result = await renderProvider();
      expect(walletParam(ctx.params)).toBe('Partner');

      mockHeldToken = LAUNCH_TOKEN;
      await setAuth(result, { isInitialized: true, session: { account: 3, address: '0xm' } });

      expect(ctx.params.invite).toBe('Partner');
      expect(ctx.signInParams(true).invite).toBe('Partner');
      expect(storedQueryParams()).toEqual({ invite: 'Partner' });

      // the passkey wallet signs in for it over that session, and that sign-in ends it
      mockHeldToken = 'token-of-the-passkey-wallet';
      await setAuth(result, { isInitialized: true, session: { account: 4, address: 'bc1qp' } });
      expect(ctx.params.invite).toBeUndefined();
      expect(ctx.signInParams(true).invite).toBeUndefined();
      expect(storedQueryParams()).toBeUndefined();
    });

    it('ends the invite an earlier visit stored when the session of a launch link without one opens', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier' }));
      window.history.pushState({}, '', `/buy?session=${LAUNCH_TOKEN}`);
      const result = await renderProvider();
      expect(ctx.params.invite).toBe('Earlier');

      mockHeldToken = LAUNCH_TOKEN;
      await setAuth(result, { isInitialized: true, session: { account: 3, address: '0xm' } });

      expect(ctx.params.invite).toBeUndefined();
      expect(ctx.signInParams().invite).toBeUndefined();
      expect(storedQueryParams()?.invite).toBeUndefined();
    });

    it('ends the invite of a launch link when a session other than the one that link brought opens', async () => {
      window.history.pushState({}, '', `/buy?invite=Partner&session=${LAUNCH_TOKEN}`);
      const result = await renderProvider();

      mockHeldToken = 'token-of-another-sign-in';
      await setAuth(result, { isInitialized: true, session: { account: 3, address: '0xm' } });

      expect(ctx.params.invite).toBeUndefined();
      expect(ctx.signInParams(true).invite).toBeUndefined();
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

    describe('a session that had already expired at the start', () => {
      const expired = { account: 1, address: '0xa' };

      beforeEach(() => {
        // the SDK never deletes an expired token: it stays stored and held until something removes it
        localStorage.setItem(TOKEN_KEY, EXPIRED_TOKEN);
        mockHeldToken = EXPIRED_TOKEN;
      });

      // The SDK's session follows its token: once the stored token is gone, it holds no session.
      async function sdkFollowsStoredToken(result: ReturnType<typeof render>) {
        if (!localStorage.getItem(TOKEN_KEY)) await setAuth(result, { isInitialized: true, session: undefined });
      }

      // A new page load: the SDK starts from the stored token, an expired one as an expired session.
      function startSdkFromStoredToken() {
        mockHeldToken = localStorage.getItem(TOKEN_KEY) ?? undefined;
        mockAuth = mockHeldToken
          ? { isInitialized: true, isLoggedIn: false, session: expired }
          : { isInitialized: true, session: undefined };
      }

      // A's session expired while the app was closed; B signs up on the same device
      it('ends the invite an earlier visit stored, so the next account signs up without it', async () => {
        localStorage.setItem(
          QUERY_PARAMS_KEY,
          JSON.stringify({ invite: 'Partner', wallet: 'Stored', assetOut: 'BTC' }),
        );
        mockAuth = { isInitialized: false, session: undefined };
        const result = await renderProvider();
        expect(walletParam(ctx.params)).toBe('Partner');

        await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });

        expect(ctx.params.invite).toBeUndefined();
        // the dead token is removed through the SDK, which then drops the session
        expect(mockSetAuthToken).toHaveBeenCalledWith(undefined);
        expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
        await setAuth(result, { isInitialized: true, session: undefined });

        // the stored wallet is the same invitation for the API; it ends with the rest A stored (SEC-075)
        expect(walletParam(ctx.params)).toBeUndefined();
        expect(ctx.params.assetOut).toBeUndefined();
        expect(storedQueryParams()).toBeUndefined();
      });

      // the first reviewer's probe: the visit's own link survives a reload of the same visit
      it("keeps what this visit's own link stored for the next load, and nothing the expired identity stored", async () => {
        localStorage.setItem(
          QUERY_PARAMS_KEY,
          JSON.stringify({ wallet: 'Earlier', refcode: 'REF-EARLIER', assetOut: 'ETH' }),
        );
        window.history.pushState({}, '', '/buy?wallet=Partner&refcode=111-111&invite=Inv');
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        const first = await renderProvider();
        await sdkFollowsStoredToken(first);
        first.unmount();

        // load 2: a reload, the MetaMask timeout reload or a restored tab; the SDK reads the token store again
        window.history.pushState({}, '', '/buy');
        startSdkFromStoredToken();
        await renderProvider();

        expect(ctx.signInParams()).toEqual({
          wallet: 'Partner',
          refcode: '111-111',
          recommendationCode: undefined,
          invite: 'Inv',
        });
        expect(ctx.params.assetOut).toBeUndefined();
      });

      it('keeps nothing the expired identity stored for the next load when the address brought nothing', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Earlier', refcode: 'REF-EARLIER' }));
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        const first = await renderProvider();
        await sdkFollowsStoredToken(first);
        first.unmount();

        startSdkFromStoredToken();
        await renderProvider();

        expect(ctx.signInParams()).toEqual({
          wallet: undefined,
          refcode: undefined,
          recommendationCode: undefined,
          invite: undefined,
        });
        expect(storedQueryParams()).toBeUndefined();
      });

      // the second reviewer's probe: a trade reset merges the stored parameters, and its own `lang` keeps the account
      // change from dropping them; the parameters may be loaded before or after the expired session is read
      it.each([
        ['after', { isInitialized: true, isLoggedIn: false, session: expired }],
        ['before', { isInitialized: false, session: undefined }],
      ])(
        'sends none of the expired identity stored parameters after a trade reset loaded %s the session',
        async (_order, start) => {
          localStorage.setItem(
            QUERY_PARAMS_KEY,
            JSON.stringify({ wallet: 'Earlier', refcode: 'REF-EARLIER', recommendationCode: 'REC', assetOut: 'BTC' }),
          );
          window.history.pushState({}, '', '/buy?dfx-trade-reset=1&lang=de&refcode=REF-LINK');
          mockAuth = start;
          const result = await renderProvider();
          await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });
          await sdkFollowsStoredToken(result);

          expect(ctx.signInParams()).toEqual({
            wallet: undefined,
            refcode: 'REF-LINK',
            recommendationCode: undefined,
            invite: undefined,
          });
          expect(ctx.params.assetOut).toBeUndefined();
          expect(storedQueryParams()).toEqual(expect.objectContaining({ refcode: 'REF-LINK' }));
          expect(storedQueryParams()).not.toHaveProperty('wallet');
          expect(storedQueryParams()).not.toHaveProperty('recommendationCode');
          expect(storedQueryParams()).not.toHaveProperty('assetOut');
        },
      );

      // only the token this page read is removed: a session another tab opened meanwhile stays
      it.each([
        ['another tab signed in meanwhile', 'fresh-token-of-another-tab', EXPIRED_TOKEN],
        ['the SDK holds no token', EXPIRED_TOKEN, undefined],
      ])('removes no token when %s', async (_case, stored, held) => {
        localStorage.setItem(TOKEN_KEY, stored);
        mockHeldToken = held;
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        await renderProvider();

        expect(mockSetAuthToken).not.toHaveBeenCalled();
        expect(localStorage.getItem(TOKEN_KEY)).toBe(stored);
      });

      // what this page load's address brought stays, also when the expired identity had stored the same value
      it.each([
        ['', 'after', { isInitialized: true, isLoggedIn: false, session: expired }],
        ['', 'before', { isInitialized: false, session: undefined }],
        ['&dfx-trade-reset=1', 'after', { isInitialized: true, isLoggedIn: false, session: expired }],
        ['&dfx-trade-reset=1', 'before', { isInitialized: false, session: undefined }],
      ])(
        "keeps the address's own wallet that the expired identity stored as well (/buy?wallet=Partner%s, loaded %s the session)",
        async (reset, _order, start) => {
          localStorage.setItem(
            QUERY_PARAMS_KEY,
            JSON.stringify({ wallet: 'Partner', refcode: '111-111', assetOut: 'Old' }),
          );
          window.history.pushState({}, '', `/buy?wallet=Partner${reset}`);
          mockAuth = start;
          const result = await renderProvider();
          await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });
          await sdkFollowsStoredToken(result);

          expect(ctx.params.wallet).toBe('Partner');
          expect(ctx.params.refcode).toBeUndefined();
          expect(ctx.params.assetOut).toBeUndefined();
          expect(storedQueryParams()).toEqual({ wallet: 'Partner' });
        },
      );

      // the invitation of the expired session ends all the same, also once it was loaded
      it('ends the earlier invite while a session another tab signed in meanwhile stays', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier', assetOut: 'BTC' }));
        mockAuth = { isInitialized: false, session: undefined };
        const result = await renderProvider();
        expect(ctx.params.invite).toBe('Earlier');

        localStorage.setItem(TOKEN_KEY, 'fresh-token-of-another-tab');
        await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });

        expect(ctx.params.invite).toBeUndefined();
        expect(storedQueryParams()).toEqual({ assetOut: 'BTC' });
        expect(localStorage.getItem(TOKEN_KEY)).toBe('fresh-token-of-another-tab');
      });

      it('keeps the invite of this page load through a failed first sign-in for the retry', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier' }));
        window.history.pushState({}, '', '/buy?invite=Partner');
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        const result = await renderProvider();
        expect(walletParam(ctx.params)).toBe('Partner');

        // the failed sign-in logs out (wallet.context.tsx), which drops the expired session
        await setAuth(result, { isInitialized: true, session: undefined });

        expect(walletParam(ctx.params)).toBe('Partner');
        expect(storedQueryParams()).toEqual({ invite: 'Partner' });

        // the retry signs up with it, and that sign-in ends it
        await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });
        expect(ctx.params.invite).toBeUndefined();
        expect(storedQueryParams()).toBeUndefined();
      });

      // the order of the real app: the parameters are loaded before the auth context has read the expired token
      it('keeps the invite of this page load when the parameters were loaded before the session was read', async () => {
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier' }));
        window.history.pushState({}, '', '/buy?invite=Partner');
        mockAuth = { isInitialized: false, session: undefined };
        const result = await renderProvider();
        expect(walletParam(ctx.params)).toBe('Partner');

        await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });

        expect(walletParam(ctx.params)).toBe('Partner');
        expect(storedQueryParams()).toEqual({ invite: 'Partner' });
      });

      // a stored `wallet` of A's visit is an invitation as well: the API sees only `wallet`
      it('ends the wallet and codes an earlier visit stored once the SDK dropped the dead session', async () => {
        localStorage.setItem(
          QUERY_PARAMS_KEY,
          JSON.stringify({ wallet: 'Earlier', refcode: 'REF-EARLIER', recommendationCode: 'REC', assetOut: 'BTC' }),
        );
        mockAuth = { isInitialized: false, session: undefined };
        const result = await renderProvider();
        expect(walletParam(ctx.params)).toBe('Earlier');

        await setAuth(result, { isInitialized: true, isLoggedIn: false, session: expired });
        await setAuth(result, { isInitialized: true, session: undefined });

        expect(ctx.signInParams()).toEqual({
          wallet: undefined,
          refcode: undefined,
          recommendationCode: undefined,
          invite: undefined,
        });
        expect(storedQueryParams()).toBeUndefined();
      });

      it('leaves the parameters alone when there is no invitation', async () => {
        window.history.pushState({}, '', '/buy?wallet=Link');
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        await renderProvider();

        expect(ctx.params.wallet).toBe('Link');
        expect(storedQueryParams()).toEqual({ wallet: 'Link' });
      });

      // SEC-076: the widget's invite is its own mount's, and the host page's storage stays as it is
      it('keeps the invite of a widget and leaves the host page storage alone', async () => {
        const attributes = { invite: 'Partner', wallet: 'Widget' };
        localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'HostPage' }));
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        const getItem = jest.spyOn(Storage.prototype, 'getItem');
        try {
          await renderProvider(attributes);

          // it does not even read the host page's stored parameters
          expect(getItem).not.toHaveBeenCalledWith(QUERY_PARAMS_KEY);
        } finally {
          getItem.mockRestore();
        }
        expect(ctx.params).toEqual(attributes);
        expect(storedQueryParams()).toEqual({ invite: 'HostPage' });
      });
    });
  });

  describe('pending invite on the DFX API (pendingInvite)', () => {
    beforeEach(() => {
      setInviteSwitches({ invitation: true, pendingInvite: true });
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
      // the logout of a sign-in that replaces the session in one flow: that sign-in still carries this page load's own
      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBe(KEY);
    });

    it('keeps no key for a replacing sign-in when another account took over before the DFX API answered', async () => {
      let answerRegistration: (answer: { key: string; expires: string }) => void = () => undefined;
      mockCall.mockReturnValue(new Promise((resolve) => (answerRegistration = resolve)));
      window.history.pushState({}, '', '/buy?invite=Partner');
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });
      await act(async () => {
        answerRegistration({ key: KEY, expires: EXPIRES });
      });
      await settle();

      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBeUndefined();
      expect(ctx.signInParams(true).invite).toBeUndefined();
    });

    // the connect flow logs the session out and signs the next account in at once (connect-base.tsx)
    it('gives a sign-in that replaces the session only the key and invite of this page load own link', async () => {
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      window.history.pushState({}, '', '/buy?invite=Partner');
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      await settle();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(ctx.signInParams().invite).toBeUndefined();
      expect(ctx.signInParams(true).invite).toBe('Partner');
      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBe(KEY);
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();

      // the sign-in that carried it ends it for good
      await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });
      expect(ctx.signInParams(true).invite).toBeUndefined();
      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBeUndefined();
    });

    // passkey-wallet.spec.ts: the passkey wallet signs in for the invitation over the session the launch link brought
    it('keeps the key of a launch link through the session it brought, and ends the earlier key', async () => {
      let answerRegistration: (answer: { key: string; expires: string }) => void = () => undefined;
      mockCall.mockImplementation(({ method }: { method: string }) =>
        method === 'POST'
          ? new Promise((resolve) => (answerRegistration = resolve))
          : Promise.resolve({ status: 'Pending' }),
      );
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      window.history.pushState({}, '', `/buy?invite=Partner&session=${LAUNCH_TOKEN}`);
      const result = await renderProvider();
      await settle();

      mockHeldToken = LAUNCH_TOKEN;
      await setAuth(result, { isInitialized: true, session: { account: 3, address: '0xm' } });
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();

      await act(async () => {
        answerRegistration({ key: KEY, expires: EXPIRES });
      });
      await settle();

      expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
      expect(ctx.invitePending).toBe(true);
      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBe(KEY);
      expect(ctx.signInParams(true).invite).toBe('Partner');

      // the passkey wallet's sign-in carried it: it ends for good
      mockHeldToken = 'token-of-the-passkey-wallet';
      await setAuth(result, { isInitialized: true, session: { account: 4, address: 'bc1qp' } });
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
      expect(ctx.invitePending).toBe(false);
      await expect(ctx.inviteKeyForSignIn(true)).resolves.toBeUndefined();
      expect(ctx.signInParams(true).invite).toBeUndefined();
    });

    it('ends the key an earlier visit left when the session of a launch link without an invite opens', async () => {
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      window.history.pushState({}, '', `/buy?session=${LAUNCH_TOKEN}`);
      const result = await renderProvider();
      await settle();
      expect(ctx.inviteKey).toBe(EARLIER_KEY);

      mockHeldToken = LAUNCH_TOKEN;
      await setAuth(result, { isInitialized: true, session: { account: 3, address: '0xm' } });

      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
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

    describe('a session that had already expired at the start', () => {
      const expired = { account: 1, address: '0xa' };

      beforeEach(() => {
        localStorage.setItem(TOKEN_KEY, EXPIRED_TOKEN);
        mockHeldToken = EXPIRED_TOKEN;
      });

      // A's session expired while the app was closed; B signs in right after the start on the same device
      it('deletes the key an earlier visit left, so the next account signs in without it', async () => {
        localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        await renderProvider();
        await settle();

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        expect(ctx.inviteKey).toBeUndefined();
        expect(ctx.invitePending).toBe(false);
        await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
      });

      it('keeps the key of this page load through a failed first sign-in for the retry', async () => {
        localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
        window.history.pushState({}, '', '/buy?invite=Partner');
        mockAuth = { isInitialized: true, isLoggedIn: false, session: expired };
        const result = await renderProvider();
        await settle();
        await expect(ctx.inviteKeyForSignIn()).resolves.toBe(KEY);

        // the failed sign-in logs out (wallet.context.tsx), which drops the expired session
        await setAuth(result, { isInitialized: true, session: undefined });

        expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(KEY);
        expect(ctx.invitePending).toBe(true);
        expect(walletParam(ctx.params)).toBe('Partner');
        await expect(ctx.inviteKeyForSignIn()).resolves.toBe(KEY);

        // the retry signs up with it, and that sign-in ends it
        await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });
        expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
        await expect(ctx.inviteKeyForSignIn()).resolves.toBeUndefined();
      });
    });
  });

  // An unknown answer of the DFX API deletes nothing (invite-switches.ts), but a change of the session is no unknown
  // answer: what the earlier identity left ends all the same.
  describe('switches of the DFX API unknown (its request fails)', () => {
    beforeEach(() => {
      setInviteSwitches(undefined);
      mockCall.mockRejectedValue({ statusCode: 503 });
    });

    it('ends the stored invite and the key when the SDK drops the session', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      await settle();
      // unknown: nothing is read, nothing is deleted
      expect(ctx.params.invite).toBeUndefined();
      expect(storedQueryParams()).toEqual({ invite: 'Partner' });
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBe(EARLIER_KEY);

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(storedQueryParams()).toBeUndefined();
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
    });

    it('ends the stored invite and the key when another account takes over the session', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Partner' }));
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      mockAuth = { isInitialized: true, session: { account: 1, address: '0xa' } };
      const result = await renderProvider();
      await settle();

      await setAuth(result, { isInitialized: true, session: { account: 2, address: '0xb' } });

      expect(storedQueryParams()?.invite).toBeUndefined();
      expect(localStorage.getItem(INVITE_KEY_KEY)).toBeNull();
    });
  });
});
