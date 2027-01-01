// /wallet/new (switch walletNewEntry) keeps the invitation of its link up to the DFX API: the real app-handling and
// wallet contexts and the real ConnectWrapper decide what the new wallet's first DFX sign-in carries; only the SDK, the
// signer and the API are faked. The registration itself (wallet-api) is not part of this path: the wallet's first DFX
// sign-in after it is (passkey-dfx-account.ts, connect). Synthetic values only.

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
const mockSign = jest.fn();

jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: {
    METAMASK: 'MetaMask',
    RABBY: 'Rabby',
    WALLET_BROWSER: 'WalletBrowser',
    WEB_WALLET: 'WebWallet',
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  Utils: { isJwt: () => false },
  useAuthContext: () => ({ isInitialized: true, getAuthToken: () => undefined, ...mockUseAuth() }),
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

// The wallet package signs the DFX login text of the new wallet's login address on the device.
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  LoginMessageMismatchError: class LoginMessageMismatchError extends Error {},
  LoginAutoSigner: class LoginAutoSigner {
    sign(...args: unknown[]): Promise<string> {
      return mockSign(...args);
    }
  },
}));

jest.mock('browser-lang', () => ({ __esModule: true, default: () => 'en' }));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

// The wallet types the DFX API names in its sign info; an older API names none.
let mockWalletTypes: string[] | undefined;
jest.mock('../hooks/sign-in-challenge.hook', () => ({
  signsStaticMessage: () => false,
  useSignInChallenge: () => ({
    getSignInfo: () => Promise.resolve({ message: 'sign this', walletTypes: mockWalletTypes }),
    authenticate: (...args: unknown[]) => mockAuthenticateWithChallenge(...args),
  }),
}));

jest.mock('../components/home/wallet/passkey-lock', () => ({ lockOpenPasskey: jest.fn() }));
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));
jest.mock('../contexts/balance.context', () => ({ useBalanceContext: () => ({ readBalances: jest.fn() }) }));
jest.mock('../hooks/iframe.hook', () => ({ useIframe: () => ({ isUsedByIframe: false, sendMessage: jest.fn() }) }));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => ({ scrollRef: { current: null } }) }));
jest.mock('../components/home/wallet-trade', () => ({ WalletTrade: () => null, WalletBuyPreload: () => null }));

