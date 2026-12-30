// SEC-075: the mail, KYC data and special code of a link are never stored for a later visit, values an older version
// stored are dropped before they are read, and parameters an earlier visit stored are dropped when the signed-in
// account changes. On develop before the fix, the "never stored", "dropped" and "account change" cases fail.

const mockReadBalances = jest.fn();
let mockSession: { isInitialized: boolean; isLoggedIn: boolean; availableBlockchains?: string[] };
let mockAuth: { isInitialized: boolean; session?: { account: number } };
// the pending-invite requests stay unanswered here (set in beforeEach: Jest resets mocks)
const mockCall = jest.fn();
// getInviteConfig of the package sends this request
const mockGetInviteConfig = () => mockCall({ url: 'auth/invite/config', method: 'GET', token: false });

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { Bitcoin: 'Bitcoin', Ethereum: 'Ethereum' },
  useSessionContext: () => mockSession,
  // a session these cases set is a live one (SEC-275 treats an expired session at the start apart)
  useAuthContext: () => ({ isLoggedIn: Boolean(mockAuth.session), ...mockAuth }),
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
import { InviteSwitches, setInviteSwitches } from '../util/invite-switches';

let inviteSwitches: InviteSwitches = { invitation: true, pendingInvite: true };

function switchInvite(change: Partial<InviteSwitches>) {
  inviteSwitches = { ...inviteSwitches, ...change };
  setInviteSwitches(inviteSwitches);
}

type Context = ReturnType<typeof useAppHandlingContext>;

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const REDIRECT_URI_KEY = 'dfx.srv.redirectUri';

const ACCOUNT_LINK =
  '/kyc?mail=attacker@example.com&account-type=Personal&first-name=Eve&last-name=Mallory&street=Main&house-number=1' +
  '&zip=8000&city=Zurich&country=CH&phone=%2B41790000000&organization-name=Evil%20AG&organization-street=Side' +
  '&organization-house-number=2&organization-zip=8001&organization-city=Zug&organization-country=CH' +
  '&special-code=FEE0';

let ctx: Context;

function Probe() {
  ctx = useAppHandlingContext();
  return null;
}

