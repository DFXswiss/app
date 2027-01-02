// SEC-275 through the real connect flow: ConnectBase logs the live session A out and signs B in within one call, with
// the real wallet context and the real app-handling context; only the SDK, the wallets and the API are faked. What an
// earlier visit stored never reaches B's sign-in; the invitation this page load's own link brought does.

type MockAuthState = { session?: { account: number; address: string }; isLoggedIn: boolean };

const mockAuthStore = {
  state: { isLoggedIn: false } as MockAuthState,
  listeners: new Set<() => void>(),
  set(state: MockAuthState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  },
};

function mockUseAuth(): MockAuthState {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useSyncExternalStore } = require('react');
  return useSyncExternalStore(
    (listener: () => void) => {
      mockAuthStore.listeners.add(listener);
      return () => mockAuthStore.listeners.delete(listener);
    },
    () => mockAuthStore.state,
  );
}

const mockLogout = jest.fn();
const mockAuthenticate = jest.fn();
const mockAuthenticateWithChallenge = jest.fn();
const mockCall = jest.fn();
// getInviteConfig of the package sends this request
const mockGetInviteConfig = () => mockCall({ url: 'auth/invite/config', method: 'GET', token: false });

jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: { METAMASK: 'MetaMask', RABBY: 'Rabby', WALLET_BROWSER: 'WalletBrowser' },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  Utils: { isJwt: () => false },
  useAuthContext: () => ({ isInitialized: true, ...mockUseAuth() }),
  useSessionContext: () => ({
    isInitialized: true,
    isLoggedIn: mockUseAuth().isLoggedIn,
    availableBlockchains: [],
    logout: (...args: unknown[]) => mockLogout(...args),
    authenticate: (...args: unknown[]) => mockAuthenticate(...args),
  }),
  useApiSession: () => ({ updateSession: jest.fn() }),
  useUserContext: () => ({ reloadUser: jest.fn(), addSpecialCode: jest.fn() }),
  useApi: () => ({ call: mockCall }),
  useAuth: () => ({ getInviteConfig: mockGetInviteConfig }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('browser-lang', () => ({ __esModule: true, default: () => 'en' }));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/sign-in-challenge.hook', () => ({
  signsStaticMessage: () => false,
  useSignInChallenge: () => ({
    getSignInfo: () => Promise.resolve({ message: 'sign this' }),
    // The app's own call sends every sign-in. One without a challenge and an invite key sends the plain sign-in: the
    // tests name that one mockAuthenticate, with its nine arguments.
    authenticate: (...args: unknown[]) =>
      args.slice(9, 13).some(Boolean) ? mockAuthenticateWithChallenge(...args) : mockAuthenticate(...args.slice(0, 9)),
  }),
}));

jest.mock('../components/home/wallet/passkey-lock', () => ({ lockOpenPasskey: jest.fn() }));

jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

jest.mock('../contexts/balance.context', () => ({ useBalanceContext: () => ({ readBalances: jest.fn() }) }));

jest.mock('../hooks/iframe.hook', () => ({ useIframe: () => ({ isUsedByIframe: false, sendMessage: jest.fn() }) }));

jest.mock('../components/home/install-hint', () => ({ InstallHint: () => null }));
jest.mock('../components/home/sign-hint', () => ({ SignHint: () => null }));

import { act, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import type { DataRouter as Router } from 'react-router-dom';
import { ConnectBase } from '../components/home/connect-base';
import { ConnectContentProps } from '../components/home/connect-shared';
import { AppHandlingContextProvider } from '../contexts/app-handling.context';
import { WalletContextProvider, WalletType } from '../contexts/wallet.context';
import { FeatureFlags } from '../config/feature-flags';

// These cases pin what the sign-in of the earlier path sends: the plain sign-in or the one with an invite key. With
// walletLoginResilience the guarded login sends the same values (wallet-context.test.tsx, connect-base.test.tsx).
const resilience = FeatureFlags.walletLoginResilience;
beforeAll(() => {
  FeatureFlags.walletLoginResilience = false;
});
afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});
import { setInviteSwitches } from '../util/invite-switches';

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const EARLIER_KEY = 'Y'.repeat(43);
const A = { account: 1, address: '0xa' };
const B_ADDRESS = '0xb';