// The passkey screen as ConnectWrapper renders it: what it hands over (invitation, invite) and the new wallet's first
// DFX sign-in with the real hook, as the desk runs it once the registration opened the wallet.
const mockProbe: { invitation?: boolean; invite?: string; connect?: () => Promise<void> } = {};
jest.mock('../components/home/wallet/connect-passkey', () => ({
  __esModule: true,
  default: function MockConnectPasskey({ invitation, invite }: { invitation?: boolean; invite?: string }) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { usePasskeyDfxAccount } = require('../components/home/wallet/passkey-dfx-account');
    const account = usePasskeyDfxAccount(invitation);
    const keys = { bitcoinAddress: () => ({ address: 'bcrt1qnewwallet' }) };
    mockProbe.invitation = invitation;
    mockProbe.invite = invite;
    mockProbe.connect = () => account.connect(keys, false);
    return <div data-testid="passkey" />;
  },
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import type { DataRouter as Router } from 'react-router-dom';
import { ConnectWrapper } from '../components/home/connect-wrapper';
import { FeatureFlags } from '../config/feature-flags';
import { AppHandlingContextProvider } from '../contexts/app-handling.context';
import { WalletContextProvider, WalletType } from '../contexts/wallet.context';
import { setInviteSwitches } from '../util/invite-switches';

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const INVITE_KEY_KEY = 'dfx.srv.inviteKey';
const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
// A synthetic invitation code, the wallet name of a referrer; no real name and no code of a real partner.
const INVITE = 'Synthetic Referrer 01';
const NEW_WALLET = 'bcrt1qnewwallet';

const configured = { resilience: FeatureFlags.walletLoginResilience, entry: FeatureFlags.walletNewEntry };
beforeAll(() => {
  FeatureFlags.walletLoginResilience = false;
  FeatureFlags.walletNewEntry = true;
});
afterAll(() => {
  FeatureFlags.walletLoginResilience = configured.resilience;
  FeatureFlags.walletNewEntry = configured.entry;
});

function renderEntry(pathname: string) {
  const router = { state: { location: { pathname } }, navigate: jest.fn() } as unknown as Router;
  return render(
    <AppHandlingContextProvider isWidget={false} router={router}>
      <WalletContextProvider router={router}>
        <ConnectWrapper
          rootRef={createRef<HTMLDivElement>()}
          wallet={WalletType.PASSKEY}
          isConnect={false}
          onLogin={jest.fn()}
          onCancel={jest.fn()}
          onSwitch={jest.fn()}
        />
      </WalletContextProvider>
    </AppHandlingContextProvider>,
  );
}

async function openPage(url: string): Promise<ReturnType<typeof renderEntry>> {
  window.history.pushState({}, '', url);
  let view: ReturnType<typeof renderEntry> | undefined;
  await act(async () => {
    view = renderEntry(new URL(url, 'https://app.example').pathname);
  });
  await waitFor(() => expect(screen.getByTestId('passkey')).toBeInTheDocument());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return view as ReturnType<typeof renderEntry>;
}

// what the new wallet's DFX sign-in sent next to its credentials, whichever way it went to the API
function sentByNewWallet(): { wallet?: string; inviteKey?: string } {
  const plain = mockAuthenticate.mock.calls.find(([address]) => address === NEW_WALLET);
  const withChallenge = mockAuthenticateWithChallenge.mock.calls.find(([address]) => address === NEW_WALLET);
  const call = plain ?? withChallenge;
  if (!call) throw new Error('the new wallet did not sign in');
  return plain ? { wallet: call[4] } : { wallet: call[4], inviteKey: call[10] };
}

async function signInNewWallet(): Promise<void> {
  await act(async () => {
    await mockProbe.connect?.();
  });
}

describe('/wallet/new keeps the invitation of its link up to the DFX API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWalletTypes = undefined;
    for (const key of Object.keys(mockProbe)) delete mockProbe[key as keyof typeof mockProbe];
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');
    mockAuthStore.set({ isLoggedIn: false });
    mockSign.mockResolvedValue('signature-of-the-new-wallet');
    const signIn = async () => {
      mockAuthStore.set({ session: { account: 9, address: NEW_WALLET }, isLoggedIn: true });
      return 'session-new';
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

  it.each([false, true])(
    'hands the invitation to the wallet and sends it with the first sign-in (pendingInvite %p)',
    async (pendingInvite) => {
      setInviteSwitches({ invitation: true, pendingInvite });
      await openPage(`/wallet/new?invite=${encodeURIComponent(INVITE)}`);

      expect(mockProbe.invitation).toBe(true);
      expect(mockProbe.invite).toBe(INVITE);
      await signInNewWallet();

      expect(sentByNewWallet()).toEqual(pendingInvite ? { wallet: INVITE, inviteKey: KEY } : { wallet: INVITE });
    },
  );

  // A reload of /wallet/new (its address no longer shows the invite) keeps it: the stored parameters without the API's
  // pending invites, the key of the pending invite with them.
  it('sends the stored invitation after a reload of /wallet/new without the invite in its address', async () => {
    setInviteSwitches({ invitation: true, pendingInvite: false });
    localStorage.setItem(QUERY_PARAMS_KEY, JSON.stringify({ invite: INVITE }));
    await openPage('/wallet/new');

    expect(mockProbe.invitation).toBe(true);
    await signInNewWallet();

    expect(sentByNewWallet()).toEqual({ wallet: INVITE });
  });

  it.each([
    ['WebWallet', ['WebWallet']],
    [undefined, undefined],
  ])('sends the key of the pending invite after a reload of /wallet/new (wallet %s)', async (wallet, walletTypes) => {
    mockWalletTypes = walletTypes;
    setInviteSwitches({ invitation: true, pendingInvite: true });
    localStorage.setItem(INVITE_KEY_KEY, KEY);
    await openPage('/wallet/new');

    expect(mockProbe.invitation).toBe(true);
    await signInNewWallet();

    // the DFX API replaces the web wallet's name with the invitation's wallet
    expect(sentByNewWallet()).toEqual({ wallet, inviteKey: KEY });
  });

  // No invitation is needed: /wallet/new without one creates a wallet like every other, and its sign-in sends none.
  it.each([false, true])('sends no invitation without one (pendingInvite %p)', async (pendingInvite) => {
    mockWalletTypes = ['WebWallet'];
    setInviteSwitches({ invitation: true, pendingInvite });
    await openPage('/wallet/new');

    expect(mockProbe.invitation).toBe(false);
    await signInNewWallet();

    expect(sentByNewWallet().wallet).toBe('WebWallet');
    expect(sentByNewWallet().inviteKey).toBeUndefined();
  });

  // The existing-customer login of /wallet/new is /wallet in the same page load: the invitation stays with it.
  it('keeps the invitation when the page moves on to /wallet', async () => {
    setInviteSwitches({ invitation: true, pendingInvite: false });
    const view = await openPage(`/wallet/new?invite=${encodeURIComponent(INVITE)}`);
    window.history.pushState({}, '', '/wallet');
    view.rerender(
      <AppHandlingContextProvider
        isWidget={false}
        router={{ state: { location: { pathname: '/wallet' } }, navigate: jest.fn() } as unknown as Router}
      >
        <WalletContextProvider
          router={{ state: { location: { pathname: '/wallet' } }, navigate: jest.fn() } as unknown as Router}
        >
          <ConnectWrapper
            rootRef={createRef<HTMLDivElement>()}
            wallet={WalletType.PASSKEY}
            isConnect={false}
            onLogin={jest.fn()}
            onCancel={jest.fn()}
            onSwitch={jest.fn()}
          />
        </WalletContextProvider>
      </AppHandlingContextProvider>,
    );

    expect(mockProbe.invitation).toBe(true);
    await signInNewWallet();

    expect(sentByNewWallet()).toEqual({ wallet: INVITE });
  });
});