function provider(params?: AppParams): JSX.Element {
  const router = { state: { location: { pathname: '/' } }, navigate: jest.fn() } as unknown as Router;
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

function storedQueryParams(): AppParams | undefined {
  const value = localStorage.getItem(QUERY_PARAMS_KEY);
  return value ? JSON.parse(value) : undefined;
}

describe('AppHandlingContextProvider account-changing link parameters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCall.mockImplementation(() => new Promise(() => undefined));
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');
    mockSession = { isInitialized: true, isLoggedIn: false, availableBlockchains: [] };
    mockAuth = { isInitialized: true, session: undefined };
    // the switches of the DFX API, set by the cases themselves; preset, so the provider does not ask for them
    switchInvite({ invitation: true, pendingInvite: true });
  });

  describe('never stored', () => {
    it('keeps the mail, KYC data and special code of the link for this visit only', async () => {
      window.history.pushState({}, '', `${ACCOUNT_LINK}&asset-out=BTC`);

      await renderProvider();

      expect(ctx.params).toMatchObject({
        mail: 'attacker@example.com',
        accountType: 'Personal',
        firstName: 'Eve',
        organizationCountry: 'CH',
        specialCode: 'FEE0',
        assetOut: 'BTC',
      });
      expect(storedQueryParams()).toEqual({ assetOut: 'BTC' });
    });

    it('stores nothing for a link with only account-changing parameters', async () => {
      window.history.pushState({}, '', ACCOUNT_LINK);

      await renderProvider();

      expect(ctx.params.mail).toBe('attacker@example.com');
      expect(storedQueryParams()).toBeUndefined();
    });

    it('stores nothing when the account changes and the store is empty', async () => {
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params).toEqual({});
    });

    it('does not store account-changing parameters set later in the visit', async () => {
      await renderProvider();

      act(() => ctx.setParams({ mail: 'customer@example.com', phone: '+41790000000', assetIn: 'EUR' }));

      expect(ctx.params).toMatchObject({ mail: 'customer@example.com', phone: '+41790000000', assetIn: 'EUR' });
      expect(storedQueryParams()).toEqual({ assetIn: 'EUR' });
    });
  });

  describe('values an older version stored', () => {
    it('drops them before the stored parameters are read', async () => {
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ wallet: 'Stored', mail: 'a@example.com', accountType: 'Personal', specialCode: 'FEE0' }),
      );

      await renderProvider();

      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      expect(ctx.params.wallet).toBe('Stored');
      expect(ctx.params.mail).toBeUndefined();
      expect(ctx.params.accountType).toBeUndefined();
      expect(ctx.params.specialCode).toBeUndefined();
    });

    // SEC-076: a widget takes nothing from the host page's storage and does not rewrite it
    it('neither reads nor rewrites them on a widget mount', async () => {
      const earlier = JSON.stringify({ wallet: 'Stored', firstName: 'Eve' });
      localStorage.setItem(QUERY_PARAMS_KEY, earlier);

      await renderProvider({ wallet: 'Partner' });

      expect(ctx.params).toEqual({ wallet: 'Partner' });
      expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBe(earlier);
    });

    it('leaves stored parameters without such values as they are', async () => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Stored' }));
      const setItem = jest.spyOn(Storage.prototype, 'setItem');

      await renderProvider();

      expect(setItem).not.toHaveBeenCalledWith(QUERY_PARAMS_KEY, expect.anything());
      expect(storedQueryParams()).toEqual({ wallet: 'Stored' });
      setItem.mockRestore();
    });

    it('starts without stored parameters and keeps the parameters of the visit at a login', async () => {
      const result = await renderProvider();
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      expect(storedQueryParams()).toEqual({ assetIn: 'EUR' });
      expect(sessionStorage.getItem(REDIRECT_URI_KEY)).toBeNull();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(ctx.params.assetIn).toBe('EUR');
      expect(storedQueryParams()).toBeUndefined();
    });
  });

  describe('change of the signed-in account', () => {
    beforeEach(() => {
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Earlier', refcode: '000-111' }));
    });

    it('drops the parameters an earlier visit stored when another account signs in over an expired session', async () => {
      // the SDK decodes an expired stored token into a session, but isLoggedIn never becomes true for it
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();
      expect(storedQueryParams()).toEqual({ wallet: 'Earlier', refcode: '000-111' });
      expect(ctx.params).toMatchObject({ wallet: 'Earlier', refcode: '000-111' });

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.wallet).toBeUndefined();
      expect(ctx.params.refcode).toBeUndefined();
    });

    it('drops them on the first login of a visit without a session', async () => {
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.wallet).toBeUndefined();
    });

    // after a login the screens store the parameters again (e.g. the blockchain of the selected address), which
    // would bring the earlier visit's values back if they stayed in the parameters
    it('keeps the values this visit set itself and does not store the earlier ones again', async () => {
      const result = await renderProvider();
      act(() => ctx.setParams({ assetIn: 'EUR', wallet: 'Mine' }));

      await setAuth(result, { isInitialized: true, session: { account: 2 } });
      act(() => ctx.setParams({ blockchain: 'Ethereum' }));

      expect(ctx.params).toMatchObject({ assetIn: 'EUR', wallet: 'Mine', blockchain: 'Ethereum' });
      expect(ctx.params.refcode).toBeUndefined();
      expect(storedQueryParams()).toEqual({ assetIn: 'EUR', wallet: 'Mine', blockchain: 'Ethereum' });
    });

    it('drops the restored values only once, at the first change of the account', async () => {
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();
      await setAuth(result, { isInitialized: true, session: { account: 2 } });
      act(() => ctx.setParams({ assetIn: 'EUR' }));

      await setAuth(result, { isInitialized: true, session: { account: 3 } });

      expect(ctx.params.assetIn).toBe('EUR');
      expect(storedQueryParams()).toBeUndefined();
    });

    it('drops them when the session ends', async () => {
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: undefined });

      expect(storedQueryParams()).toBeUndefined();
    });

    it('stores nothing when the account changes and no parameters are stored', async () => {
      localStorage.removeItem(QUERY_PARAMS_KEY);
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.invite).toBeUndefined();
    });

    it('keeps them while the same account stays signed in', async () => {
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 1 } });

      expect(storedQueryParams()).toEqual({ wallet: 'Earlier', refcode: '000-111' });
    });

    it('takes the first account it sees after the start as the one of the stored parameters', async () => {
      mockAuth = { isInitialized: false, session: undefined };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 1 } });

      expect(storedQueryParams()).toEqual({ wallet: 'Earlier', refcode: '000-111' });
    });

    it('keeps the parameters the address of this page load brought, whoever signs in', async () => {
      window.history.pushState({}, '', '/buy?wallet=Partner&asset-out=BTC');
      const result = await renderProvider();
      expect(storedQueryParams()).toEqual({ wallet: 'Partner', assetOut: 'BTC' });

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toEqual({ wallet: 'Partner', assetOut: 'BTC' });
      expect(ctx.params).toMatchObject({ wallet: 'Partner', assetOut: 'BTC' });
    });

    // SEC-275: the invitation ends with the change of the account as well
    it('drops a stored invitation with the rest at the change of the account', async () => {
      switchInvite({ invitation: true, pendingInvite: false });
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Earlier', invite: 'Partner' }));
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();
      expect(ctx.params).toMatchObject({ wallet: 'Earlier', invite: 'Partner' });

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.invite).toBeUndefined();
      expect(ctx.params.wallet).toBeUndefined();
    });

    it('keeps no invitation through the change of the account while the invitation link is switched off', async () => {
      switchInvite({ invitation: false });
      localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ wallet: 'Earlier', invite: 'Partner' }));
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.invite).toBeUndefined();
    });

    it('leaves the host page storage alone for a widget when the account changes (SEC-076)', async () => {
      // attributes with nothing storable, so the account change reaches the widget guard
      const attributes = { mail: 'customer@example.com' };
      const earlier = localStorage.getItem(QUERY_PARAMS_KEY);
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider(attributes);

      await setAuth(result, { isInitialized: true, session: { account: 2 } }, attributes);

      expect(localStorage.getItem(QUERY_PARAMS_KEY)).toBe(earlier);
      expect(ctx.params).toEqual(attributes);
    });

    it('drops them for a page load whose address brought only account-changing parameters', async () => {
      window.history.pushState({}, '', '/?mail=attacker@example.com');
      const result = await renderProvider();

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
    });

    // parameters that loadQueryParams does not store do not count as the address's own either
    it.each([
      ['only the bank-account parameter', '/sell?bank-account=DE89370400440532013000', true, false],
      ['only an empty invite', '/?invite=', true, false],
      ['only an invite while the invitation link is switched off', '/?invite=Partner', false, false],
      ['only an invite while the DFX API keeps it', '/?invite=Partner', true, true],
    ])('drops them for a page load whose address brought %s', async (_, url, invitation, pendingInvite) => {
      switchInvite({ invitation, pendingInvite });
      window.history.pushState({}, '', url);
      mockAuth = { isInitialized: true, session: { account: 1 } };
      const result = await renderProvider();
      expect(ctx.params).toMatchObject({ wallet: 'Earlier', refcode: '000-111' });

      await setAuth(result, { isInitialized: true, session: { account: 2 } });

      expect(storedQueryParams()).toBeUndefined();
      expect(ctx.params.wallet).toBeUndefined();
      expect(ctx.params.refcode).toBeUndefined();
    });
  });
});