let content: ConnectContentProps | undefined;

function renderFlow() {
  const router = { state: { location: { pathname: '/' } }, navigate: jest.fn() } as unknown as Router;
  return render(
    <AppHandlingContextProvider isWidget={false} router={router}>
      <WalletContextProvider router={router}>
        <ConnectBase
          rootRef={createRef<HTMLDivElement>()}
          wallet={WalletType.META_MASK}
          blockchain={'Ethereum' as never}
          isConnect={false}
          isSupported={() => true}
          getAccount={() => Promise.resolve({ address: B_ADDRESS, signature: 'signature-b' })}
          signMessage={jest.fn()}
          renderContent={(props) => {
            content = props;
            return <div />;
          }}
          onLogin={jest.fn()}
          onCancel={jest.fn()}
          onSwitch={jest.fn()}
        />
      </WalletContextProvider>
    </AppHandlingContextProvider>,
  );
}

async function openPage(): Promise<void> {
  await act(async () => {
    renderFlow();
  });
  await waitFor(() => expect(content).toBeDefined());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function connectB(): Promise<void> {
  await act(async () => {
    await content?.connect();
  });
}

async function openPageAndConnectB(): Promise<void> {
  await openPage();
  await connectB();
}

// what the sign-in of B sent next to its credentials, whichever way it went to the API (`attempt` 1 is a retry)
function sentByB(attempt = 0): { wallet?: string; refcode?: string; recommendationCode?: string; inviteKey?: string } {
  const plain = mockAuthenticate.mock.calls.filter(([address]) => address === B_ADDRESS)[attempt];
  const withChallenge = mockAuthenticateWithChallenge.mock.calls.filter(([address]) => address === B_ADDRESS)[attempt];
  const call = plain ?? withChallenge;
  if (!call) throw new Error('B did not sign in');
  const sent = { wallet: call[4], refcode: call[5], recommendationCode: call[7] };
  return plain ? sent : { ...sent, inviteKey: call[10] };
}

// B's first sign-in fails after ConnectBase logged A out (a refused signature or an API error); the retry signs B in
function refuseFirstSignIn(): void {
  let refused = false;
  const signIn = async () => {
    if (!refused) {
      refused = true;
      throw new Error('signature refused');
    }
    mockAuthStore.set({ session: { account: 2, address: B_ADDRESS }, isLoggedIn: true });
    return 'session-b';
  };
  mockAuthenticate.mockImplementation(signIn);
  mockAuthenticateWithChallenge.mockImplementation(signIn);
}

// The switches of the invitation flow, as the DFX API reports them (GET auth/invite/config); preset, so the provider
// sends no request for them (invite-switches.ts).
describe('the connect flow over a live session of another account (SEC-275)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    content = undefined;
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');
    setInviteSwitches({ invitation: true, pendingInvite: false });
    mockAuthStore.set({ session: A, isLoggedIn: true });
    mockLogout.mockImplementation(async () => mockAuthStore.set({ isLoggedIn: false }));
    const signIn = async () => {
      mockAuthStore.set({ session: { account: 2, address: B_ADDRESS }, isLoggedIn: true });
      return 'session-b';
    };
    mockAuthenticate.mockImplementation(signIn);
    mockAuthenticateWithChallenge.mockImplementation(signIn);
    mockCall.mockImplementation(({ method }: { method: string }) =>
      Promise.resolve(method === 'POST' ? { key: KEY, expires: '2026-12-19T00:00:00.000Z' } : { status: 'Pending' }),
    );
  });

  afterEach(() => {
    setInviteSwitches(undefined);
  });

  const NOTHING = { wallet: undefined, refcode: undefined, recommendationCode: undefined };

  it('sends B no invite an earlier visit stored on the device (pendingInvite off)', async () => {
    setInviteSwitches({ invitation: true, pendingInvite: false });
    localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: 'Earlier' }));

    await openPageAndConnectB();

    expect(mockLogout).toHaveBeenCalled();
    expect(sentByB()).toEqual(NOTHING);
  });

  it('sends B no key an earlier visit left on the device (pendingInvite on)', async () => {
    setInviteSwitches({ invitation: true, pendingInvite: true });
    localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);

    await openPageAndConnectB();

    expect(sentByB()).toEqual(NOTHING);
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
  });

  // the API sees only `wallet`: a stored `wallet` of an earlier visit is the same invitation
  it.each([false, true])(
    'sends B no wallet, ref code or recommendation code an earlier visit stored (pendingInvite %p)',
    async (pendingInvite) => {
      setInviteSwitches({ invitation: true, pendingInvite });
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ wallet: 'Earlier', refcode: 'REF-EARLIER', recommendationCode: 'REC-EARLIER' }),
      );

      await openPageAndConnectB();

      expect(sentByB()).toEqual(NOTHING);
    },
  );

  it.each([false, true])('sends B what this page load own link brought (pendingInvite %p)', async (pendingInvite) => {
    setInviteSwitches({ invitation: true, pendingInvite });
    localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
    window.history.pushState({}, '', '/?invite=Partner&wallet=Link&refcode=REF-LINK&recommendation-code=REC-LINK');

    await openPageAndConnectB();

    const link = { wallet: 'Partner', refcode: 'REF-LINK', recommendationCode: 'REC-LINK' };
    expect(sentByB()).toEqual(pendingInvite ? { ...link, inviteKey: KEY } : link);
  });

  // the first reviewer's probe: A opens the link, A's session expires, B connects
  it.each([false, true])(
    'sends B nothing of the link A opened once A session expired (pendingInvite %p)',
    async (pendingInvite) => {
      setInviteSwitches({ invitation: true, pendingInvite });
      window.history.pushState({}, '', '/?invite=Partner');
      await openPage();

      // the SDK keeps the expired session set, no longer logged in
      await act(async () => mockAuthStore.set({ session: A, isLoggedIn: false }));
      await connectB();

      expect(sentByB()).toEqual(NOTHING);
    },
  );

  // the second reviewer's probe: the retry finds no session any more, and still replaces A's
  it.each([false, true])(
    'sends this page load own link again on the retry after a failed sign-in logged A out (pendingInvite %p)',
    async (pendingInvite) => {
      setInviteSwitches({ invitation: true, pendingInvite });
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      window.history.pushState({}, '', '/?invite=Partner&wallet=Link&refcode=REF-LINK&recommendation-code=REC-LINK');
      refuseFirstSignIn();
      await openPage();

      await connectB();
      expect(mockLogout).toHaveBeenCalled();
      expect(mockAuthStore.state.isLoggedIn).toBe(false);
      await connectB();

      const link = { wallet: 'Partner', refcode: 'REF-LINK', recommendationCode: 'REC-LINK' };
      const sent = pendingInvite ? { ...link, inviteKey: KEY } : link;
      expect(sentByB(0)).toEqual(sent);
      expect(sentByB(1)).toEqual(sent);
    },
  );

  // the replacement ends with the sign-in that succeeded: after a logout, a later sign-in of the same step carries nothing
  it('sends no link values with a later sign-in of the same step once the replacing one succeeded', async () => {
    setInviteSwitches({ invitation: true, pendingInvite: false });
    window.history.pushState({}, '', '/?invite=Partner&wallet=Link&refcode=REF-LINK&recommendation-code=REC-LINK');
    await openPageAndConnectB();
    expect(sentByB(0)).toEqual({ wallet: 'Partner', refcode: 'REF-LINK', recommendationCode: 'REC-LINK' });

    await act(async () => mockAuthStore.set({ isLoggedIn: false }));
    await connectB();

    expect(sentByB(1)).toEqual(NOTHING);
  });

  // the opposite risk: the kept replacement sends this page load's own values only, never stored ones
  it.each([false, true])(
    'sends nothing an earlier visit or A stored on the retry after a failed sign-in logged A out (pendingInvite %p)',
    async (pendingInvite) => {
      setInviteSwitches({ invitation: true, pendingInvite });
      localStorage.setItem(INVITE_KEY_KEY, EARLIER_KEY);
      localStorage.setItem(
        QUERY_PARAMS_KEY,
        JSON.stringify({ invite: 'Earlier', wallet: 'Earlier', refcode: 'REF-EARLIER', recommendationCode: 'REC' }),
      );
      refuseFirstSignIn();
      await openPage();

      await connectB();
      await connectB();

      expect(sentByB(0)).toEqual(NOTHING);
      expect(sentByB(1)).toEqual(NOTHING);
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
    },
  );
});
