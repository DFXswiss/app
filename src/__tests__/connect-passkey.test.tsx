const mockNavigate = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
const mockLogin = jest.fn();
const mockRegister = jest.fn();
const mockCheckPasskeyPlatform = jest.fn();
const mockOpenInSystemBrowser = jest.fn();
const mockDeskProps = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

let mockParams: { txid?: string; asset?: string } = {};
// The page the form shows on: /login by default; the wallet-page cases set a /wallet path.
let mockPathname = '/login';
// The history state of the page: a tap on the history row of a payment wallet-api still sends or could not send hands
// `{ payment: true }` to the transaction page.
let mockState: unknown = null;
// The history entry of the page: undefined (no entry is remembered) but in the cases of a second mount on one entry.
let mockKey: string | undefined;
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => mockParams,
  useLocation: () => ({ pathname: mockPathname, search: '', state: mockState, key: mockKey }),
}));

jest.mock('../components/home/wallet/passkey-tx-detail', () => ({
  __esModule: true,
  default: function MockTxDetail({
    id,
    known,
    onBack,
    onUnknown,
  }: {
    id: string;
    known?: { title: string };
    onBack: () => void;
    onUnknown: () => void;
  }) {
    return (
      <div data-testid="tx-detail" data-known={known?.title}>
        {id}
        <button type="button" onClick={onBack}>
          tx-back
        </button>
        <button type="button" onClick={onUnknown}>
          tx-unknown
        </button>
      </div>
    );
  },
}));

jest.mock('../components/home/wallet/passkey-asset-details', () => ({
  __esModule: true,
  default: ({
    asset,
    token,
    onBack,
    gate,
  }: {
    asset: string;
    token: string;
    onBack: () => void;
    gate: (page: JSX.Element) => JSX.Element;
  }) =>
    gate(
      <div data-testid="asset-details" data-token={token}>
        {asset}
        <button type="button" onClick={onBack}>
          asset-back
        </button>
      </div>,
    ),
}));

// The merged-history page shows its fallback (the Bitcoin transaction page) until wallet-api answers it. The cases of
// "the transaction page with the merged history served" use the real page with the history client of mockUseWalletApi.
let mockRealBusinessDetail = false;
const mockUseWalletApi = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: (token?: string) => ({
    getConfig: async () => ({ families: { evm: false }, networks: { BitcoinRegtest: true, Waystone: true } }),
    ...mockUseWalletApi(token),
  }),
}));
jest.mock('../components/home/wallet/passkey-business-detail', () => ({
  __esModule: true,
  default: (props: { id: string; known?: { title: string }; onBack: () => void; fallback: JSX.Element }) => {
    if (mockRealBusinessDetail) {
      const Real = jest.requireActual('../components/home/wallet/passkey-business-detail').default;
      return <Real {...props} />;
    }
    return (
      <div data-testid="business-detail" data-id={props.id} data-known={props.known?.title}>
        <button type="button" onClick={props.onBack}>
          business-back
        </button>
        {props.fallback}
      </div>
    );
  },
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  openInSystemBrowser: (...args: unknown[]) => mockOpenInSystemBrowser(...args),
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: (password: string) => {
    if (password.length < 10) throw Object.assign(new Error('weak'), { code: 'weak-password' });
  },
}));

const mockRegisterAllowsPassword = jest.fn();
const mockSeedState = jest.fn();
const mockCreatePasswordWallet = jest.fn();
const mockUnlockWithPassword = jest.fn();
const mockUnlockFromDevice = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  PASSWORD_DEVICE_UNLOCK_DAYS: 7,
  createWalletClient: () => ({
    unlockFromDevice: (...args: unknown[]) => mockUnlockFromDevice(...args),
    login: (...args: unknown[]) => mockLogin(...args),
    register: (name: string, allowPassword: boolean) => {
      mockRegisterAllowsPassword(allowPassword);
      return mockRegister(name);
    },
    seedState: (...args: unknown[]) => mockSeedState(...args),
    createPasswordWallet: (...args: unknown[]) => mockCreatePasswordWallet(...args),
    unlockWithPassword: (...args: unknown[]) => mockUnlockWithPassword(...args),
    walletSettings: (...args: unknown[]) => mockWalletSettings(...args),
    walletConfig: () => mockWalletConfig(),
    cancelCeremony: () => mockCancelCeremony(),
  }),
}));
// The cancel of the client of the running ceremony (Cancel, or the removal of the screen during a prompt).
const mockCancelCeremony = jest.fn();
// The account's settings (switch walletExpertMode): only the cases of the transaction page in Expert mode read them.
const mockWalletSettings = jest.fn();
// wallet-api's config (GET /v1/wallet/config): unanswered by default, so every feature of wallet-api stays off; only
// the tile case of an e-mail account with the e-mail sign-in offered answers it.
const NO_WALLET_CONFIG = (): Promise<never> => Promise.reject(new Error('no wallet config in this test'));
const mockWalletConfig = jest.fn((): Promise<unknown> => NO_WALLET_CONFIG());

// The guards of the wallet (idle lock, session end, one tab): passkey-guard.test.ts covers them; here the screen
// installs them once, claims the tab before a ceremony and shows what the claim answers. The install runs when
// the screen's module loads, before this file's own variables exist, so it counts on the global object.
type GuardInstalls = { __mockGuardInstalls?: number };
const mockClaim = jest.fn();
const mockRelease = jest.fn();
const mockTakeOver = jest.fn();
const mockHoldsTab = jest.fn();
const mockEndSession = jest.fn();
jest.mock('../components/home/wallet/passkey-guard', () => ({
  WALLET_IDLE_MINUTES: 15,
  installWalletGuards: () => {
    const counter = globalThis as GuardInstalls;
    counter.__mockGuardInstalls = (counter.__mockGuardInstalls ?? 0) + 1;
  },
  claimWalletTab: () => mockClaim(),
  releaseWalletTab: () => mockRelease(),
  takeOverWalletTab: () => mockTakeOver(),
  // This tab keeps the claim unless a test says otherwise (CRA resets mock answers to undefined before each test).
  holdsWalletTab: () => mockHoldsTab() !== false,
  endWalletSession: (session: unknown) => mockEndSession(session),
}));

// The session a reload would open (passkey-reload.ts, tested on its own). Without an answer set, nothing is kept: the
// app's Jest setup resets mock implementations before every test.
const mockRestore = jest.fn();
// The removals passkey-reload.ts counted; a plain counter, as the Jest setup resets mock implementations.
let mockRemovals = 0;
// The offline view (switch walletOfflineView): whether the last restore could not reach wallet-api, the display copy of
// the kept entry, and the removal a lock asks for (it drops the copy in memory, as passkey-reload.ts does).
let mockUnreachable = false;
const mockRestoreDisplay = jest.fn();
const mockForget = jest.fn();
// The end of a reload's restore that left the page holding nothing (switch walletPasskeyOnOpen), with `ran`.
const mockEndReload = jest.fn();
jest.mock('../components/home/wallet/passkey-reload', () => ({
  RESTORE_CHECK_MS: 8000,
  endReloadOfDocument: (ran: boolean) => {
    mockEndReload(ran);
    return Promise.resolve();
  },
  restoreOpenPasskey: () => mockRestore(),
  reloadRemovals: () => mockRemovals,
  restoreWasUnreachable: () => mockUnreachable,
  restoreWalletDisplay: () => mockRestoreDisplay(),
  // Runs when the screen's module loads, before this file's own variables exist: counted on the global object.
  sweepDisplay: () => {
    const counter = globalThis as { __mockDisplaySweeps?: number };
    counter.__mockDisplaySweeps = (counter.__mockDisplaySweeps ?? 0) + 1;
    return Promise.resolve();
  },
  forgetOpenPasskey: (token?: string) => {
    mockForget(token);
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();
    return Promise.resolve();
  },
  // The lock of the offline view: that entry's marker and the entry (passkey-reload.test.ts covers the marker).
  forgetRestoredEntry: (token: string, end: number) => {
    mockForget(token, end);
    return Promise.resolve();
  },
}));

jest.mock('../components/home/wallet/passkey-login-account', () => ({
  __esModule: true,
  default: ({ loginReturn }: { loginReturn: () => string }) => <div data-testid="login-account">{loginReturn()}</div>,
}));

jest.mock('../components/home/wallet/passkey-desk', () => ({
  __esModule: true,
  PasskeyOfflineDesk: (props: {
    display: { syncedAt: number };
    onHome: () => void;
    onRetry: () => void;
    onSignOut: () => void;
  }) => (
    <div data-testid="offline-desk">
      {props.display.syncedAt}
      <button type="button" onClick={props.onHome}>
        offline-home
      </button>
      <button type="button" onClick={props.onRetry}>
        offline-retry
      </button>
      <button type="button" onClick={props.onSignOut}>
        offline-sign-out
      </button>
    </div>
  ),
  default: (props: {
    onHome: () => void;
    onCancel: () => void;
    onRevoked: () => void;
    balance?: unknown;
    history?: unknown;
    assets?: unknown;
    receiveError?: unknown;
    send?: unknown;
    scrollRef?: unknown;
  }) => {
    mockDeskProps(props);
    return (
      <div data-testid="desk">
        <button type="button" onClick={props.onHome}>
          desk-home
        </button>
        <button
          type="button"
          onClick={() => {
            jest
              .requireActual<typeof import('../components/home/wallet/passkey-session')>(
                '../components/home/wallet/passkey-session',
              )
              .setOpenPasskey(undefined);
            props.onRevoked();
          }}
        >
          desk-revoked
        </button>
      </div>
    );
  },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'FULL' },
  StyledButtonColor: { GRAY: 'GRAY', RED: 'RED' },
}));

import { RP_IDS } from '@dfx.swiss/wallet';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, StrictMode, useLayoutEffect, useState, type JSX } from 'react';
import ConnectPasskey, { RESTORE_CLAIM_TRIES, RESTORE_CLAIM_WAIT_MS } from '../components/home/wallet/connect-passkey';
import { FeatureFlags } from '../config/feature-flags';
import {
  hostedWalletEnv,
  passkeyDismissed,
  passkeyMessage,
  passkeyNetworkRefused,
  passkeyOsTooOld,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeySeedMismatch,
  passkeyShowIosHint,
  passkeyUnknownCredential,
  walletEnvForHost,
} from '../components/home/wallet/passkey-host';
import {
  getEndedPayment,
  getWalletLockReason,
  lockOfflineView,
  markWalletClosed,
  setEndedPayment,
  setWalletLockReason,
} from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { rememberEmailAccount } from '../components/home/wallet/passkey-email';
import { resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { PASSKEY_LOGIN_START } from '../components/home/wallet/passkey-login-start';
import { resetModeState } from '../components/home/wallet/passkey-network-mode';

const preparingStatus = (): HTMLElement | undefined =>
  screen.queryAllByRole('status').find((el) => el.textContent === 'Preparing your login…');

const READY = { available: true, prf: 'yes' };
const GENERIC = 'Something went wrong. Your bitcoin is safe. Please try again.';
const PRF = 'This passkey cannot hold a wallet on this device.';
// The shape @dfx.swiss/wallet raises when wallet-api does not know the passkey (PasskeyRefusedError).
const UNKNOWN_PASSKEY_REFUSAL = Object.assign(new Error('PasskeyCredentialNotFound'), {
  code: 'passkey-refused',
  refusal: { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' },
});
const SEED_MISMATCH = 'This passkey does not match the addresses of this wallet. The wallet was not opened.';
const UNREACHABLE =
  'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.';
const RATE_LIMITED = 'Too many attempts in a short time. Please wait a few minutes and try again.';
const FALLBACK = 'Something went wrong. Your bitcoin is safe. Please try again.';
const NETWORK_REFUSED = 'The wallet service runs on a network this app does not accept. The wallet was not opened.';
const DID_NOT_UNLOCK = 'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';
const NAME_REJECTED = 'This wallet name cannot be used. Please choose another name.';

function keys() {
  return { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };
}

// The imported wallets of a session (M-03 part B); only their wipe matters here.
function imported() {
  return { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['imports']> & { wipe: jest.Mock };
}

function session(ring = keys()): OpenPasskey {
  return { token: 'wallet-token', credentialId: 'cred', keys: ring, bitcoinNetwork: 'regtest' };
}

function namedError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

function renderPasskey(invitation?: boolean, invite?: string) {
  const scrollRef = createRef<HTMLDivElement>();
  return render(
    <ConnectPasskey
      rootRef={createRef<HTMLDivElement>()}
      scrollRef={scrollRef}
      invitation={invitation}
      invite={invite}
      wallet={'Passkey' as never}
      isConnect={false}
      onLogin={mockOnLogin}
      onCancel={mockOnCancel}
      onSwitch={mockOnSwitch}
    />,
  );
}

async function renderReady(report: unknown = READY, invite?: string) {
  mockCheckPasskeyPlatform.mockResolvedValue(report);
  const view = renderPasskey(undefined, invite);
  await act(async () => undefined);
  return view;
}

// The accessible names of the buttons on the screen, in order (the way back at the top left has only its label).
function buttonNames(): (string | null)[] {
  return screen.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'));
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

// "Create a new wallet" opens the welcome step; its button starts the passkey ceremony.
async function createWallet(): Promise<void> {
  await click('Create a new wallet');
  expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
  await click('Create wallet');
}

const DEFAULT_NAME = /^DFX Web Wallet \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

// Expert mode (switch walletExpertMode) is off in every case of this file but the block of the transaction page in Expert
// mode; passkey-desk.test.tsx and passkey-network-receive.test.tsx cover it.
const expertModeConfigured = FeatureFlags.walletExpertMode;
beforeEach(() => {
  FeatureFlags.walletExpertMode = false;
});
afterAll(() => {
  FeatureFlags.walletExpertMode = expertModeConfigured;
});
// The steps' own way back at the top left exists only on a wallet page (on /login the arrow of the app header is the way
// back): the cases of that way back move there with onWalletPage() and return to /login after the case. A page below
// /wallet, which rests on the login card: /wallet itself opens the passkey prompt without a click.
function onWalletPage(): void {
  mockPathname = '/wallet/receive';
}
afterEach(() => {
  mockPathname = '/login';
});

describe('ConnectPasskey', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockState = null;
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
  });

  // The login card holds Log in alone (owner order of 2026-12-26); a new wallet is offered by the choice after a
  // dismissed prompt and by /wallet/new.
  describe('the login card', () => {
    it('offers only Log in, which opens the passkey prompt with one click', async () => {
      const opened = session();
      mockLogin.mockResolvedValueOnce(opened);
      await renderReady();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      expect(buttonNames()).toEqual(['Log in']);
      expect(mockLogin).not.toHaveBeenCalled();
      await click('Log in');
      expect(mockLogin).toHaveBeenCalledTimes(1);
      // a click of its own: the user-activation check of the package stays on
      expect(mockLogin).toHaveBeenCalledWith(false);
      expect(getOpenPasskey()).toBe(opened);
    });

    it('shows the choice after a dismissed login, whose new wallet leads back to it', async () => {
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      onWalletPage();
      await renderReady();
      await click('Log in');
      expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
      expect(buttonNames()).toEqual(['Back', 'Log in with existing wallet', 'Create a new wallet']);
      await click('Create a new wallet');
      await click('Back');
      expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
    });

    it.each([
      ['signed-out', 'Log in'],
      ['idle', 'Unlock'],
      ['other-tab', 'Unlock'],
    ] as const)(
      'offers no new wallet on the card of a lock (%s), whose wallet this browser used',
      async (reason, label) => {
        setWalletLockReason(reason);
        await renderReady();
        expect(buttonNames()).toEqual([label]);
      },
    );
  });

  // The page /login/passkey (the screen hands down where its login leads): the prompt opens at once, without the login
  // card's Log in, and no wallet shows.
  describe('/login/passkey (loginReturn)', () => {
    async function renderAuto(report: unknown = READY, withReturn = true) {
      const loginReturn = withReturn ? () => '/partner/onboarding-fee' : undefined;
      mockCheckPasskeyPlatform.mockResolvedValue(report);
      const view = render(
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          scrollRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          loginReturn={loginReturn}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />,
      );
      await act(async () => undefined);
      return view;
    }

    it('opens the passkey prompt at once and signs in to DFX after it, without a click and without the wallet', async () => {
      mockLogin.mockResolvedValue(session());
      await renderAuto();
      // as on /wallet: a prompt without user activation (a typed address, a reload)
      expect(mockLogin.mock.calls).toEqual([[true]]);
      expect(screen.getByTestId('login-account')).toHaveTextContent('/partner/onboarding-fee');
      expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    });

    it('signs in to DFX with a wallet that is open already, without a prompt', async () => {
      setOpenPasskey(session());
      await renderAuto();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(screen.getByTestId('login-account')).toBeInTheDocument();
    });

    it('shows the wallet without loginReturn, and on a wallet page', async () => {
      mockLogin.mockResolvedValue(session());
      const plain = await renderAuto(READY, false);
      await click('Log in');
      expect(screen.getByTestId('desk')).toBeInTheDocument();
      plain.unmount();
      setOpenPasskey(undefined);

      mockPathname = '/wallet';
      try {
        await renderAuto();
        expect(screen.getByTestId('desk')).toBeInTheDocument();
        expect(screen.queryByTestId('login-account')).not.toBeInTheDocument();
      } finally {
        mockPathname = '/login';
      }
    });

    it('opens the prompt also after a sign-out of this tab', async () => {
      setWalletLockReason('signed-out');
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderAuto();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    it('opens no second prompt when the screen mounts again on the same opening (Cancel)', async () => {
      mockKey = 'login-passkey-entry';
      mockLogin.mockReturnValue(new Promise(() => undefined));
      const first = await renderAuto();
      await click('Cancel');
      first.unmount();
      await renderAuto();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      mockKey = undefined;
    });

    it('opens the prompt only once: a dismissed prompt ends on its choice card', async () => {
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await renderAuto();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      await act(async () => undefined);
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    it('waits for the platform check and opens nothing on a platform without passkeys', async () => {
      mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
      render(
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          loginReturn={() => '/partner/onboarding-fee'}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />,
      );
      await act(async () => undefined);
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('opens nothing on a platform that blocks passkeys', async () => {
      await renderAuto({ available: false, prf: 'no' });
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('keeps the login card and its Log in without loginReturn', async () => {
      await renderAuto(READY, false);
      expect(mockLogin).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    });
  });

  describe('the transaction page in Expert mode', () => {
    beforeEach(() => {
      FeatureFlags.walletExpertMode = true;
      resetModeState();
      mockWalletSettings.mockReset();
      mockParams = { txid: 'abc' };
      mockPathname = '/wallet/tx/abc';
      mockState = { payment: true };
      setOpenPasskey(session());
    });

    afterEach(() => {
      mockPathname = '/login';
      mockState = null;
      mockNavigate.mockReset();
    });

    it('shows a transaction of Mainnet once the account is on Mainnet', async () => {
      mockWalletSettings.mockResolvedValue({ currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
      renderPasskey();
      await act(async () => undefined);
      expect(mockWalletSettings).toHaveBeenCalledWith(expect.objectContaining({ token: 'wallet-token' }));
      expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
    });

    it('leaves for the wallet home on Testnet and shows nothing of the transaction', async () => {
      mockWalletSettings.mockResolvedValue({ currency: 'CHF', expertMode: true, networkMode: 'testnet' });
      renderPasskey();
      await act(async () => undefined);
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true });
    });
  });

  describe('the details page of an asset', () => {
    beforeEach(() => {
      resetModeState();
      mockWalletSettings.mockReset();
      mockParams = { asset: 'test:BTC' };
      mockPathname = '/wallet/asset/test%3ABTC';
    });

    afterEach(() => {
      mockPathname = '/login';
      mockNavigate.mockReset();
    });

    it('asks for the passkey first and stays on the page it was opened with', async () => {
      mockLogin.mockResolvedValue(session());
      await renderReady();
      expect(screen.queryByTestId('asset-details')).not.toBeInTheDocument();
      await click('Log in');
      expect(await screen.findByTestId('asset-details')).toHaveTextContent('test:BTC');
      expect(screen.getByTestId('asset-details')).toHaveAttribute('data-token', 'wallet-token');
      expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'asset-back' }));
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    });

    it('shows on Mainnet and leaves for the wallet home on Testnet', async () => {
      FeatureFlags.walletExpertMode = true;
      setOpenPasskey(session());
      mockWalletSettings.mockResolvedValue({ currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
      const mainnet = renderPasskey();
      await act(async () => undefined);
      expect(await screen.findByTestId('asset-details')).toHaveTextContent('test:BTC');
      mainnet.unmount();

      resetModeState();
      mockWalletSettings.mockResolvedValue({ currency: 'CHF', expertMode: true, networkMode: 'testnet' });
      renderPasskey();
      await act(async () => undefined);
      expect(screen.queryByTestId('asset-details')).not.toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true });
    });
  });

  describe('the hand-off of a payment from the home screen', () => {
    beforeEach(() => {
      mockParams = { txid: 'abc' };
      mockPathname = '/wallet/tx/abc';
      mockState = { payment: true };
      // As the router does: a replace with `state: null` takes the state out of the history entry.
      mockNavigate.mockImplementation((_to: unknown, options?: { replace?: boolean; state?: unknown }) => {
        if (options?.replace) mockState = options.state ?? null;
      });
    });

    afterEach(() => {
      mockPathname = '/login';
      mockNavigate.mockReset();
    });

    it('opens the transaction page of an open wallet and takes the hand-off out of the history', async () => {
      setOpenPasskey(session());
      renderPasskey();
      expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/abc', { replace: true, state: null });
      expect(mockState).toBeNull();
    });

    it('takes the hand-off out of the history before a login and shows the page after it', async () => {
      mockLogin.mockResolvedValue(session());
      await renderReady();
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/abc', { replace: true, state: null });
      await click('Log in');
      expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
    });

    // The home screen has no Cancel payment of its own any more: the old hand-off `{ cancel: true }` is no hand-off.
    it('reads no hand-off from the former Cancel payment of the home screen', async () => {
      mockState = { cancel: true };
      setOpenPasskey(session());
      renderPasskey();
      expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockState).toEqual({ cancel: true });
    });
  });

  // What the history row shows of a transaction goes to its page in memory only (passkey-tx-pending.tsx).
  describe('what the history row knows of a transaction', () => {
    const known = { title: 'Received', amount: '+0.1 BTC', status: 'Completed' };

    afterEach(() => {
      mockPathname = '/login';
    });

    // The route of the page: ConnectPasskey stays mounted across the /wallet routes.
    async function go(id?: string, open = getOpenPasskey() as OpenPasskey): Promise<void> {
      mockParams = id ? { txid: id } : {};
      mockPathname = id ? `/wallet/tx/${id}` : '/wallet';
      act(() => setOpenPasskey({ ...open }));
      await act(async () => undefined);
    }

    async function openRow(id: string): Promise<void> {
      act(() => mockDeskProps.mock.calls[mockDeskProps.mock.calls.length - 1][0].onOpenTransaction(id, known));
      await go(id);
    }

    it('goes to both pages of the row, and is gone once the page is left', async () => {
      mockPathname = '/wallet';
      setOpenPasskey(session());
      renderPasskey();
      await act(async () => undefined);
      await openRow('abc');
      expect(screen.getByTestId('business-detail')).toHaveAttribute('data-known', 'Received');
      expect(screen.getByTestId('tx-detail')).toHaveAttribute('data-known', 'Received');
      // Nothing of it is in the browser history.
      expect(JSON.stringify(mockNavigate.mock.calls)).not.toContain('0.1 BTC');

      await go();
      await go('abc');
      expect(screen.getByTestId('tx-detail')).not.toHaveAttribute('data-known');
    });

    it('goes to no page of another transaction or another session, and a link has none', async () => {
      mockPathname = '/wallet';
      setOpenPasskey(session());
      renderPasskey();
      await act(async () => undefined);
      act(() => mockDeskProps.mock.calls[mockDeskProps.mock.calls.length - 1][0].onOpenTransaction('abc', known));
      await go('other');
      expect(screen.getByTestId('tx-detail')).not.toHaveAttribute('data-known');

      await go();
      await openRow('abc');
      expect(screen.getByTestId('tx-detail')).toHaveAttribute('data-known', 'Received');
      await go('abc', { ...session(), token: 'another-token' });
      expect(screen.getByTestId('tx-detail')).not.toHaveAttribute('data-known');
    });
  });

  // walletBusinessHistory and walletBitcoinCancel on, with wallet-api serving the merged history: the
  // payment page a payment's history row hands off to (with Cancel payment) stays reachable, and a history entry keeps
  // its own page.
  describe('the transaction page with the merged history served', () => {
    const TXID = 'a'.repeat(64);
    const NOT_FOUND = { statusCode: 404, code: 'HistoryEntryNotFound', message: 'HistoryEntryNotFound' };
    const received = {
      id: `c-bitcoin-${TXID}`,
      kind: 'receive',
      state: 'completed',
      time: '2026-12-01T10:30:00.000Z',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.1', direction: 'in' }],
    };
    // wallet-api's opaque historyId of a Bitcoin payment (opaque links): GET /v1/wallet/history/:id resolves it too,
    // also for a payment that is still in the mempool.
    const OPAQUE = 'h-AZMALQAAcACAAAAAAKGy_w';
    const sent = {
      id: OPAQUE,
      kind: 'send',
      state: 'pending',
      time: '2026-12-01T11:00:00.000Z',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.05', direction: 'out' }],
    };
    let getHistoryEntry: jest.Mock;
    let flags: { history: boolean; cancel: boolean };

    beforeEach(() => {
      flags = { history: FeatureFlags.walletBusinessHistory, cancel: FeatureFlags.walletBitcoinCancel };
      FeatureFlags.walletBusinessHistory = true;
      FeatureFlags.walletBitcoinCancel = true;
      mockRealBusinessDetail = true;
      getHistoryEntry = jest.fn((id: string) => {
        if (id === received.id) return Promise.resolve(received);
        if (id === OPAQUE) return Promise.resolve(sent);
        return Promise.reject(NOT_FOUND);
      });
      mockUseWalletApi.mockReturnValue({
        getHistory: jest.fn(),
        getHistoryEntry,
        getHistoryReceipt: jest.fn(),
        getCoinTrackingExport: jest.fn(),
      });
      mockNavigate.mockImplementation((_to: unknown, options?: { replace?: boolean; state?: unknown }) => {
        if (options?.replace) mockState = options.state ?? null;
      });
      setOpenPasskey(session());
    });

    afterEach(() => {
      FeatureFlags.walletBusinessHistory = flags.history;
      FeatureFlags.walletBitcoinCancel = flags.cancel;
      mockRealBusinessDetail = false;
      mockPathname = '/login';
      mockNavigate.mockReset();
    });

    it('opens the payment page of a Bitcoin txid the history does not hold', async () => {
      mockParams = { txid: TXID };
      mockPathname = `/wallet/tx/${TXID}`;
      renderPasskey();
      await act(async () => undefined);
      expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
      expect(getHistoryEntry).toHaveBeenCalledWith(TXID);
      expect(screen.getByTestId('tx-detail')).toHaveTextContent(TXID);
      expect(screen.queryByText('Transaction not found')).not.toBeInTheDocument();
    });

    it('opens the payment page of an Outgoing payment whose opaque id the history resolves, without asking it', async () => {
      mockParams = { txid: OPAQUE };
      mockPathname = `/wallet/tx/${OPAQUE}`;
      mockState = { payment: true };
      renderPasskey();
      await act(async () => undefined);
      expect(screen.getByTestId('tx-detail')).toHaveTextContent(OPAQUE);
      expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${OPAQUE}`, { replace: true, state: null });
      expect(mockState).toBeNull();
      // The hand-off left the history entry; the payment page stays, still without the history's entry of the id.
      act(() => setOpenPasskey(session()));
      await act(async () => undefined);
      expect(screen.getByTestId('tx-detail')).toHaveTextContent(OPAQUE);
      expect(getHistoryEntry).not.toHaveBeenCalled();
    });

    it('forgets the payment of the hand-off once its page is left, so its history row opens the history entry', async () => {
      mockParams = { txid: OPAQUE };
      mockPathname = `/wallet/tx/${OPAQUE}`;
      mockState = { payment: true };
      renderPasskey();
      await act(async () => undefined);
      expect(screen.getByTestId('tx-detail')).toHaveTextContent(OPAQUE);
      // Back on the wallet home: ConnectPasskey stays mounted, the route has no id any more.
      mockParams = {};
      mockPathname = '/wallet';
      act(() => setOpenPasskey(session()));
      await act(async () => undefined);
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
      // The payment's row of the merged history opens the same id without a hand-off: its history entry.
      mockParams = { txid: OPAQUE };
      mockPathname = `/wallet/tx/${OPAQUE}`;
      act(() => setOpenPasskey(session()));
      await act(async () => undefined);
      expect(getHistoryEntry).toHaveBeenCalledWith(OPAQUE);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent');
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    });

    it("shows the history entry of the same opaque id without the hand-off of a payment's history row", async () => {
      mockParams = { txid: OPAQUE };
      mockPathname = `/wallet/tx/${OPAQUE}`;
      renderPasskey();
      await act(async () => undefined);
      expect(getHistoryEntry).toHaveBeenCalledWith(OPAQUE);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent');
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    });

    it('shows a history entry on its own page', async () => {
      mockParams = { txid: received.id };
      mockPathname = `/wallet/tx/${received.id}`;
      renderPasskey();
      await act(async () => undefined);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received');
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    });
  });

  describe('lock, sign-out and one tab (M-07)', () => {
    // These cases start their ceremony with a click; the restore of a reload (it claims the tab as well) is covered
    // in "ConnectPasskey after a reload".
    beforeEach(() => {
      FeatureFlags.walletReload = false;
    });

    afterEach(() => {
      FeatureFlags.walletReload = true;
    });

    it('installs the wallet guards once, when the wallet entry loads', () => {
      expect((globalThis as GuardInstalls).__mockGuardInstalls).toBe(1);
    });

    it('claims the tab before the ceremony and keeps the claim for the opened wallet', async () => {
      mockLogin.mockResolvedValue(session());
      await renderReady();
      await click('Log in');
      expect(mockClaim).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      // releaseWalletTab keeps the claim itself while a wallet is open; the screen always asks it.
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    it('runs no ceremony while another tab holds the wallet; Use here takes it over and logs in', async () => {
      mockClaim.mockResolvedValueOnce('busy');
      mockLogin.mockResolvedValue(session());
      await renderReady();
      await click('Log in');
      expect(mockLogin).not.toHaveBeenCalled();
      // Nothing was claimed, so nothing is given back.
      expect(mockRelease).not.toHaveBeenCalled();
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
      await click('Use here');
      expect(mockTakeOver).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    // Outside the wallet pages (/login) the arrow of the app header leaves the wallet to the other tab (CONTRIBUTING.md,
    // "Navigation: the way back"); on a wallet page the Back at the top left does (the cases "on a wallet page").
    it('offers Use here and no Close of its own when another tab holds the wallet', async () => {
      mockClaim.mockResolvedValueOnce('busy');
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('button', { name: 'Use here' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(mockOnCancel).not.toHaveBeenCalled();
      expect(mockTakeOver).not.toHaveBeenCalled();
    });

    it('does not open the wallet when another tab took it over during the passkey prompt', async () => {
      let answer: (value: OpenPasskey) => void = () => undefined;
      mockLogin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      await renderReady();
      fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
      await act(async () => undefined);
      // "Use here" in the other tab while this prompt is open.
      mockHoldsTab.mockReturnValue(false);
      const ring = keys();
      const opened = session(ring);
      await act(async () => answer(opened));
      expect(ring.wipe).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(opened);
      expect(getOpenPasskey()).toBeUndefined();
      expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
    });

    it('ends the wallet-api session of a login that does not open the wallet', async () => {
      const locked = { token: 'locked-token', bitcoinNetwork: 'regtest' } as OpenPasskey;
      mockLogin.mockResolvedValue(locked);
      await renderReady();
      await click('Log in');
      expect(mockEndSession).toHaveBeenCalledWith(locked);
      expect(getOpenPasskey()).toBeUndefined();

      // A login that answers after the screen is gone opens nothing either.
      let answer: (value: OpenPasskey) => void = () => undefined;
      mockLogin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const view = await renderReady();
      fireEvent.click(screen.getAllByRole('button', { name: 'Log in' })[1]);
      await act(async () => undefined);
      view.unmount();
      const late = session();
      await act(async () => answer(late));
      expect(mockEndSession).toHaveBeenLastCalledWith(late);
      expect(getOpenPasskey()).toBeUndefined();
    });

    it('does not show the other-tab view when the screen is gone before the claim answers', async () => {
      let answer: (value: 'busy') => void = () => undefined;
      mockClaim.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const view = await renderReady();
      fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
      view.unmount();
      await act(async () => answer('busy'));
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('says how the payment ended that the lock stopped, until the next login', async () => {
      setWalletLockReason('idle');
      setEndedPayment('It ended.');
      mockLogin.mockResolvedValue(session());
      await renderReady();
      expect(screen.getByText('It ended.')).toBeInTheDocument();
      await click('Unlock');
      expect(getEndedPayment()).toBeUndefined();
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    it.each([
      ['idle', 'Your wallet was locked after 15 minutes without activity.', 'Unlock'],
      ['other-tab', 'Your wallet was opened in another tab.', 'Unlock'],
      ['signed-out', 'You signed out of your wallet.', 'Log in'],
    ] as const)('says why the wallet is closed (%s) and logs in again', async (reason, text, button) => {
      setWalletLockReason(reason);
      mockLogin.mockResolvedValue(session());
      await renderReady();
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent(text);
      await click(button);
      expect(getWalletLockReason()).toBeUndefined();
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    it('shows no source code links on the login card', async () => {
      await renderReady();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Source code/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: 'Open source' })).not.toBeInTheDocument();
    });
  });

  it('unlocks on a transaction URL and then shows that transaction, with a way back to the wallet', async () => {
    mockParams = { txid: 'abc' };
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await renderReady();
    expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-login-card')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('passkey-login-card')).not.toHaveTextContent('DFX Web Wallet');
    expect(screen.getByRole('button', { name: 'Log in' }).querySelector('svg')).not.toBeNull();
    expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    await click('Log in');
    expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
    expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'tx-back' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    // The same URL is the merged-history entry page, which keeps the Bitcoin page as its fallback.
    expect(screen.getByTestId('business-detail')).toHaveAttribute('data-id', 'abc');
    mockNavigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'business-back' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    // A link the Bitcoin page does not open (an old txid link under opaque links) is replaced by the wallet home, so
    // it leaves no transaction page in the browser history.
    mockNavigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'tx-unknown' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true });
  });

  // No ceremony runs while the platform is checked: the way back of the header leaves /login (CONTRIBUTING.md,
  // "Navigation: the way back"), so the screen has no Close at its bottom.
  it('shows preparing without a Close of its own while the platform check is open', async () => {
    renderPasskey();
    // The look for a kept session (none here) ends; the platform check stays open.
    await act(async () => undefined);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    expect(preparingStatus()).toBeDefined();
    expect(screen.getByTestId('passkey-dfx-spinner')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'preparing');
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(mockCheckPasskeyPlatform).toHaveBeenCalledWith('loc');
  });

  it('renders the loader images at 160 px and three hidden dot spans after the preparing status text', async () => {
    renderPasskey();
    await act(async () => undefined);
    const spinner = screen.getByTestId('passkey-dfx-spinner');
    expect(spinner).toHaveClass('w-40');
    expect(spinner).not.toHaveClass('h-14');
    expect(spinner.querySelector('source')).toHaveAttribute('media', '(prefers-reduced-motion: reduce)');
    expect(spinner.querySelector('source')).toHaveAttribute('srcset', '/images/passkey-loader-still.svg');
    const img = spinner.querySelector('img');
    expect(img).toHaveAttribute('src', '/images/passkey-loader.svg');
    expect(img).toHaveClass('h-auto', 'w-40');
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Preparing your login…');
    const srOnly = status.querySelectorAll('.sr-only');
    expect(srOnly).toHaveLength(1);
    expect(srOnly[0].textContent).toBe('…');
    const run = status.querySelectorAll('.dfx-passkey-dots-run');
    expect(run).toHaveLength(1);
    expect(run[0]).toHaveAttribute('aria-hidden', 'true');
    expect(run[0].children).toHaveLength(3);
    expect(run[0].children[0].textContent).toBe('');
    expect(run[0].children[1].textContent).toBe('');
    expect(run[0].children[2].textContent).toBe('');
  });

  // Cancel gives a running ceremony up (on a wallet page it starts the wallet over); a screen without one has none.
  // The page is one below /wallet, whose login card waits for a click; /wallet itself opens the prompt by itself (its
  // own describe at the end of this file).
  describe('on a wallet page', () => {
    beforeEach(() => {
      mockPathname = '/wallet/receive';
    });
    afterEach(() => {
      mockPathname = '/login';
    });

    it('shows no Close while the platform check is open', () => {
      renderPasskey();
      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    });

    it.each([
      ['an old OS', { available: false, reason: 'os-too-old', prf: 'unknown', os: '16.0' }],
      ['a blocked platform', { available: false, prf: 'unknown' }],
      ['a wrong host', { available: false, reason: 'wrong-origin', prf: 'unknown' }],
    ])('shows no Close on the screen for %s, and its way back at the top left leads to DFX', async (_name, report) => {
      await renderReady(report);
      expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'start');
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      // Nothing of the wallet follows these views: the way back (a decision of 2026-12-15 under the owner's mandate,
      // reversible by the owner) opens the start of DFX.
      const back = screen.getByRole('button', { name: 'Back to DFX' });
      expect(screen.getByTestId('passkey-flow-back')).toContainElement(back);
      fireEvent.click(back);
      expect(mockNavigate).toHaveBeenCalledWith('/');
      expect(mockOnCancel).not.toHaveBeenCalled();
    });

    // The login card, the start of the wallet, leads back to DFX at the top left.
    it('leads back to DFX from the login card', async () => {
      await renderReady();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      const back = screen.getByRole('button', { name: 'Back to DFX' });
      expect(screen.getByTestId('passkey-flow-back')).toContainElement(back);
      fireEvent.click(back);
      expect(mockNavigate).toHaveBeenCalledWith('/');
      expect(mockOnCancel).not.toHaveBeenCalled();
    });

    // The wallet pages show no app header: a sign-in screen after the first step has its way back at the top left
    // (CONTRIBUTING.md, "Navigation: the way back"; decision of 2026-12-15 under the owner's mandate, reversible by the
    // owner: this rule wins on the choice, the unknown passkey, the error card and another tab that holds the wallet).
    // It is Back, not "Back to DFX".
    function pressBack(): void {
      const back = screen.getByTestId('passkey-flow-back');
      // the first row of the screen, before its content
      expect(screen.getByTestId('passkey-flow').firstElementChild).toBe(back);
      expect(within(back).queryByRole('button', { name: 'Back to DFX' })).not.toBeInTheDocument();
      fireEvent.click(within(back).getByRole('button', { name: 'Back' }));
    }

    // Back returns to the login card in place: the wallet is not started over, so no restore runs again. The login card
    // keeps its "Back to DFX" (a decision of 2026-12-15 under the owner's mandate, reversible by the owner), the second
    // step out of the wallet; Back itself leaves nothing.
    function expectLoginCard(): void {
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(
        within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back to DFX' }),
      ).toBeVisible();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockOnCancel).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    }

    it('returns from the choice after a dismissed passkey prompt to the login card', async () => {
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await renderReady();
      await click('Log in');
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      pressBack();
      expectLoginCard();
      expect(screen.queryByTestId('passkey-choice-card')).not.toBeInTheDocument();
    });

    it('returns from the error card of a failed login to the login card, without its sentence', async () => {
      mockLogin.mockRejectedValueOnce(new Error(SEED_MISMATCH));
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('alert')).toHaveTextContent(SEED_MISMATCH);
      pressBack();
      expectLoginCard();
      // Log in from there signs in anew
      mockLogin.mockReturnValueOnce(new Promise(() => undefined));
      await click('Log in');
      expect(mockLogin).toHaveBeenCalledTimes(2);
    });

    it('returns from the general error card to the login card', async () => {
      mockLogin.mockRejectedValueOnce(new Error('boom'));
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
      pressBack();
      expectLoginCard();
    });

    it('returns from the unknown-passkey card to the login card', async () => {
      mockLogin.mockRejectedValueOnce(UNKNOWN_PASSKEY_REFUSAL);
      await renderReady();
      await click('Log in');
      expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
      pressBack();
      expectLoginCard();
      // the login card is a fresh one: a dismissed prompt now shows the choice, not the unknown-passkey card again
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await click('Log in');
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      expect(screen.queryByText('This passkey does not belong to a DFX Web Wallet')).not.toBeInTheDocument();
    });

    // The card after a login whose tab claim finds another tab; the card after a restore is tested with the restore
    // ("returns from the other-tab card of a restore ...").
    it('returns from the open-elsewhere card of a login to the login card and leaves the wallet to the other tab', async () => {
      const reload = FeatureFlags.walletReload;
      FeatureFlags.walletReload = false;
      try {
        await renderReady();
        mockClaim.mockResolvedValueOnce('busy');
        await click('Log in');
        expect(screen.getByRole('button', { name: 'Use here' })).toBeInTheDocument();
        pressBack();
        expectLoginCard();
        expect(mockTakeOver).not.toHaveBeenCalled();
      } finally {
        FeatureFlags.walletReload = reload;
      }
    });

    it('leads back to DFX while the platform check is open, but not while a ceremony runs', async () => {
      mockCheckPasskeyPlatform.mockReturnValue(new Promise(() => undefined));
      const view = renderPasskey();
      await act(async () => undefined);
      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      fireEvent.click(screen.getByRole('button', { name: 'Back to DFX' }));
      expect(mockNavigate).toHaveBeenCalledWith('/');
      view.unmount();

      // A running login keeps only its Cancel: leaving would drop the passkey prompt the customer is answering.
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back to DFX' })).not.toBeInTheDocument();
    });

    it('keeps Cancel while a login runs, and it gives the login up', async () => {
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderReady();
      await click('Log in');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(mockOnCancel).toHaveBeenCalledTimes(1);
    });

    // Leaving the preparing view of a restore with "Back to DFX" removes the screen while the restore still waits for
    // wallet-api: what it gets afterwards leaves nothing half-done. The session's keys are wiped, nothing opens, no
    // password step or error shows, the tab claim goes back and nothing navigates again. wallet-api does not end the
    // session here: a reload reopened it, so the entry this browser keeps stays for the next load (keptSessions,
    // passkey-reload.ts); a lock removes it.
    it('leaves a running restore with "Back to DFX" without opening anything afterwards', async () => {
      let resolveRestore: (value: OpenPasskey | undefined) => void = () => undefined;
      mockRestore.mockReturnValue(new Promise((next) => (resolveRestore = next)));
      const view = await renderReady();
      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back to DFX' }));
      expect(mockNavigate).toHaveBeenCalledWith('/');
      // the route change removes the screen
      view.unmount();
      const ring = keys();
      // A token of its own: the screen's module keeps the tokens a reload reopened for the whole file.
      await act(async () => resolveRestore({ ...session(ring), token: 'left-restore-token' }));
      expect(ring.wipe).toHaveBeenCalledTimes(1);
      expect(getOpenPasskey()).toBeUndefined();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockSeedState).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(mockEndSession).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });
  });

  // Outside a wallet page (/login) the arrow of the app header is the way back: the sign-in views show no control of
  // their own at the top left, so a view never shows two (decision of 2026-12-15 under the owner's mandate, reversible
  // by the owner).
  describe('outside a wallet page', () => {
    it('shows no Close, Cancel or control of its own at the top left on the platform screens (the header leads back)', async () => {
      mockPathname = '/login';
      for (const report of [
        { available: false, prf: 'unknown' },
        { available: false, reason: 'os-too-old', prf: 'unknown', os: '16.0' },
        { available: false, reason: 'wrong-origin', prf: 'unknown' },
        { available: false, reason: 'in-app-browser', prf: 'unknown' },
      ]) {
        const view = await renderReady(report);
        expect(screen.getByTestId('passkey-flow')).toHaveAttribute('data-variant', 'start');
        expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Back to DFX' })).not.toBeInTheDocument();
        view.unmount();
      }
    });

    it('shows no control of its own at the top left on the login card or while the platform check is open', async () => {
      mockPathname = '/login';
      const view = renderPasskey();
      await act(async () => undefined);
      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      view.unmount();
      await renderReady();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back to DFX' })).not.toBeInTheDocument();
    });

    // Review 2 of #2433: a dismissed prompt and Create a new wallet reach the welcome step on /login as well, beside the
    // arrow of the app header; the step draws no second way back, neither in the card's header nor inline.
    it('shows no way back of its own on the choice or the welcome step', async () => {
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await renderReady();
      await click('Log in');
      expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      await click('Create a new wallet');
      expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
      expect(buttonNames()).toEqual(['Create wallet']);
    });

    // The e-mail step of this tab's e-mail account shows again after every new start of the screen, so on /login the
    // passkey stays one of its actions (the arrow of the header only leaves the sign-in).
    it('keeps "Use a passkey instead" among the actions of the e-mail step, with no way back of its own', async () => {
      const passwordWallet = FeatureFlags.passwordWallet;
      FeatureFlags.passwordWallet = true;
      resetWalletFeatures();
      mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
      rememberEmailAccount({ address: 'customer@example.com' });
      try {
        await renderReady();
        expect(await screen.findByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
        // an action of the step, after its own two
        const names = buttonNames();
        expect(names.slice(-3)).toEqual(['Log in', 'Create a new wallet', 'Use a passkey instead']);
        expect(names.filter((name) => name === 'Use a passkey instead')).toHaveLength(1);
        await click('Use a passkey instead');
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      } finally {
        FeatureFlags.passwordWallet = passwordWallet;
        rememberEmailAccount(undefined);
        mockWalletConfig.mockImplementation(NO_WALLET_CONFIG);
        resetWalletFeatures();
      }
    });
  });

  it('ignores a platform report that arrives after unmount', async () => {
    let resolve: (report: unknown) => void = () => undefined;
    mockCheckPasskeyPlatform.mockReturnValue(new Promise((next) => (resolve = next)));
    const view = renderPasskey();
    view.unmount();
    await act(async () => resolve(READY));
    expect(screen.queryByText('Log in with your passkey')).not.toBeInTheDocument();
  });

  it('shows the platform block', async () => {
    await renderReady({ available: false, reason: 'no-webauthn', prf: 'unknown' });
    expect(screen.getByText('This browser has no passkey support')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('shows the operating system hint with and without a version', async () => {
    const view = await renderReady({ available: false, reason: 'os-too-old', prf: 'unknown', os: '16.0' });
    expect(screen.getByRole('status')).toHaveTextContent('This operating system (16.0) cannot sign in with a passkey.');
    view.unmount();
    await renderReady({ available: false, reason: 'os-too-old', prf: 'unknown', os: 16 });
    expect(screen.getByRole('status')).toHaveTextContent('This operating system cannot sign in with a passkey.');
  });

  describe('in-app browser card', () => {
    const IN_APP = { available: false, reason: 'in-app-browser', prf: 'unknown' };
    const originalAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const originalExec = Object.getOwnPropertyDescriptor(document, 'execCommand');

    afterEach(() => {
      jest.useRealTimers();
      if (originalAgent) Object.defineProperty(navigator, 'userAgent', originalAgent);
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete (navigator as { clipboard?: unknown }).clipboard;
      if (originalExec) Object.defineProperty(document, 'execCommand', originalExec);
      else delete (document as { execCommand?: unknown }).execCommand;
    });

    function setClipboard(value: unknown): void {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
    }

    function setExec(impl: () => boolean): jest.Mock {
      const exec = jest.fn(impl);
      Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: exec });
      return exec;
    }

    // Inside Telegram or Instagram the customer may not open a browser at all: the card leads back to DFX as well.
    // On /login the arrow of the app header leads back instead ("outside a wallet page").
    it('leads back to DFX from the in-app browser card', async () => {
      mockPathname = '/wallet';
      try {
        await renderReady(IN_APP);
        expect(screen.getByText('Open this page in your browser')).toBeInTheDocument();
        const back = screen.getByRole('button', { name: 'Back to DFX' });
        expect(screen.getByTestId('passkey-flow-back')).toContainElement(back);
        fireEvent.click(back);
        expect(mockNavigate).toHaveBeenCalledWith('/');
        expect(mockOpenInSystemBrowser).not.toHaveBeenCalled();
      } finally {
        mockPathname = '/login';
      }
    });

    it('opens the page without its hash in the system browser and hints the iPhone icon', async () => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'iPhone Telegram' });
      window.history.pushState({}, '', '/wallet#section');
      await renderReady(IN_APP);
      expect(screen.getByText('Open this page in your browser')).toBeInTheDocument();
      expect(
        screen.getByText("On iPhone, you'll find the compass or Safari icon at the top right."),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
      expect(mockOpenInSystemBrowser).toHaveBeenCalledWith(`${window.location.origin}/wallet`);
      window.history.pushState({}, '', '/');
    });

    // the address bar no longer shows the invitation, and the system browser has its own storage
    it('hands the invitation the page came with to the system browser and the copied link', async () => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Android Telegram' });
      const writeText = jest.fn().mockResolvedValue(undefined);
      setClipboard({ writeText });
      window.history.pushState({}, '', '/wallet?lang=en#section');
      await renderReady(IN_APP, 'Partner & Co');

      fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
      await click('Copy link');

      const expected = `${window.location.origin}/wallet?lang=en&invite=Partner+%26+Co`;
      expect(mockOpenInSystemBrowser).toHaveBeenCalledWith(expected);
      expect(writeText).toHaveBeenCalledWith(expected);
      window.history.pushState({}, '', '/');
    });

    it('keeps an invite the address bar still shows', async () => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Android Telegram' });
      window.history.pushState({}, '', '/wallet?invite=Shown');
      await renderReady(IN_APP, 'Stored');

      fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));

      expect(mockOpenInSystemBrowser).toHaveBeenCalledWith(`${window.location.origin}/wallet?invite=Shown`);
      window.history.pushState({}, '', '/');
    });

    it('copies the link, shows Copied for 1200 ms and restarts the timer on a second copy', async () => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Android Telegram' });
      const writeText = jest.fn().mockResolvedValue(undefined);
      setClipboard({ writeText });
      await renderReady(IN_APP);
      expect(screen.queryByText("On iPhone, you'll find the compass or Safari icon at the top right.")).toBeNull();
      jest.useFakeTimers();
      await click('Copy link');
      expect(writeText).toHaveBeenCalledWith(window.location.href.split('#')[0]);
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      // Also announced: a live line above the buttons (DFXswiss/app#2111).
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveAttribute('aria-live', 'polite');
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveTextContent('Copied');
      await click('Copied');
      act(() => jest.advanceTimersByTime(1200));
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(screen.getByTestId('passkey-copy-link-status')).toBeEmptyDOMElement();
    });

    it('falls back to execCommand without clipboard, after a rejected writeText and keeps the label on failure', async () => {
      setClipboard(undefined);
      const exec = setExec(() => true);
      const view = await renderReady(IN_APP);
      await click('Copy link');
      expect(exec).toHaveBeenCalledWith('copy');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(document.querySelector('textarea')).toBeNull();
      view.unmount();

      setClipboard({ writeText: jest.fn().mockRejectedValue(new Error('denied')) });
      setExec(() => false);
      const second = await renderReady(IN_APP);
      await click('Copy link');
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      // A refused copy is said, never silent (DFXswiss/app#2111).
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveTextContent('Clipboard is not available.');
      second.unmount();

      setClipboard({});
      setExec(() => {
        throw new Error('exec failed');
      });
      await renderReady(IN_APP);
      await click('Copy link');
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveTextContent('Clipboard is not available.');
    });

    it('says a refused copy also right after a successful one', async () => {
      const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
      setClipboard({ writeText });
      setExec(() => false);
      await renderReady(IN_APP);
      await click('Copy link');
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveTextContent('Copied');
      await click('Copied');
      expect(screen.getByTestId('passkey-copy-link-status')).toHaveTextContent('Clipboard is not available.');
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    });

    it('clears a pending copied timer on unmount', async () => {
      setClipboard({ writeText: jest.fn().mockResolvedValue(undefined) });
      const view = await renderReady(IN_APP);
      jest.useFakeTimers();
      await click('Copy link');
      view.unmount();
      expect(() => act(() => jest.advanceTimersByTime(1200))).not.toThrow();
    });
  });

  it('logs in and opens the desk with the wallet-api session', async () => {
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await renderReady();
    expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    await click('Log in');
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'desk-home' }));
    // The wallet's home is /wallet; the main app's / is never a target of the wallet.
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    expect(mockNavigate).not.toHaveBeenCalledWith('/');
  });

  it('hands a pending invitation link to the desk', () => {
    setOpenPasskey(session());
    renderPasskey(true);

    expect(mockDeskProps.mock.calls.at(-1)?.[0].invitation).toBe(true);
  });

  it('hands the DFX buy and sell form it was given on to the desk', () => {
    const trade = jest.fn();
    setOpenPasskey(session());
    render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        trade={trade}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );

    expect(mockDeskProps.mock.calls.at(-1)?.[0].trade).toBe(trade);
  });

  it('hands the referral page and the support pages it was given on to the desk', () => {
    const referral = jest.fn();
    const support = jest.fn();
    const supportCode = jest.fn();
    setOpenPasskey(session());
    render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        referral={referral}
        support={support}
        supportCode={supportCode}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );

    expect(mockDeskProps.mock.calls.at(-1)?.[0].referral).toBe(referral);
    expect(mockDeskProps.mock.calls.at(-1)?.[0].support).toBe(support);
    expect(mockDeskProps.mock.calls.at(-1)?.[0].supportCode).toBe(supportCode);
  });

  it('passes handbook fixtures to the desk outside production only', async () => {
    window.__dfxHandbookPasskeyBalance = { chf: 1, eur: 2 };
    window.__dfxHandbookPasskeySend = jest.fn();
    try {
      setOpenPasskey(session());
      const view = renderPasskey();
      expect(mockDeskProps.mock.calls.at(-1)?.[0].balance).toEqual({ chf: 1, eur: 2 });
      expect(mockDeskProps.mock.calls.at(-1)?.[0].send).toBe(window.__dfxHandbookPasskeySend);
      expect(mockDeskProps.mock.calls.at(-1)?.[0].scrollRef).toBeDefined();
      view.unmount();
      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        renderPasskey();
        expect(mockDeskProps.mock.calls.at(-1)?.[0].balance).toBeUndefined();
        expect(mockDeskProps.mock.calls.at(-1)?.[0].send).toBeUndefined();
        expect(mockDeskProps.mock.calls.at(-1)?.[0].scrollRef).toBeDefined();
      } finally {
        process.env.NODE_ENV = previous;
      }
    } finally {
      delete window.__dfxHandbookPasskeyBalance;
      delete window.__dfxHandbookPasskeySend;
    }
  });

  it('shows the revoked notice when the desk reports a revocation', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    setOpenPasskey(session());
    renderPasskey();
    await click('desk-revoked');
    expect(screen.getByText('The DFX Web Wallet was revoked.')).toBeInTheDocument();
  });

  it('keeps a session without keys on the login card', async () => {
    const imports = imported();
    mockLogin.mockResolvedValue({ ...session(), keys: undefined, imports });
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(DID_NOT_UNLOCK);
    expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
    expect(getOpenPasskey()).toBeUndefined();
    // The dropped session takes the slot key of its imported wallets with it.
    expect(imports.wipe).toHaveBeenCalledTimes(1);
  });

  it('does not replace a session that opened while the login was running', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    expect(screen.queryByTestId('passkey-creating-card')).not.toBeInTheDocument();
    const other = { ...session(), token: 'other' };
    await act(async () => {
      setOpenPasskey(other);
      finish(session(ring));
    });
    expect(getOpenPasskey()).toBe(other);
    expect(ring.wipe).toHaveBeenCalledTimes(1);
  });

  it('wipes a login result that arrives after unmount', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = await renderReady();
    await click('Log in');
    view.unmount();
    const imports = imported();
    await act(async () => finish({ ...session(ring), imports }));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(imports.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('wipes the slot key of the further wallets of a login result that arrives after unmount', async () => {
    const ring = keys();
    const wallets = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['wallets']> & { wipe: jest.Mock };
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = await renderReady();
    await click('Log in');
    view.unmount();
    await act(async () => finish({ ...session(ring), wallets }));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(wallets.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('wipes a login whose answer settles after a non-discrete removal and before the passive cleanups', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const removeScreen = { current: (): void => undefined };
    const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;

    function Home(): JSX.Element {
      const [connectTo, setConnectTo] = useState<'passkey' | undefined>('passkey');
      removeScreen.current = () => setConnectTo(undefined);
      useLayoutEffect(() => {
        if (connectTo === undefined) {
          finish(session(ring));
          const started = performance.now();
          let elapsed = 0;
          while (elapsed < 20) elapsed = performance.now() - started;
        }
      }, [connectTo]);
      return (
        <>
          {connectTo !== undefined ? (
            <ConnectPasskey
              rootRef={createRef<HTMLDivElement>()}
              wallet={'Passkey' as never}
              isConnect={false}
              onLogin={mockOnLogin}
              onCancel={mockOnCancel}
              onSwitch={mockOnSwitch}
            />
          ) : null}
        </>
      );
    }

    try {
      mockCheckPasskeyPlatform.mockResolvedValue(READY);
      render(<Home />);
      await act(async () => undefined);
      await click('Log in');
      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      expect(mockOnCancel).not.toHaveBeenCalled();

      // Non-discrete removal. The answer settles in the parent's layout effect. The wait makes
      // the commit outlast the scheduler's 5 ms slice, so the passive cleanups run in a later
      // task, as on a slow device.
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
      removeScreen.current();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(ring.wipe).toHaveBeenCalledTimes(1);
      expect(getOpenPasskey()).toBeUndefined();
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });

  it('wipes a register result that arrives after Cancel', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockRegister.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    await click('Create wallet');
    expect(mockRegister).toHaveBeenCalledTimes(1);
    const before = getOpenPasskey();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Creating your wallet' })).toBeInTheDocument();
    await act(async () => finish(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(before);
    expect(screen.queryByRole('heading', { name: 'Creating your wallet' })).not.toBeInTheDocument();
    expect(preparingStatus()).toBeUndefined();
    const nextRing = keys();
    const opened = session(nextRing);
    mockLogin.mockResolvedValueOnce(opened);
    await click('Log in');
    expect(nextRing.wipe).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('returns to the login card when a register fails after Cancel', async () => {
    let fail: (error: unknown) => void = () => undefined;
    mockRegister.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    await click('Create wallet');
    expect(mockRegister).toHaveBeenCalledTimes(1);
    const before = getOpenPasskey();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Creating your wallet' })).toBeInTheDocument();
    await act(async () => fail(new Error('late')));
    expect(getOpenPasskey()).toBe(before);
    expect(screen.queryByRole('heading', { name: 'Creating your wallet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create wallet' })).not.toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    const nextRing = keys();
    const opened = session(nextRing);
    mockLogin.mockResolvedValueOnce(opened);
    await click('Log in');
    expect(nextRing.wipe).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('wipes a login result that arrives after Cancel', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderReady();
    await click('Log in');
    expect(mockLogin).toHaveBeenCalledTimes(1);
    const before = getOpenPasskey();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    await act(async () => finish(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(before);
    expect(preparingStatus()).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    const nextRing = keys();
    const opened = session(nextRing);
    mockLogin.mockResolvedValueOnce(opened);
    await click('Log in');
    expect(nextRing.wipe).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('stays on the login card when a login fails after Cancel', async () => {
    let fail: (error: unknown) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    await renderReady();
    await click('Log in');
    expect(mockLogin).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    await act(async () => fail(new Error('late')));
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    expect(preparingStatus()).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('ignores a login error after unmount', async () => {
    let fail: (error: unknown) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const view = await renderReady();
    await click('Log in');
    view.unmount();
    await act(async () => fail(new Error('late')));
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('returns to the account choice after a dismissed login under StrictMode', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    render(
      <StrictMode>
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />
      </StrictMode>,
    );
    await act(async () => undefined);
    await click('Log in');
    expect(preparingStatus()).toBeUndefined();
    expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
  });

  it('offers the account choice after a dismissed login and registers without an e-mail', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
    const choiceCard = screen.getByTestId('passkey-choice-card');
    expect(choiceCard).toHaveAttribute('aria-hidden', 'true');
    expect(choiceCard).toHaveTextContent('Wallet');
    expect(choiceCard.querySelector('.truncate')?.textContent).toBe('');
    expect(choiceCard.querySelector('#dfxchoice_p0')).not.toBeNull();
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();

    mockLogin.mockRejectedValueOnce(namedError('AbortError'));
    await click('Log in with existing wallet');
    expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();

    await click('Create a new wallet');
    expect(mockRegister).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toHaveFocus();
    const field = screen.getByLabelText('Wallet name') as HTMLInputElement;
    expect(field.value).toMatch(DEFAULT_NAME);

    mockRegister.mockRejectedValueOnce({ code: 'ceremony-cancelled' });
    await act(async () => {
      fireEvent.change(field, { target: { value: '  My savings  ' } });
    });
    await click('Create wallet');
    expect(mockRegister).toHaveBeenLastCalledWith('My savings');
    // A dismissed passkey prompt returns to the welcome step and keeps the name.
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
    expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toBe('  My savings  ');

    const opened = session();
    mockRegister.mockResolvedValueOnce(opened);
    await click('Create wallet');
    expect(mockRegister).toHaveBeenCalledTimes(2);
    expect(mockRegister).toHaveBeenLastCalledWith('My savings');
    expect(getOpenPasskey()).toBe(opened);
  });

  it('does not start a second ceremony while the registration is still open', async () => {
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockRegister.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    const field = screen.getByLabelText('Wallet name');
    const create = screen.getByRole('button', { name: 'Create wallet' });
    const chosen = (field as HTMLInputElement).value;
    // Both events land in one act scope, so React has not yet swapped the welcome step for the create screen.
    await act(async () => {
      fireEvent.click(create);
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Creating your wallet' })).toHaveFocus();
    expect(screen.getByTestId('passkey-creating-card')).toHaveTextContent(chosen);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.',
    );
    expect(preparingStatus()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);

    const opened = session();
    await act(async () => finish(opened));
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('goes back from the welcome step to the account choice without a ceremony', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    onWalletPage();
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    await click('Back');
    expect(screen.getByText('Do you already have a DFX Web Wallet?')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('keeps the welcome step on an invalid name and does not start the ceremony', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: '   ' } });
    });
    await click('Create wallet');
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a wallet name.');
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('shows a name the wallet package rejects on the name field and registers under the changed name', async () => {
    const rejected = Object.assign(new Error('invalid wallet name'), { code: 'invalid-wallet-name' });
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    onWalletPage();
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    mockRegister.mockRejectedValueOnce(rejected);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'Refused' } });
    });
    await click('Create wallet');
    expect(mockRegister).toHaveBeenLastCalledWith('Refused');

    // Back on the welcome step with the name kept and the rejection on the focused field.
    const field = screen.getByLabelText('Wallet name') as HTMLInputElement;
    expect(field.value).toBe('Refused');
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_REJECTED);
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    await click('Create wallet');
    expect(mockRegister).toHaveBeenCalledTimes(1);

    // A new welcome step starts without the rejection.
    await click('Back');
    await click('Create a new wallet');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toMatch(DEFAULT_NAME);
    mockRegister.mockRejectedValueOnce(rejected);
    await click('Create wallet');
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_REJECTED);

    // Changing the name clears the rejection and the next attempt uses the new name.
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'Accepted' } });
    });
    expect(screen.queryByRole('alert')).toBeNull();
    const opened = session();
    mockRegister.mockResolvedValueOnce(opened);
    await click('Create wallet');
    expect(mockRegister).toHaveBeenLastCalledWith('Accepted');
    expect(getOpenPasskey()).toBe(opened);
  });

  it('keeps the generic sentence for a wallet-name code on login', async () => {
    mockLogin.mockRejectedValueOnce({ code: 'invalid-wallet-name' });
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });

  it('goes back from the welcome step to the unknown card it was opened from', async () => {
    mockLogin.mockRejectedValueOnce(UNKNOWN_PASSKEY_REFUSAL);
    onWalletPage();
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    await click('Back');
    expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
  });

  it('shows the unknown card and keeps it after a later dismissed login', async () => {
    mockLogin.mockRejectedValueOnce(UNKNOWN_PASSKEY_REFUSAL);
    await renderReady();
    await click('Log in');
    const notice = screen.getByTestId('passkey-login-notice');
    expect(notice).toHaveTextContent('This passkey does not belong to a DFX Web Wallet');
    expect(notice).toHaveClass('bg-[#eef2f8]');
    expect(notice.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await click('Try again');
    expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
    mockRegister.mockResolvedValueOnce(session());
    await createWallet();
    expect(mockRegister).toHaveBeenCalledWith(expect.stringMatching(DEFAULT_NAME));
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('shows the unknown card for a PasskeyCredentialNotFound answer and lets the user register', async () => {
    const body = { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' };
    mockLogin.mockRejectedValueOnce(Object.assign(new Error('Request failed'), { cause: body }));
    await renderReady();
    await click('Log in');
    expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    const opened = session();
    mockRegister.mockResolvedValueOnce(opened);
    await createWallet();
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
  });

  it('opens the unknown card from the existing-account login', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError')).mockRejectedValueOnce(UNKNOWN_PASSKEY_REFUSAL);
    await renderReady();
    await click('Log in');
    await click('Log in with existing wallet');
    expect(screen.getByText('This passkey does not belong to a DFX Web Wallet')).toBeInTheDocument();
  });

  it.each([
    ['login', 'Log in'],
    ['authenticate', 'Log in with existing wallet'],
    ['register', 'Create a new wallet'],
  ])('shows the PRF sentence for %s and retries the same ceremony', async (entry, button) => {
    const prf = { code: 'prf-unavailable' };
    mockLogin.mockReset();
    mockRegister.mockReset();
    if (entry === 'login') mockLogin.mockRejectedValueOnce(prf);
    else mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    if (entry !== 'login') {
      if (entry === 'authenticate') mockLogin.mockRejectedValueOnce(prf);
      else mockRegister.mockRejectedValueOnce(prf);
      await click(button);
      if (entry === 'register') await click('Create wallet');
    }
    expect(screen.getByRole('alert')).toHaveTextContent(PRF);
    expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    mockRegister.mockResolvedValue(opened);
    await click('Try again');
    expect(getOpenPasskey()).toBe(opened);
    if (entry === 'register') {
      expect(mockRegister).toHaveBeenCalledTimes(2);
      // Try again registers under the same name as the first attempt.
      expect(mockRegister.mock.calls[1][0]).toBe(mockRegister.mock.calls[0][0]);
      expect(mockRegister.mock.calls[0][0]).toMatch(DEFAULT_NAME);
    }
  });

  it('shows the generic sentence for any other error and for an unknown credential on register', async () => {
    mockLogin.mockRejectedValueOnce(new Error('raw server text'));
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();

    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await click('Try again');
    mockRegister.mockRejectedValueOnce(UNKNOWN_PASSKEY_REFUSAL);
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });

  it.each([
    [{ statusCode: 0, message: 'Network error: Failed to fetch' }, UNREACHABLE],
    [{ statusCode: 502, message: 'Bad Gateway' }, UNREACHABLE],
    [{ statusCode: 404, message: 'Cannot POST /v1/wallet/passkey/authenticate/begin' }, UNREACHABLE],
    [{ statusCode: 429, code: 'ChallengeRateLimited', message: 'ChallengeRateLimited' }, RATE_LIMITED],
  ])('names the cause of a refused login (%j) instead of the raw message', async (error, sentence) => {
    mockLogin.mockRejectedValueOnce(error);
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
    expect(screen.queryByText(error.message)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps the generic sentence when a register ends with the unknown-passkey code', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    mockRegister.mockRejectedValueOnce({ statusCode: 404, code: 'PasskeyCredentialNotFound' });
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });
});

// The switch walletCreateOnError: "Create a new wallet" on the error card of a failed login. The cases set it
// themselves, independent of loc.json, and give it back afterwards.
describe('ConnectPasskey error card with a way to a new wallet', () => {
  const walletCreateOnErrorDefault = FeatureFlags.walletCreateOnError;

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    setOpenPasskey(undefined);
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
    FeatureFlags.walletCreateOnError = true;
  });

  afterAll(() => {
    FeatureFlags.walletCreateOnError = walletCreateOnErrorDefault;
  });

  it('offers only Try again on the error card of a failed login while the switch is off', async () => {
    FeatureFlags.walletCreateOnError = false;
    mockLogin.mockRejectedValueOnce(new Error('raw server text'));
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(buttonNames()).toEqual(['Try again']);
  });

  it('keeps only Try again on the error card of a failed registration, which creates the wallet again', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    mockRegister.mockRejectedValueOnce(new Error('raw server text'));
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(buttonNames()).toEqual(['Try again']);
  });

  // Owner decision of 2026-12-11: /wallet shows no way to the recovery words before the wallet is open.
  it('offers no emergency words on the login card or on the error card, also when wallet-api is unreachable', async () => {
    const view = await renderReady();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(view.container).not.toHaveTextContent(/recovery words|Emergency/i);
    expect(screen.queryByTestId('passkey-emergency-words')).not.toBeInTheDocument();

    mockLogin.mockRejectedValueOnce(Object.assign(new Error('Network error'), { statusCode: 0 }));
    await click('Log in');
    // A login without an answer (status 0) gets the M-14 sentence for an unreachable wallet service.
    expect(screen.getByRole('alert')).toHaveTextContent('The wallet service cannot be reached right now.');
    expect(view.container).not.toHaveTextContent(/recovery words|Emergency|not reachable/i);
    expect(screen.queryByTestId('passkey-emergency-words')).not.toBeInTheDocument();
    // on /login the arrow of the app header is the way back of the error card (no way back of its own)
    expect(buttonNames()).toEqual(['Try again', 'Create a new wallet']);
  });

  it('offers a new wallet on the error card of a failed login, through the welcome step of the entry screen', async () => {
    mockLogin.mockRejectedValueOnce(new Error('raw server text'));
    onWalletPage();
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('bg-dfxBlue-800');
    // Secondary to Try again: the outlined button of the card, under it.
    const create = screen.getByRole('button', { name: 'Create a new wallet' });
    expect(create).toHaveClass('border-dfxGray-500', 'bg-white');
    expect(create).not.toHaveClass('bg-dfxBlue-800');

    await click('Create a new wallet');
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
    expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toMatch(DEFAULT_NAME);
    expect(mockRegister).not.toHaveBeenCalled();

    // Back shows the error card again with its sentence.
    await click('Back');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    const opened = session();
    mockRegister.mockResolvedValueOnce(opened);
    await createWallet();
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledWith(expect.stringMatching(DEFAULT_NAME));
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('offers a new wallet on the error card of the existing-account login as well', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError')).mockRejectedValueOnce({ code: 'prf-unavailable' });
    await renderReady();
    await click('Log in');
    await click('Log in with existing wallet');
    expect(screen.getByRole('alert')).toHaveTextContent(PRF);
    await click('Create a new wallet');
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
  });

  it('returns from a dismissed registration to the error card it came from, whose Try again logs in again', async () => {
    mockLogin.mockRejectedValueOnce({ code: 'prf-unavailable' });
    onWalletPage();
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(PRF);

    mockRegister.mockRejectedValueOnce(namedError('NotAllowedError'));
    await createWallet();
    // The dismissed passkey prompt keeps the welcome step; Back leads to the error card with its own sentence.
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
    await click('Back');
    expect(screen.getByRole('alert')).toHaveTextContent(PRF);
    expect(screen.getByRole('button', { name: 'Create a new wallet' })).toBeInTheDocument();

    const opened = session();
    mockLogin.mockResolvedValueOnce(opened);
    await click('Try again');
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
  });
});

describe('ConnectPasskey with a passkey without PRF', () => {
  const GOOD = 'correct horse battery';
  const locked = (): OpenPasskey => ({ token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' });
  const passwordWallet = () => ({ lock: jest.fn() }) as unknown as NonNullable<OpenPasskey['password']>;
  const unlocked = (ring = keys()): OpenPasskey => ({ ...locked(), keys: ring, password: passwordWallet() });
  const original = FeatureFlags.passwordWallet;

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    setOpenPasskey(undefined);
    FeatureFlags.passwordWallet = true;
    mockUnlockFromDevice.mockResolvedValue(undefined);
  });

  afterAll(() => {
    FeatureFlags.passwordWallet = original;
  });

  const REMEMBER =
    'Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.';

  function type(label: string, value: string): void {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }

  async function loginLocked(walletSeed: unknown): Promise<void> {
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed });
    await renderReady();
    await click('Log in');
  }

  it('unlocks a password account with its password and opens the wallet', async () => {
    await loginLocked({ id: 'seed' });
    expect(mockSeedState).toHaveBeenCalledWith(locked());
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(getOpenPasskey()).toBeUndefined();

    mockUnlockWithPassword.mockRejectedValueOnce({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' });
    type('Password', 'wrong password');
    await click('Unlock');
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');
    expect(getOpenPasskey()).toBeUndefined();

    const opened = unlocked();
    mockUnlockWithPassword.mockResolvedValueOnce(opened);
    type('Password', GOOD);
    await click('Unlock');
    expect(mockUnlockWithPassword).toHaveBeenLastCalledWith(locked(), GOOD, true);
    expect(mockUnlockFromDevice).toHaveBeenCalledWith(locked());
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('opens the details page of an asset for an unlocked password account', async () => {
    mockParams = { asset: 'BTC' };
    mockPathname = '/wallet/asset/BTC';
    await loginLocked({ id: 'seed' });
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.queryByTestId('asset-details')).not.toBeInTheDocument();

    mockUnlockWithPassword.mockResolvedValueOnce(unlocked());
    type('Password', GOOD);
    await click('Unlock');
    expect(screen.getByTestId('asset-details')).toHaveTextContent('BTC');
    expect(screen.getByTestId('asset-details')).toHaveAttribute('data-token', 'wallet-token');
  });

  it('keeps nothing on this device when the customer unticks it', async () => {
    await loginLocked({ id: 'seed' });
    const box = screen.getByLabelText(REMEMBER);
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(box).not.toBeChecked();

    mockUnlockWithPassword.mockResolvedValueOnce(unlocked());
    type('Password', GOOD);
    await click('Unlock');
    expect(mockUnlockWithPassword).toHaveBeenLastCalledWith(locked(), GOOD, false);
  });

  it('opens the wallet after the passkey sign-in with the data key of this device, without the password', async () => {
    const opened = unlocked();
    mockUnlockFromDevice.mockResolvedValueOnce(opened);
    await loginLocked({ id: 'seed' });
    expect(mockUnlockFromDevice).toHaveBeenCalledWith(locked());
    expect(mockUnlockWithPassword).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('does not look for a device key while the account has no stored seed', async () => {
    await loginLocked(null);
    expect(mockUnlockFromDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
    // The password manager saves the password under the account of this wallet, never under another login.
    expect(screen.getByTestId('passkey-password-username')).toHaveValue('DFX Wallet account-1');
  });

  it('shows a seed mismatch of the device key as an error and opens nothing', async () => {
    mockUnlockFromDevice.mockRejectedValueOnce(new Error(SEED_MISMATCH));
    await loginLocked({ id: 'seed' });
    expect(screen.getByText(SEED_MISMATCH)).toBeInTheDocument();
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('wipes a ring from the device that comes after the screen was closed', async () => {
    let finish: (value: OpenPasskey | undefined) => void = () => undefined;
    mockUnlockFromDevice.mockReturnValueOnce(
      new Promise<OpenPasskey | undefined>((resolve) => {
        finish = resolve;
      }),
    );
    await loginLocked({ id: 'seed' });
    await click('Cancel');
    const late = unlocked();
    await act(async () => finish(late));
    expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
    expect(late.password?.lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('wipes a ring from the device when another session opened meanwhile', async () => {
    let finish: (value: OpenPasskey | undefined) => void = () => undefined;
    mockUnlockFromDevice.mockReturnValueOnce(
      new Promise<OpenPasskey | undefined>((resolve) => {
        finish = resolve;
      }),
    );
    await loginLocked({ id: 'seed' });
    const other = unlocked();
    act(() => setOpenPasskey(other));
    const late = unlocked();
    await act(async () => finish(late));
    expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
    expect(late.password?.lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(other);
  });

  it('shows no password step when the screen was closed before the device answered without a key', async () => {
    let finish: (value: OpenPasskey | undefined) => void = () => undefined;
    mockUnlockFromDevice.mockReturnValueOnce(
      new Promise<OpenPasskey | undefined>((resolve) => {
        finish = resolve;
      }),
    );
    await loginLocked({ id: 'seed' });
    await click('Cancel');
    await act(async () => finish(undefined));
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('sets the password of a password account whose seed is not stored yet', async () => {
    await loginLocked(null);
    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();

    const opened = unlocked();
    mockCreatePasswordWallet.mockResolvedValueOnce(opened);
    type('Password', GOOD);
    type('Confirm password', GOOD);
    await click('Set password');
    expect(mockCreatePasswordWallet).toHaveBeenCalledWith(locked(), GOOD, true);
    expect(getOpenPasskey()).toBe(opened);
  });

  it('registers a password account with the switch on and goes on to the password step', async () => {
    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: null });
    await renderReady();
    await click('Log in');
    await createWallet();
    expect(mockRegisterAllowsPassword).toHaveBeenCalledWith(true);
    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
    // The account was just created without a seed: no read of wallet-api, so no failed read can offer a retry that
    // registers a second passkey.
    expect(mockSeedState).not.toHaveBeenCalled();
    expect(mockRegister).toHaveBeenCalledTimes(1);
  });

  it.each(['set', 'unlock after already set'])(
    'signs in on Try again after a seed mismatch of a new account in the %s step, and never registers again',
    async (path) => {
      mockLogin.mockRejectedValueOnce({ code: 'PasskeyCredentialNotFound' });
      mockRegister.mockResolvedValue(locked());
      await renderReady();
      await click('Log in');
      await createWallet();
      expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
      if (path === 'set') {
        mockCreatePasswordWallet.mockRejectedValueOnce(new Error(SEED_MISMATCH));
        type('Password', GOOD);
        type('Confirm password', GOOD);
        await click('Set password');
      } else {
        mockCreatePasswordWallet.mockRejectedValueOnce({ code: 'wallet-seed-exists' });
        type('Password', GOOD);
        type('Confirm password', GOOD);
        await click('Set password');
        mockUnlockWithPassword.mockRejectedValueOnce(new Error(SEED_MISMATCH));
        type('Password', GOOD);
        await click('Unlock');
      }
      expect(screen.getByText(SEED_MISMATCH)).toBeInTheDocument();

      mockLogin.mockResolvedValueOnce(session());
      await click('Try again');
      expect(mockRegister).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    },
  );

  it.each(['answer', 'failure'])(
    'drops the password step when another session opened before its %s came in',
    async (outcome) => {
      await loginLocked({ id: 'seed' });
      let settle: (value: OpenPasskey) => void = () => undefined;
      let refuse: (error: unknown) => void = () => undefined;
      mockUnlockWithPassword.mockReturnValueOnce(
        new Promise<OpenPasskey>((resolve, reject) => {
          settle = resolve;
          refuse = reject;
        }),
      );
      type('Password', GOOD);
      await click('Unlock');
      const other = unlocked();
      act(() => setOpenPasskey(other));
      const late = unlocked();
      await act(async () =>
        outcome === 'answer'
          ? settle(late)
          : refuse({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }),
      );
      expect(getOpenPasskey()).toBe(other);
      if (outcome === 'answer') {
        expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
        expect(late.password?.lock).toHaveBeenCalledTimes(1);
      }
      // "Use another passkey" brings the start screen, not the old account's password step.
      act(() => setOpenPasskey(undefined));
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    },
  );

  it.each(['answer', 'failure'])(
    'drops the password step when another session opened and closed again before its %s came in',
    async (outcome) => {
      await loginLocked({ id: 'seed' });
      let settle: (value: OpenPasskey) => void = () => undefined;
      let refuse: (error: unknown) => void = () => undefined;
      mockUnlockWithPassword.mockReturnValueOnce(
        new Promise<OpenPasskey>((resolve, reject) => {
          settle = resolve;
          refuse = reject;
        }),
      );
      type('Password', GOOD);
      await click('Unlock');
      // Another session opens and its user takes "Use another passkey" before the answer is in (A, B, A).
      act(() => setOpenPasskey(unlocked()));
      act(() => setOpenPasskey(undefined));
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

      const late = unlocked();
      await act(async () =>
        outcome === 'answer'
          ? settle(late)
          : refuse({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }),
      );
      // The late answer opens nothing and leaves nothing behind.
      expect(getOpenPasskey()).toBeUndefined();
      if (outcome === 'answer') {
        expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
        expect(late.password?.lock).toHaveBeenCalledTimes(1);
      }
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    },
  );

  it.each(['answer', 'failure'])(
    'leaves a session that opened just before the %s alone, before any render',
    async (outcome) => {
      await loginLocked({ id: 'seed' });
      let settle: (value: OpenPasskey) => void = () => undefined;
      let refuse: (error: unknown) => void = () => undefined;
      mockUnlockWithPassword.mockReturnValueOnce(
        new Promise<OpenPasskey>((resolve, reject) => {
          settle = resolve;
          refuse = reject;
        }),
      );
      type('Password', GOOD);
      await click('Unlock');
      const other = unlocked();
      const late = unlocked();
      // The other session is in the store before React renders and before the answer's callback runs.
      await act(async () => {
        setOpenPasskey(other);
        if (outcome === 'answer') settle(late);
        else refuse({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' });
      });
      expect(getOpenPasskey()).toBe(other);
      if (outcome === 'answer') {
        expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
        expect(late.password?.lock).toHaveBeenCalledTimes(1);
      }
      act(() => setOpenPasskey(undefined));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    },
  );

  it('ignores a device unlock that answers after another session opened just before it', async () => {
    let answer: (value: OpenPasskey | undefined) => void = () => undefined;
    mockUnlockFromDevice.mockReturnValueOnce(
      new Promise<OpenPasskey | undefined>((resolve) => {
        answer = resolve;
      }),
    );
    await loginLocked({ id: 'seed' });
    const other = unlocked();
    const late = unlocked();
    await act(async () => {
      setOpenPasskey(other);
      answer(late);
    });
    expect(getOpenPasskey()).toBe(other);
    expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
    expect(late.password?.lock).toHaveBeenCalledTimes(1);
  });

  it.each(['still open', 'closed again'])(
    'shows no failure of the seed read, the device unlock or the login when another session opened meanwhile (%s)',
    async (other) => {
      const failures: [string, () => void][] = [];
      // The seed read fails with a rate limit.
      let failSeed: (error: unknown) => void = () => undefined;
      mockLogin.mockResolvedValue(locked());
      mockSeedState.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          failSeed = reject;
        }),
      );
      failures.push(['seed read', () => failSeed({ statusCode: 429, code: 'WalletSeedRateLimited' })]);
      await renderReady();

      const check = async (fail: () => void) => {
        const session = unlocked();
        act(() => setOpenPasskey(session));
        if (other === 'closed again') act(() => setOpenPasskey(undefined));
        await act(async () => fail());
        if (other === 'still open') {
          expect(getOpenPasskey()).toBe(session);
          act(() => setOpenPasskey(undefined));
        }
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      };

      await click('Log in');
      await check(failures[0][1]);

      // The device unlock fails with a seed mismatch.
      let failDevice: (error: unknown) => void = () => undefined;
      mockSeedState.mockResolvedValueOnce({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      mockUnlockFromDevice.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          failDevice = reject;
        }),
      );
      await click('Log in');
      await check(() => failDevice(new Error(SEED_MISMATCH)));

      // The login itself fails.
      let failLogin: (error: unknown) => void = () => undefined;
      mockLogin.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          failLogin = reject;
        }),
      );
      await click('Log in');
      await check(() => failLogin(new Error('offline')));
    },
  );

  it.each(['keys', 'password account'])(
    'drops a login that succeeds with %s after another session opened and closed again during its prompt',
    async (answer) => {
      let finish: (value: OpenPasskey) => void = () => undefined;
      mockLogin.mockReturnValueOnce(
        new Promise<OpenPasskey>((resolve) => {
          finish = resolve;
        }),
      );
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      await renderReady();
      await click('Log in');
      act(() => setOpenPasskey(unlocked()));
      act(() => setOpenPasskey(undefined));
      const ring = keys();
      await act(async () => finish(answer === 'keys' ? session(ring) : locked()));
      // Like its failure: nothing opens, nothing shows, the keys are wiped.
      expect(getOpenPasskey()).toBeUndefined();
      if (answer === 'keys') expect(ring.wipe).toHaveBeenCalledTimes(1);
      expect(mockSeedState).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    },
  );

  it('ignores a seed read that answers after another session opened and closed again', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await renderReady();
    await click('Log in');
    act(() => setOpenPasskey(unlocked()));
    act(() => setOpenPasskey(undefined));
    await act(async () => answer({ seedProtection: 'password', walletSeed: { id: 'seed' } }));
    expect(mockUnlockFromDevice).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
  });

  it('keeps the sentences of the codes for a rate limit and a refused registration while the switch is off', async () => {
    FeatureFlags.passwordWallet = false;
    mockLogin.mockRejectedValueOnce({ statusCode: 429, code: 'WalletSeedRateLimited' });
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(RATE_LIMITED);
    expect(screen.queryByText('Too many attempts. Please wait a while and try again.')).not.toBeInTheDocument();

    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
    await click('Try again');
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This part of the wallet is not available right now. Please try again later.',
    );
    expect(screen.queryByText('This passkey cannot hold a wallet on this device.')).not.toBeInTheDocument();
  });

  it('names only WalletFeatureDisabled on a registration as a passkey that cannot hold a wallet', async () => {
    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockRejectedValue({ statusCode: 404, code: 'NotFound' });
    await renderReady();
    await click('Log in');
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });

  it.each(['wallet-seed-exists', 'WalletSeedExists'])(
    'switches to the unlock step when the seed is stored already (%s)',
    async (code) => {
      await loginLocked(null);
      mockCreatePasswordWallet.mockRejectedValueOnce({ code });
      type('Password', GOOD);
      type('Confirm password', GOOD);
      await click('Set password');
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    },
  );

  it('shows a seed mismatch as an error and a rate limit or another failure on the step', async () => {
    await loginLocked({ id: 'seed' });
    mockUnlockWithPassword.mockRejectedValueOnce({ statusCode: 429 });
    type('Password', GOOD);
    await click('Unlock');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Please wait a while and try again.');

    mockUnlockWithPassword.mockRejectedValueOnce(new Error('offline'));
    type('Password', GOOD);
    await click('Unlock');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);

    mockUnlockWithPassword.mockRejectedValueOnce(new Error(SEED_MISMATCH));
    type('Password', GOOD);
    await click('Unlock');
    expect(screen.getByText(SEED_MISMATCH)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  // Outside a wallet page (/login) the arrow of the app header is the way back: the step draws none of its own, and the
  // header's removal of the screen gives it up (the case "ends the locked session ... when the screen leaves the page").
  it('shows no way back of its own on the password step outside a wallet page', async () => {
    await loginLocked({ id: 'seed' });
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('drops the locked session on Cancel and wipes an answer that comes after it', async () => {
    onWalletPage();
    await loginLocked({ id: 'seed' });
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockUnlockWithPassword.mockReturnValueOnce(
      new Promise<OpenPasskey>((resolve) => {
        finish = resolve;
      }),
    );
    type('Password', GOOD);
    await click('Unlock');
    await click('Back');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    const late = unlocked();
    await act(async () => finish(late));
    expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
    expect(late.password?.lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
  });

  // Switch walletPasskeyOnOpen: a return through the back/forward cache is an opening. The password step goes when the
  // page goes into that cache (as Cancel does), so back on the page the passkey is asked first, never the password alone.
  describe('the back/forward cache with walletPasskeyOnOpen', () => {
    const configured = FeatureFlags.walletPasskeyOnOpen;
    const hide = (persisted: boolean) =>
      act(() => {
        window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
      });

    afterEach(() => {
      FeatureFlags.walletPasskeyOnOpen = configured;
    });

    it('leaves the password step when the page goes into the cache, not when it is unloaded', async () => {
      FeatureFlags.walletPasskeyOnOpen = true;
      await loginLocked({ id: 'seed' });
      hide(false);
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      hide(true);
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      expect(getOpenPasskey()).toBeUndefined();
    });

    it('does nothing on a page without a password step', async () => {
      FeatureFlags.walletPasskeyOnOpen = true;
      await renderReady();
      hide(true);
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    });

    it('keeps the password step while the switch is off', async () => {
      FeatureFlags.walletPasskeyOnOpen = false;
      await loginLocked({ id: 'seed' });
      hide(true);
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
    });
  });

  it.each([
    ['the switch is off on wallet-api', { statusCode: 403, code: 'WalletFeatureDisabled' }],
    ['wallet-api has no seed route', { statusCode: 404, code: 'NotFound' }],
  ])('keeps the old answer when %s', async (_case, refusal) => {
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockRejectedValue(refusal);
    await renderReady();
    await click('Log in');
    expect(screen.getByText(DID_NOT_UNLOCK)).toBeInTheDocument();
    expect(mockUnlockFromDevice).not.toHaveBeenCalled();
  });

  it('shows the rate limit of the seed read, and the generic error for any other failure of it', async () => {
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockRejectedValueOnce({ statusCode: 429, code: 'WalletSeedRateLimited' });
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Please wait a while and try again.');

    mockSeedState.mockRejectedValueOnce(new Error('offline'));
    await click('Try again');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });

  it('asks for the password when the device store fails', async () => {
    mockUnlockFromDevice.mockRejectedValueOnce(new Error('IndexedDB blocked'));
    await loginLocked({ id: 'seed' });
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
  });

  // Only a restore shows a kept copy instead: after a passkey sign-in the password step follows as before.
  it('asks for the password after a sign-in whose device unlock cannot reach wallet-api', async () => {
    mockUnlockFromDevice.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await loginLocked({ id: 'seed' });
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
  });

  it('refuses a passkey without PRF as such while wallet-api has the password wallet off', async () => {
    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
    await renderReady();
    await click('Log in');
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(PRF);
  });

  it('registers without a password account while the switch is off', async () => {
    FeatureFlags.passwordWallet = false;
    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockResolvedValue(session());
    await renderReady();
    await click('Log in');
    await createWallet();
    expect(mockRegisterAllowsPassword).toHaveBeenCalledWith(false);
    expect(mockSeedState).not.toHaveBeenCalled();
  });

  it.each(['seed state', 'device'])(
    'drops the locked session when another session opened while the %s answer was out',
    async (step) => {
      let answer: (value: unknown) => void = () => undefined;
      const held = new Promise((resolve) => {
        answer = resolve;
      });
      mockLogin.mockResolvedValue(locked());
      if (step === 'seed state') {
        mockSeedState.mockReturnValueOnce(held);
      } else {
        mockSeedState.mockResolvedValueOnce({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockReturnValueOnce(held);
      }
      await renderReady();
      await click('Log in');
      const other = unlocked();
      act(() => setOpenPasskey(other));
      await act(async () =>
        answer(step === 'seed state' ? { seedProtection: 'password', walletSeed: { id: 'seed' } } : undefined),
      );
      expect(getOpenPasskey()).toBe(other);
      // "Use another passkey" brings the start screen, not the old account's password step.
      act(() => setOpenPasskey(undefined));
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    },
  );

  it('keeps the choice of the checkbox and says why when the seed is stored already', async () => {
    await loginLocked(null);
    fireEvent.click(screen.getByLabelText(REMEMBER));
    mockCreatePasswordWallet.mockRejectedValueOnce({ code: 'wallet-seed-exists' });
    type('Password', GOOD);
    type('Confirm password', GOOD);
    await click('Set password');
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(
      screen.getByText('The password of this wallet is already set. Enter it to open the wallet.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(REMEMBER)).not.toBeChecked();

    mockUnlockWithPassword.mockResolvedValueOnce(unlocked());
    type('Password', GOOD);
    await click('Unlock');
    expect(mockUnlockWithPassword).toHaveBeenLastCalledWith(locked(), GOOD, false);
  });

  it('shows no failure of a step that was cancelled and blocks a login until its answer is in', async () => {
    onWalletPage();
    await loginLocked({ id: 'seed' });
    let fail: (error: unknown) => void = () => undefined;
    mockUnlockWithPassword.mockReturnValueOnce(
      new Promise<OpenPasskey>((_resolve, reject) => {
        fail = reject;
      }),
    );
    type('Password', GOOD);
    await click('Unlock');
    await click('Back');
    // The screen waits for the cancelled step instead of showing a Log in button that would do nothing.
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    mockLogin.mockClear();

    await act(async () => fail({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    await click('Log in');
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('wipes an answer that comes after the screen left the page', async () => {
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const view = await renderReady();
    await click('Log in');
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockUnlockWithPassword.mockReturnValueOnce(
      new Promise<OpenPasskey>((resolve) => {
        finish = resolve;
      }),
    );
    type('Password', GOOD);
    await click('Unlock');
    view.unmount();

    const late = unlocked();
    await act(async () => finish(late));
    expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('keeps the old answer without a password for a PRF account, for a session without account and with the switch off', async () => {
    mockLogin.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'prf', walletSeed: null });
    await renderReady();
    await click('Log in');
    expect(screen.getByText(DID_NOT_UNLOCK)).toBeInTheDocument();

    mockLogin.mockResolvedValue({ token: 'wallet-token', bitcoinNetwork: 'regtest' });
    await click('Log in');
    expect(mockSeedState).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DID_NOT_UNLOCK)).toBeInTheDocument();

    FeatureFlags.passwordWallet = false;
    mockLogin.mockResolvedValue(locked());
    await click('Log in');
    expect(mockSeedState).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DID_NOT_UNLOCK)).toBeInTheDocument();
  });

  it('ignores a seed state that comes after the screen was closed', async () => {
    mockLogin.mockResolvedValue(locked());
    let answer: (value: unknown) => void = () => undefined;
    mockSeedState.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await renderReady();
    await click('Log in');
    await click('Cancel');
    await act(async () => answer({ seedProtection: 'password', walletSeed: null }));
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  // M-07 on the password path: the step holds the tab claim of its ceremony, and every locked session that never
  // opens the wallet is ended on wallet-api, as the passkey logins that do not open it.
  describe('with the wallet guards (M-07)', () => {
    function held<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
      let resolve: (value: T) => void = () => undefined;
      let reject: (error: unknown) => void = () => undefined;
      const promise = new Promise<T>((ok, fail) => {
        resolve = ok;
        reject = fail;
      });
      return { promise, resolve, reject };
    }

    beforeEach(() => {
      mockClaim.mockResolvedValue('acquired');
      setWalletLockReason(undefined);
      // The restore of a reload claims the tab too; these cases count the claims of their own ceremony.
      FeatureFlags.walletReload = false;
    });

    afterEach(() => {
      setOpenPasskey(undefined);
      setWalletLockReason(undefined);
      FeatureFlags.walletReload = true;
    });

    it('keeps the tab claim through the password step and gives it back once the wallet is open', async () => {
      setWalletLockReason('signed-out');
      await loginLocked({ id: 'seed' });
      expect(mockClaim).toHaveBeenCalledTimes(1);
      expect(mockRelease).not.toHaveBeenCalled();
      expect(mockEndSession).not.toHaveBeenCalled();

      const opened = unlocked();
      mockUnlockWithPassword.mockResolvedValueOnce(opened);
      type('Password', GOOD);
      await click('Unlock');
      expect(getOpenPasskey()).toBe(opened);
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(mockEndSession).not.toHaveBeenCalled();
      expect(getWalletLockReason()).toBeUndefined();
    });

    it('ends the locked session and gives the claim back on Cancel', async () => {
      onWalletPage();
      await loginLocked(null);
      await click('Back');
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
      expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    it('ends the session of a cancelled step only when its answer is in', async () => {
      onWalletPage();
      await loginLocked({ id: 'seed' });
      const answer = held<OpenPasskey>();
      mockUnlockWithPassword.mockReturnValueOnce(answer.promise);
      type('Password', GOOD);
      await click('Unlock');
      await click('Back');
      expect(mockEndSession).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledTimes(1);

      const late = unlocked();
      await act(async () => answer.resolve(late));
      expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(late);
      expect(getOpenPasskey()).toBeUndefined();
    });

    it('ends the session of a cancelled step whose answer fails', async () => {
      onWalletPage();
      await loginLocked({ id: 'seed' });
      const answer = held<OpenPasskey>();
      mockUnlockWithPassword.mockReturnValueOnce(answer.promise);
      type('Password', GOOD);
      await click('Unlock');
      await click('Back');
      await act(async () => answer.reject(new Error('offline')));
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
    });

    it('ends the locked session and gives the claim back when the screen leaves the page', async () => {
      mockLogin.mockResolvedValue(locked());
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: null });
      const view = await renderReady();
      await click('Log in');
      expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
      view.unmount();
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
      expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    it('ends the session of a step that left the page with its answer out when the answer fails', async () => {
      mockLogin.mockResolvedValue(locked());
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      const view = await renderReady();
      await click('Log in');
      const answer = held<OpenPasskey>();
      mockUnlockWithPassword.mockReturnValueOnce(answer.promise);
      type('Password', GOOD);
      await click('Unlock');
      view.unmount();
      expect(mockEndSession).not.toHaveBeenCalled();
      await act(async () => answer.reject({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }));
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
    });

    it('sends no password when another tab took the wallet over during the step, and offers Use here', async () => {
      await loginLocked({ id: 'seed' });
      mockHoldsTab.mockReturnValue(false);
      type('Password', GOOD);
      await click('Unlock');
      expect(mockUnlockWithPassword).not.toHaveBeenCalled();
      expect(mockEndSession).toHaveBeenCalledWith(locked());
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');

      mockHoldsTab.mockReturnValue(true);
      mockLogin.mockResolvedValue(session());
      await click('Use here');
      expect(mockTakeOver).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    // After a registration the account exists: Use here signs in to it and never registers a second passkey.
    async function registerAccount(opened: OpenPasskey): Promise<void> {
      mockLogin.mockRejectedValueOnce({ code: 'PasskeyCredentialNotFound' });
      mockRegister.mockResolvedValueOnce(opened);
      await renderReady();
      await click('Log in');
      await createWallet();
    }

    async function useHereSignsIn(): Promise<void> {
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
      mockHoldsTab.mockReturnValue(true);
      const signedIn = unlocked();
      mockLogin.mockResolvedValueOnce(signedIn);
      await click('Use here');
      expect(mockRegister).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(2);
      expect(getOpenPasskey()).toBe(signedIn);
    }

    it('signs in on Use here when another tab took the wallet over during a registration with keys', async () => {
      const opened = unlocked();
      mockRegister.mockImplementationOnce(async () => {
        mockHoldsTab.mockReturnValue(false);
        return opened;
      });
      mockLogin.mockRejectedValueOnce({ code: 'PasskeyCredentialNotFound' });
      await renderReady();
      await click('Log in');
      await createWallet();
      expect(opened.keys?.wipe).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(opened);
      await useHereSignsIn();
    });

    it('signs in on Use here when another tab took the wallet over before the password of a new account', async () => {
      await registerAccount(locked());
      expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
      mockHoldsTab.mockReturnValue(false);
      type('Password', GOOD);
      type('Confirm password', GOOD);
      await click('Set password');
      expect(mockCreatePasswordWallet).not.toHaveBeenCalled();
      await useHereSignsIn();
    });

    it('signs in on Use here when another tab took the wallet over while the new password was out', async () => {
      await registerAccount(locked());
      const answer = held<OpenPasskey>();
      mockCreatePasswordWallet.mockReturnValueOnce(answer.promise);
      type('Password', GOOD);
      type('Confirm password', GOOD);
      await click('Set password');
      mockHoldsTab.mockReturnValue(false);
      const late = unlocked();
      await act(async () => answer.resolve(late));
      expect(mockEndSession).toHaveBeenCalledWith(late);
      await useHereSignsIn();
    });

    it('does not open a password wallet when another tab took it over while the answer was out', async () => {
      await loginLocked({ id: 'seed' });
      const answer = held<OpenPasskey>();
      mockUnlockWithPassword.mockReturnValueOnce(answer.promise);
      type('Password', GOOD);
      await click('Unlock');
      mockHoldsTab.mockReturnValue(false);
      const late = unlocked();
      await act(async () => answer.resolve(late));
      expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
      expect(late.password?.lock).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(late);
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(getOpenPasskey()).toBeUndefined();
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
    });

    it('ends the session of a password whose addresses belong to another seed', async () => {
      await loginLocked({ id: 'seed' });
      mockUnlockWithPassword.mockRejectedValueOnce(new Error(SEED_MISMATCH));
      type('Password', GOOD);
      await click('Unlock');
      expect(screen.getByText(SEED_MISMATCH)).toBeInTheDocument();
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
      expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    it('keeps the session on the step after a wrong password', async () => {
      await loginLocked({ id: 'seed' });
      mockUnlockWithPassword.mockRejectedValueOnce({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' });
      type('Password', 'wrong password');
      await click('Unlock');
      expect(mockEndSession).not.toHaveBeenCalled();
      expect(mockRelease).not.toHaveBeenCalled();
    });

    it.each([
      ['a seed mismatch of the device key', () => mockUnlockFromDevice.mockRejectedValueOnce(new Error(SEED_MISMATCH))],
      ['a failed seed read', () => mockSeedState.mockRejectedValueOnce(new Error('offline'))],
    ])('ends the session of a login that stops at %s', async (_case, arrange) => {
      mockLogin.mockResolvedValue(locked());
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      arrange();
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(locked());
      expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    it('ends the session of an account that does not keep its seed under a password', async () => {
      mockLogin.mockResolvedValue(locked());
      mockSeedState.mockResolvedValue({ seedProtection: 'prf', walletSeed: null });
      await renderReady();
      await click('Log in');
      expect(screen.getByText(DID_NOT_UNLOCK)).toBeInTheDocument();
      expect(mockEndSession).toHaveBeenCalledWith(locked());
    });

    it.each(['seed state', 'device'])(
      'ends the session when the screen was closed while the %s answer was out',
      async (step) => {
        const answer = held<unknown>();
        mockLogin.mockResolvedValue(locked());
        if (step === 'seed state') {
          mockSeedState.mockReturnValueOnce(answer.promise);
        } else {
          mockSeedState.mockResolvedValueOnce({ seedProtection: 'password', walletSeed: { id: 'seed' } });
          mockUnlockFromDevice.mockReturnValueOnce(answer.promise);
        }
        await renderReady();
        await click('Log in');
        await click('Cancel');
        await act(async () =>
          answer.resolve(step === 'seed state' ? { seedProtection: 'password', walletSeed: null } : undefined),
        );
        expect(mockEndSession).toHaveBeenCalledTimes(1);
        expect(mockEndSession).toHaveBeenCalledWith(locked());
        expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      },
    );

    it('ends the session of a device unlock that comes after the screen was closed', async () => {
      const answer = held<OpenPasskey | undefined>();
      mockUnlockFromDevice.mockReturnValueOnce(answer.promise);
      await loginLocked({ id: 'seed' });
      await click('Cancel');
      const late = unlocked();
      await act(async () => answer.resolve(late));
      expect(mockEndSession).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(late);
    });

    it.each(['seed state', 'device'])(
      'shows no password step when another tab took the wallet over while the %s answer was out',
      async (step) => {
        const answer = held<unknown>();
        mockLogin.mockResolvedValue(locked());
        if (step === 'seed state') {
          mockSeedState.mockReturnValueOnce(answer.promise);
        } else {
          mockSeedState.mockResolvedValueOnce({ seedProtection: 'password', walletSeed: { id: 'seed' } });
          mockUnlockFromDevice.mockReturnValueOnce(answer.promise);
        }
        await renderReady();
        await click('Log in');
        mockHoldsTab.mockReturnValue(false);
        await act(async () =>
          answer.resolve(step === 'seed state' ? { seedProtection: 'password', walletSeed: null } : undefined),
        );
        expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
        expect(mockEndSession).toHaveBeenCalledWith(locked());
        expect(mockRelease).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
      },
    );

    it('does not open a wallet from the device when another tab took it over meanwhile', async () => {
      const answer = held<OpenPasskey | undefined>();
      mockUnlockFromDevice.mockReturnValueOnce(answer.promise);
      await loginLocked({ id: 'seed' });
      mockHoldsTab.mockReturnValue(false);
      const late = unlocked();
      await act(async () => answer.resolve(late));
      expect(late.keys?.wipe).toHaveBeenCalledTimes(1);
      expect(late.password?.lock).toHaveBeenCalledTimes(1);
      expect(mockEndSession).toHaveBeenCalledWith(late);
      expect(getOpenPasskey()).toBeUndefined();
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
    });

    it('opens a wallet from the device and clears the lock sentence', async () => {
      setWalletLockReason('signed-out');
      const opened = unlocked();
      mockUnlockFromDevice.mockResolvedValueOnce(opened);
      await loginLocked({ id: 'seed' });
      expect(getOpenPasskey()).toBe(opened);
      expect(getWalletLockReason()).toBeUndefined();
      expect(mockEndSession).not.toHaveBeenCalled();
    });
  });
});

describe('passkey platform helpers', () => {
  it('maps the page host onto the wallet environment', () => {
    expect(walletEnvForHost('localhost', 'http://localhost:3000')).toBe('loc');
    expect(walletEnvForHost('localhost', undefined)).toBe('loc');
    expect(walletEnvForHost('127.0.0.1', 'https://stg.api.dfx.swiss')).toBe('loc');
    expect(walletEnvForHost('dev-app.dfx.swiss')).toBe('dev');
    expect(String(walletEnvForHost('stg-app.dfx.swiss'))).toBe('stg');
    expect(walletEnvForHost('app.dfx.swiss')).toBe('prd');
    expect(walletEnvForHost('example.test')).toBe('prd');
  });

  it('names a hosted environment only on its own host, without a fallback', () => {
    expect(hostedWalletEnv('dev-app.dfx.swiss')).toBe('dev');
    expect(String(hostedWalletEnv('stg-app.dfx.swiss'))).toBe('stg');
    expect(hostedWalletEnv('app.dfx.swiss')).toBe('prd');
    for (const host of ['localhost', '127.0.0.1', 'example.test', 'dev.app.dfx.swiss', 'app.dfx.swiss.example', '']) {
      expect(hostedWalletEnv(host)).toBeUndefined();
    }
    const previous = process.env.REACT_APP_API_URL;
    process.env.REACT_APP_API_URL = 'https://api.dfx.swiss';
    try {
      expect(hostedWalletEnv('localhost')).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.REACT_APP_API_URL;
      else process.env.REACT_APP_API_URL = previous;
    }
  });

  it('takes the environment of the hosted API on localhost', () => {
    expect(String(walletEnvForHost('localhost', 'https://stg.api.dfx.swiss'))).toBe('stg');
    expect(walletEnvForHost('localhost', 'https://dev.api.dfx.swiss')).toBe('dev');
    expect(walletEnvForHost('localhost', 'https://api.dfx.swiss')).toBe('prd');
    expect(walletEnvForHost('localhost', 'http://stg.api.dfx.swiss')).toBe('loc');
    expect(walletEnvForHost('localhost', 'https://stg.api.dfx.swiss.evil.example')).toBe('loc');
    expect(walletEnvForHost('localhost', 'not a url')).toBe('loc');
    expect(walletEnvForHost('localhost', '')).toBe('loc');
  });

  it('reads REACT_APP_API_URL by default', () => {
    const previous = process.env.REACT_APP_API_URL;
    process.env.REACT_APP_API_URL = 'https://stg.api.dfx.swiss';
    try {
      expect(String(walletEnvForHost('localhost'))).toBe('stg');
    } finally {
      if (previous === undefined) delete process.env.REACT_APP_API_URL;
      else process.env.REACT_APP_API_URL = previous;
    }
  });

  it('does not treat the retired test hosts as a test environment', () => {
    expect(walletEnvForHost('dev.app.dfx.swiss')).toBe('prd');
    expect(walletEnvForHost('stg.app.dfx.swiss')).toBe('prd');
  });

  it('keeps an older wallet package on the production check for the staging host', () => {
    const ids = RP_IDS as { stg?: string };
    const previous = ids.stg;
    delete ids.stg;
    try {
      expect(walletEnvForHost('stg-app.dfx.swiss')).toBe('prd');
    } finally {
      ids.stg = previous;
    }
  });

  it('keeps a wallet package that still lists the retired hosts on the production check', () => {
    const ids = RP_IDS as { dev: string; stg?: string };
    const previous = { dev: ids.dev, stg: ids.stg };
    ids.dev = 'dev.app.dfx.swiss';
    ids.stg = 'stg.app.dfx.swiss';
    try {
      expect(walletEnvForHost('dev-app.dfx.swiss')).toBe('prd');
      expect(walletEnvForHost('stg-app.dfx.swiss')).toBe('prd');
      expect(walletEnvForHost('dev.app.dfx.swiss')).toBe('prd');
      expect(walletEnvForHost('stg.app.dfx.swiss')).toBe('prd');
    } finally {
      ids.dev = previous.dev;
      ids.stg = previous.stg;
    }
  });
});

describe('passkey ceremony helpers', () => {
  it('classifies dismissed, unknown, prf and platform reports', () => {
    expect(passkeyDismissed(null)).toBe(false);
    expect(passkeyDismissed('nope')).toBe(false);
    expect(passkeyDismissed(new Error('boom'))).toBe(false);
    expect(passkeyDismissed(namedError('NotAllowedError'))).toBe(true);
    expect(passkeyDismissed(namedError('AbortError'))).toBe(true);
    expect(passkeyDismissed({ code: 'ceremony-cancelled' })).toBe(true);

    expect(passkeyUnknownCredential(null)).toBe(false);
    expect(passkeyUnknownCredential({ code: 'PasskeyCredentialNotFound', message: 'nope' })).toBe(true);
    // Decided by the code only, never by the message (CONTRIBUTING: handle each error by its code).
    expect(passkeyUnknownCredential({ message: 'Unknown credential' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 'PasskeyCredentialNotFound' })).toBe(false);
    expect(passkeyUnknownCredential({ code: 'passkeycredentialnotfound' })).toBe(false);
    expect(passkeyUnknownCredential({ code: 'unknown' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 1 })).toBe(false);

    expect(passkeyPrfUnsupported(null)).toBe(false);
    expect(passkeyPrfUnsupported({ code: 'prf-unavailable' })).toBe(true);
    expect(
      passkeyPrfUnsupported({
        code: 'prf-unavailable',
        message: 'This passkey cannot derive a wallet seed (no PRF extension)',
      }),
    ).toBe(true);
    expect(passkeyPrfUnsupported(Object.assign(new Error('boom'), { cause: { code: 'prf-unavailable' } }))).toBe(true);
    expect(passkeyPrfUnsupported({ message: 'no PRF' })).toBe(false);
    expect(passkeyPrfUnsupported({ message: 1 })).toBe(false);

    expect(passkeyOsTooOld(undefined)).toEqual({ key: 'This operating system cannot sign in with a passkey.' });
    expect(passkeyOsTooOld(' 17.0 ')).toEqual({
      key: 'This operating system ({{version}}) cannot sign in with a passkey.',
      version: '17.0',
    });

    expect(passkeyShowIosHint('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe(true);
    expect(passkeyShowIosHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(false);

    expect(passkeyPlatformView(undefined)).toBe('pending');
    expect(passkeyPlatformView({ available: true, reason: 'in-app-browser', prf: 'yes' })).toBe('in-app');
    expect(passkeyPlatformView({ available: false, reason: 'os-too-old', prf: 'unknown', os: '16.0' })).toBe('os-old');
    expect(passkeyPlatformView({ available: false, prf: 'unknown' })).toBe('blocked');
    expect(passkeyPlatformView({ available: false, reason: 'wrong-origin', prf: 'unknown' })).toBe('wrong-host');
    expect(passkeyPlatformView({ available: true, prf: 'yes' })).toBe('ready');

    expect(passkeySeedMismatch(new Error(SEED_MISMATCH))).toBe(true);
    expect(passkeySeedMismatch(new Error('other'))).toBe(false);
    expect(passkeySeedMismatch({ message: SEED_MISMATCH })).toBe(false);
  });

  it('names a host that is not its relying party instead of claiming no passkey support', async () => {
    await renderReady({ available: false, reason: 'wrong-origin', prf: 'unknown' });
    expect(screen.getByText('The wallet is not available on this host.')).toBeInTheDocument();
    expect(screen.queryByText('This browser has no passkey support')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    // nothing to give up here: the way back of the header leaves the screen
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('does not open the wallet on a seed mismatch and offers another try', async () => {
    mockLogin.mockReset();
    mockLogin.mockRejectedValueOnce(new Error(SEED_MISMATCH));
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(SEED_MISMATCH);
    expect(getOpenPasskey()).toBeUndefined();
    const opened = session();
    mockLogin.mockResolvedValueOnce(opened);
    await click('Try again');
    expect(getOpenPasskey()).toBe(opened);
  });

  it.each([['invalid-network'], ['network-not-allowed']])(
    'shows a sign-in the package failed closed with %s as a state of its own and opens nothing',
    async (code) => {
      setOpenPasskey(undefined);
      mockLogin.mockReset();
      mockLogin.mockRejectedValueOnce(Object.assign(new Error(`The Spark network is refused: ${code}`), { code }));
      await renderReady();
      await click('Log in');
      expect(screen.getByRole('alert')).toHaveTextContent(NETWORK_REFUSED);
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
      expect(getOpenPasskey()).toBeUndefined();
      // Try again asks wallet-api again; a config that names an accepted network then opens the wallet.
      const opened = session();
      mockLogin.mockResolvedValueOnce(opened);
      await click('Try again');
      expect(getOpenPasskey()).toBe(opened);
    },
  );

  it('reads a refused network only from the code of the package', () => {
    expect(passkeyNetworkRefused({ code: 'invalid-network' })).toBe(true);
    expect(passkeyNetworkRefused(Object.assign(new Error('x'), { code: 'network-not-allowed' }))).toBe(true);
    expect(passkeyNetworkRefused(new Error('invalid-network'))).toBe(false);
    expect(passkeyNetworkRefused({ code: 'seed-mismatch' })).toBe(false);
    expect(passkeyNetworkRefused({ code: 7 })).toBe(false);
    expect(passkeyNetworkRefused(undefined)).toBe(false);
    expect(passkeyNetworkRefused('network-not-allowed')).toBe(false);
  });

  it("treats wallet-api's PasskeyCredentialNotFound as an unknown credential", () => {
    const body = { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' };
    expect(passkeyUnknownCredential(body)).toBe(true);
    expect(passkeyUnknownCredential({ code: 404, message: 'PASSKEYCREDENTIALNOTFOUND' })).toBe(false);
    expect(passkeyUnknownCredential(new Error('HTTP 404: {"code":"PasskeyCredentialNotFound"}'))).toBe(false);
    expect(passkeyUnknownCredential({ statusCode: 404, code: 'NotFound', message: 'Not found' })).toBe(false);
  });

  it("finds PasskeyCredentialNotFound in the wallet package's passkey-refused error", () => {
    // @dfx.swiss/wallet: PasskeyRefusedError has the code passkey-refused, the answer's code as its message and the
    // answer under `refusal`.
    const refused = Object.assign(new Error('PasskeyCredentialNotFound'), {
      code: 'passkey-refused',
      refusal: { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' },
    });
    expect(passkeyUnknownCredential(refused)).toBe(true);
    const revoked = Object.assign(new Error('PasskeyCredentialRevoked'), {
      code: 'passkey-refused',
      refusal: { statusCode: 401, code: 'PasskeyCredentialRevoked', message: 'PasskeyCredentialRevoked' },
    });
    expect(passkeyUnknownCredential(revoked)).toBe(false);
  });

  it('finds PasskeyCredentialNotFound in an error the SDK wraps', () => {
    const body = { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' };
    const wrapped = Object.assign(new Error('Request failed'), { cause: body });
    expect(passkeyUnknownCredential(wrapped)).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', data: body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', error: body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', response: { status: 404, data: body } })).toBe(true);
    expect(passkeyUnknownCredential({ cause: { cause: { cause: { code: 'PasskeyCredentialNotFound' } } } })).toBe(true);

    expect(passkeyUnknownCredential({ message: 'Request failed', cause: 'PasskeyCredentialNotFound' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 'Request failed', cause: { code: 'NotFound' } })).toBe(false);
    expect(passkeyUnknownCredential({ cause: { cause: { cause: { cause: body } } } })).toBe(false);

    const cyclic: Record<string, unknown> = { message: 'Request failed' };
    cyclic.cause = cyclic;
    expect(passkeyUnknownCredential(cyclic)).toBe(false);
  });

  it('returns the text for a code, an own wallet text, and never the raw message', () => {
    expect(passkeyMessage({ statusCode: 422, code: 'InsufficientFunds', message: 'InsufficientFunds' })).toBe(
      'Your balance is not enough for this (including the network fee).',
    );
    expect(passkeyMessage(new Error(SEED_MISMATCH))).toBe(SEED_MISMATCH);
    expect(passkeyMessage(new Error('Insufficient funds'))).toBe(FALLBACK);
    expect(passkeyMessage('nope')).toBe(FALLBACK);
    expect(passkeyMessage(new Error('  '))).toBe(FALLBACK);
    expect(FALLBACK).toBe(GENERIC);
  });
});

// A reload (or a new tab) opens the session the last load kept, without a passkey prompt (passkey-reload.ts).
describe('ConnectPasskey after a reload', () => {
  const original = FeatureFlags.passwordWallet;
  const locked = (): OpenPasskey => ({ token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' });

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    setOpenPasskey(undefined);
    FeatureFlags.passwordWallet = original;
  });

  afterAll(() => {
    FeatureFlags.passwordWallet = original;
    FeatureFlags.walletReload = true;
  });

  // Switch walletReload off: the screen starts no restore and shows Log in at once, as before the feature.
  it('starts no restore and shows Log in at once while the switch walletReload is off', async () => {
    FeatureFlags.walletReload = false;
    try {
      mockRestore.mockResolvedValue(session());
      await renderReady();
      expect(mockRestore).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(getOpenPasskey()).toBeUndefined();
    } finally {
      FeatureFlags.walletReload = true;
    }
  });

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((next) => (resolve = next));
    return { promise, resolve };
  }

  it('opens the kept wallet without the passkey, showing the preparing view meanwhile', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();

    const opened = session();
    await act(async () => kept.resolve(opened));

    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // One open wallet per browser (M-07): a new tab of a browser whose wallet is open in another tab reopens nothing of
  // the kept session, it shows the other-tab view; Use here then signs in with the passkey.
  // The waits between the claims of a restore, shortened: the claims and their order are what the cases check.
  function shortClaimWaits(): jest.SpyInstance {
    const realSetTimeout = global.setTimeout;
    return jest
      .spyOn(global, 'setTimeout')
      .mockImplementation(((handler: () => void, ms?: number) =>
        realSetTimeout(handler, ms === RESTORE_CLAIM_WAIT_MS ? 1 : ms)) as typeof setTimeout);
  }

  // Review 2 of #2080: with the reload restore on and the other tab still holding the wallet, Back on a wallet page must
  // reach the login card and not run the restore again (which would land on the same card).
  it('returns from the other-tab card of a restore to the login card on a wallet page, without a new restore', async () => {
    mockPathname = '/wallet';
    mockClaim.mockResolvedValue('busy');
    mockRestore.mockResolvedValue(session());
    const spy = shortClaimWaits();
    try {
      await renderReady();
      await waitFor(() =>
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.'),
      );
      const claims = mockClaim.mock.calls.length;
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' }));
      await act(async () => undefined);
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(screen.queryByText('Your wallet is open in another tab.')).not.toBeInTheDocument();
      expect(mockClaim).toHaveBeenCalledTimes(claims);
      expect(mockRestore).not.toHaveBeenCalled();
      expect(mockOnCancel).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      mockPathname = '/login';
    }
  });

  it('restores nothing while another tab holds the wallet, and Use here signs in with the passkey', async () => {
    mockClaim.mockResolvedValue('busy');
    mockRestore.mockResolvedValue(session());
    const spy = shortClaimWaits();
    try {
      await renderReady();
      await waitFor(() =>
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.'),
      );
    } finally {
      spy.mockRestore();
    }
    // The restore asked again before it gave up: the page before a reload may still hold the claim for a moment.
    expect(mockClaim).toHaveBeenCalledTimes(RESTORE_CLAIM_TRIES);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBeUndefined();

    mockClaim.mockResolvedValue('acquired');
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await click('Use here');
    expect(mockTakeOver).toHaveBeenCalledTimes(1);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBe(opened);
  });

  // A reload: the page before it gives its Web Lock back a moment after this page started.
  it('reopens the kept wallet when the claim of the page before the reload is given back a moment later', async () => {
    mockClaim.mockResolvedValueOnce('busy').mockResolvedValueOnce('busy').mockResolvedValue('acquired');
    const opened = session();
    mockRestore.mockResolvedValue(opened);
    const spy = shortClaimWaits();
    try {
      await renderReady();
      await waitFor(() => expect(getOpenPasskey()).toBe(opened));
    } finally {
      spy.mockRestore();
    }
    expect(mockClaim).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('stops asking for the claim when the screen is closed while a restore waits for it', async () => {
    mockClaim.mockResolvedValue('busy');
    let release: () => void = () => undefined;
    const realSetTimeout = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      if (ms !== RESTORE_CLAIM_WAIT_MS) return realSetTimeout(handler, ms);
      release = handler;
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    try {
      const view = await renderReady();
      expect(mockClaim).toHaveBeenCalledTimes(1);
      // the screen leaves with the way back of the header (no Cancel: no ceremony runs while the session is restored)
      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
      view.unmount();
      await act(async () => release());
    } finally {
      spy.mockRestore();
    }
    // No claim after the wait: the screen is gone, and no restore runs.
    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
  });

  it('opens the transaction of the reloaded URL with the kept wallet', async () => {
    mockParams = { txid: 'abc' };
    mockRestore.mockResolvedValue(session());
    await renderReady();
    expect(await screen.findByTestId('tx-detail')).toHaveTextContent('abc');
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('shows Log in when nothing usable was kept, and the passkey opens the wallet then', async () => {
    mockRestore.mockResolvedValue(undefined);
    await renderReady();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(getOpenPasskey()).toBeUndefined();

    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await click('Log in');
    expect(getOpenPasskey()).toBe(opened);
  });

  it('does not look for a kept session while a wallet is open', async () => {
    const opened = session();
    setOpenPasskey(opened);
    await renderReady();
    expect(mockRestore).not.toHaveBeenCalled();
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('looks once also in StrictMode', async () => {
    mockRestore.mockResolvedValue(session());
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    render(
      <StrictMode>
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          scrollRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />
      </StrictMode>,
    );
    await act(async () => undefined);
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  // No ceremony runs while a kept session is restored: the screen offers no Cancel, also outside the wallet, and the
  // way back of the header leaves it (the test below: a kept wallet that arrives after it left is wiped).
  it('offers no Cancel while a kept session is restored outside the wallet', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  // On a wallet page Close starts the wallet over, which would only run the same check again: none while it runs.
  it('offers no Close on a wallet page while the kept session is checked, and the login after it', async () => {
    mockPathname = '/wallet/receive';
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

    await act(async () => kept.resolve(undefined));
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();

    // A login the visitor starts afterwards is a ceremony again and can be given up.
    mockLogin.mockReturnValue(new Promise(() => undefined));
    await click('Log in');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    mockPathname = '/login';
  });

  it('wipes a kept wallet that arrives after the screen left the page', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    const view = await renderReady();
    view.unmount();
    const ring = keys();
    await act(async () => kept.resolve(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockEndSession).not.toHaveBeenCalled();
  });

  it('opens a kept password wallet with the data key of this device, without passkey or password', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const opened = { ...locked(), keys: keys() };
    mockUnlockFromDevice.mockResolvedValue(opened);
    await renderReady();
    expect(mockSeedState).toHaveBeenCalledWith(locked());
    expect(mockUnlockFromDevice).toHaveBeenCalledWith(locked());
    expect(getOpenPasskey()).toBe(opened);
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('asks a kept password wallet for its password when this device kept no data key, not for the passkey', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    onWalletPage();
    await renderReady();
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();

    // Cancel leaves the password step; the entry stays for the next load, so the kept session is not ended.
    await click('Back');
    expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
    expect(mockEndSession).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalled();
  });

  // Review 2 of #2454, with the switches of staging and production (walletReload and passwordWallet on,
  // walletPasskeyOnOpen off): on /login/passkey the arrow of the app header removes the screen but keeps the session a reload
  // reopened, so choosing Passkey again shows the same password step. The step itself offers the other passkey, as an
  // action below its form and no second way back, and its click then opens the passkey prompt.
  it('offers "Use another passkey" on the password step of a kept wallet on /login/passkey', async () => {
    mockPathname = '/login/passkey';
    const onOpen = FeatureFlags.walletPasskeyOnOpen;
    FeatureFlags.walletReload = true;
    FeatureFlags.passwordWallet = true;
    FeatureFlags.walletPasskeyOnOpen = false;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    const renderLogin = async () => {
      const view = render(
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          scrollRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          loginReturn={() => '/partner/onboarding-fee'}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />,
      );
      await act(async () => undefined);
      return view;
    };
    try {
      const first = await renderLogin();
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(buttonNames()).toEqual(['Unlock', 'Use another passkey']);
      expect(mockLogin).not.toHaveBeenCalled();

      // the header's arrow and Passkey again: the kept entry stays, so the same step shows again
      first.unmount();
      expect(mockEndSession).not.toHaveBeenCalled();
      await renderLogin();
      expect(mockRestore).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();

      // the step's own action leaves it in place, and this click opens the passkey prompt for another passkey
      mockLogin.mockResolvedValue(session());
      await click('Use another passkey');
      await act(async () => undefined);
      expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockRestore).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('login-account')).toHaveTextContent('/partner/onboarding-fee');
    } finally {
      FeatureFlags.walletPasskeyOnOpen = onOpen;
    }
  });

  // The prompt of this opening was dismissed already: the step is left for the choice, and no second prompt opens.
  it('opens no second prompt from the password step where the prompt of this opening was dismissed', async () => {
    const onOpen = FeatureFlags.walletPasskeyOnOpen;
    mockPathname = '/login/passkey';
    mockKey = 'prompted-before-the-password-step';
    FeatureFlags.walletReload = true;
    FeatureFlags.passwordWallet = true;
    FeatureFlags.walletPasskeyOnOpen = false;
    mockRestore.mockResolvedValue(undefined);
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    mockLogin.mockRejectedValue(Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' }));
    const renderLogin = async () => {
      const view = render(
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          scrollRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          loginReturn={() => '/partner/onboarding-fee'}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />,
      );
      await act(async () => undefined);
      return view;
    };
    try {
      const first = await renderLogin();
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      first.unmount();

      mockRestore.mockResolvedValue(locked());
      await renderLogin();
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      await click('Use another passkey');
      await act(async () => undefined);
      expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    } finally {
      FeatureFlags.walletPasskeyOnOpen = onOpen;
      mockKey = undefined;
      mockLogin.mockReset();
    }
  });

  // Review 1 of #2454 at 4a20f1b: only the unlock step of a session a reload reopened comes back after the header's
  // arrow. The unlock step of a fresh sign-in and the set step after a registration end their session when the arrow
  // removes them, so they offer no other login (a token of their own: the kept sessions of this module stay).
  it('offers no other passkey on /login on the unlock step of a fresh sign-in or the set step after a registration', async () => {
    const fresh = (): OpenPasskey => ({
      token: 'fresh-login-token',
      accountId: 'account-2',
      bitcoinNetwork: 'regtest',
    });
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(undefined);
    mockUnlockFromDevice.mockResolvedValue(undefined);

    mockLogin.mockResolvedValue(fresh());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const signIn = await renderReady();
    await click('Log in');
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(buttonNames()).toEqual(['Unlock']);
    signIn.unmount();

    mockLogin.mockRejectedValue({ code: 'PasskeyCredentialNotFound' });
    mockRegister.mockResolvedValue(fresh());
    await renderReady();
    await click('Log in');
    await createWallet();
    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
    mockLogin.mockReset();
    mockRegister.mockReset();
  });

  // On a wallet page the way back at the top left leaves the step, so the step offers no other login of its own.
  it('offers no other passkey on the password step of a kept wallet on a wallet page', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    onWalletPage();
    await renderReady();
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-flow-back')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
  });

  // A DFX logout (lockOpenPasskey removes the kept entry) while the password part of a restore waits wins: nothing
  // opens and neither the password step nor an error shows.
  it('opens nothing and shows no password step when a lock comes while the seed state of a kept wallet is read', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    const state = deferred<unknown>();
    mockSeedState.mockReturnValue(state.promise);
    await renderReady();
    mockRemovals += 1;
    await act(async () => state.resolve({ seedProtection: 'password', walletSeed: { id: 'seed' } }));
    expect(mockUnlockFromDevice).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBeUndefined();
    expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    // The lock removed the entry and ended the session itself (lockOpenPasskey); the screen ends nothing.
    expect(mockEndSession).not.toHaveBeenCalled();
  });

  it('wipes and locks a kept password wallet the device opened after a lock came meanwhile', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const unlocked = deferred<OpenPasskey | undefined>();
    mockUnlockFromDevice.mockReturnValue(unlocked.promise);
    await renderReady();
    mockRemovals += 1;
    const ring = keys();
    const lock = jest.fn();
    await act(async () =>
      unlocked.resolve({ ...locked(), keys: ring, password: { lock } as unknown as OpenPasskey['password'] }),
    );
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
  });

  // A wallet-api that answers the token check and then hangs: the password part gives up after RESTORE_CHECK_MS like
  // the check itself, Log in shows without an error, and a late answer opens nothing.
  it('gives up on a kept password wallet whose seed state does not come, shows Log in, and ignores the late answer', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    const state = deferred<unknown>();
    mockSeedState.mockReturnValue(state.promise);
    const realSetTimeout = global.setTimeout;
    const waits: number[] = [];
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      return realSetTimeout(handler, ms === 8000 ? 10 : ms);
    }) as typeof setTimeout);
    try {
      await renderReady();
      expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(waits).toContain(8000);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await act(async () => state.resolve({ seedProtection: 'password', walletSeed: { id: 'seed' } }));
      expect(mockUnlockFromDevice).not.toHaveBeenCalled();
      expect(getOpenPasskey()).toBeUndefined();
      expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
      // wallet-api did not answer in time: the entry stays for the next load, its session is not ended.
      expect(mockEndSession).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('ends the wait of the password part once a kept password wallet opened', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const opened = { ...locked(), keys: keys() };
    mockUnlockFromDevice.mockResolvedValue(opened);
    const realSetTimeout = global.setTimeout;
    const checks: unknown[] = [];
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      const timer = realSetTimeout(handler, ms);
      if (ms === 8000) checks.push(timer);
      return timer;
    }) as typeof setTimeout);
    const clear = jest.spyOn(global, 'clearTimeout');
    try {
      await renderReady();
      expect(getOpenPasskey()).toBe(opened);
      expect(checks).toHaveLength(1);
      expect(clear).toHaveBeenCalledWith(checks[0]);
    } finally {
      spy.mockRestore();
      clear.mockRestore();
    }
  });

  it('shows no error when the read of a kept password wallet fails after a lock came meanwhile', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    const state = deferred<unknown>();
    mockSeedState.mockReturnValue(state.promise.then(() => Promise.reject(new Error('network'))));
    await renderReady();
    mockRemovals += 1;
    await act(async () => state.resolve(undefined));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows Log in for a kept session without keys while the password wallet is switched off', async () => {
    FeatureFlags.passwordWallet = false;
    mockRestore.mockResolvedValue(locked());
    await renderReady();
    expect(mockSeedState).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the error with Try again when the kept password wallet cannot be read; Try again signs in', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockRejectedValue(new Error('network'));
    await renderReady();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(mockEndSession).not.toHaveBeenCalled();
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await click('Try again');
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
  });

  // SEC-260: after its idle limit wallet-api no longer hands the session the password seed (401 SessionInvalid), so a
  // password wallet kept with "Keep the wallet unlocked" does not open over a reload; the entry goes with its session.
  it.each([
    ['401 SessionInvalid', { statusCode: 401, code: 'SessionInvalid', message: 'SessionInvalid' }],
    ['400', { statusCode: 400, message: 'Bad request' }],
  ])(
    'removes the kept password wallet when wallet-api refuses its seed (%s), and shows Log in',
    async (_n, refusal) => {
      FeatureFlags.passwordWallet = true;
      const kept = locked();
      mockRestore.mockResolvedValue(kept);
      mockSeedState.mockRejectedValue(refusal);
      await renderReady();
      expect(mockForget).toHaveBeenCalledWith(kept.token);
      expect(mockUnlockFromDevice).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(getOpenPasskey()).toBeUndefined();
    },
  );
});

// Switch walletPasskeyOnOpen: a restore that still waits for wallet-api when the page goes into the back/forward cache
// is given up, whatever step it is in. Its tab claim goes back at once, and after Back from the cache neither the wallet
// nor the offline view nor the password step shows, also when the restore's answers arrive only then (passkey-reload.ts
// counts a removal at that pagehide; this screen gives the restore up in addition, so the cases keep the counter).
describe('ConnectPasskey: back/forward cache during a restore with walletPasskeyOnOpen', () => {
  const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };
  const configured = {
    onOpen: FeatureFlags.walletPasskeyOnOpen,
    offlineView: FeatureFlags.walletOfflineView,
    password: FeatureFlags.passwordWallet,
  };
  const locked = (): OpenPasskey => ({ token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' });
  const hide = (persisted: boolean) =>
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
    });

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((next) => (resolve = next));
    return { promise, resolve };
  }

  function nothingOpened(): void {
    expect(getOpenPasskey()).toBeUndefined();
    expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    // below /wallet, so a restore that opens nothing leaves the login card and no prompt opens by itself
    mockPathname = '/wallet/receive';
    mockRemovals = 0;
    mockUnreachable = false;
    setOpenPasskey(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
    FeatureFlags.walletReload = true;
    FeatureFlags.walletOfflineView = true;
    FeatureFlags.passwordWallet = true;
    FeatureFlags.walletPasskeyOnOpen = true;
  });

  afterEach(() => {
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();
    setOpenPasskey(undefined);
    mockUnreachable = false;
    mockPathname = '/login';
    FeatureFlags.walletPasskeyOnOpen = configured.onOpen;
    FeatureFlags.walletOfflineView = configured.offlineView;
    FeatureFlags.passwordWallet = configured.password;
  });

  it('a PRF wallet: the claim goes back at the pagehide, and a late restore opens nothing', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    expect(mockRelease).not.toHaveBeenCalled();
    hide(false);
    expect(mockRelease).not.toHaveBeenCalled();
    hide(true);
    expect(mockRelease).toHaveBeenCalledTimes(1);

    const ring = keys();
    await act(async () => kept.resolve(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    nothingOpened();
    // The claim went back once, at the pagehide.
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('wallet-api unreachable: no offline view after the return', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    hide(true);
    mockUnreachable = true;
    await act(async () => kept.resolve(undefined));
    nothingOpened();
  });

  it.each(['seed state', 'device unlock'])(
    'a password wallet: a pagehide during its %s opens neither the wallet nor the password step',
    async (step) => {
      mockRestore.mockResolvedValue(locked());
      const answer = deferred<unknown>();
      const opened = { ...locked(), keys: keys() };
      if (step === 'seed state') {
        mockSeedState.mockReturnValue(answer.promise);
        mockUnlockFromDevice.mockResolvedValue(opened);
      } else {
        mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockReturnValue(answer.promise);
      }
      await renderReady();
      hide(true);
      expect(mockRelease).toHaveBeenCalledTimes(1);
      await act(async () =>
        answer.resolve(step === 'seed state' ? { seedProtection: 'password', walletSeed: { id: 'seed' } } : opened),
      );
      expect(opened.keys?.wipe).toHaveBeenCalledTimes(step === 'seed state' ? 0 : 1);
      nothingOpened();
      expect(mockRelease).toHaveBeenCalledTimes(1);
    },
  );

  it('a password wallet whose device unlock cannot reach wallet-api shows no offline view after the return', async () => {
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    const answer = deferred<unknown>();
    mockUnlockFromDevice.mockReturnValue(answer.promise.then(() => Promise.reject(new TypeError('Failed to fetch'))));
    await renderReady();
    hide(true);
    await act(async () => answer.resolve(undefined));
    nothingOpened();
  });

  it('a restore that still waits for its claim gives no claim back and starts nothing after the return', async () => {
    mockClaim.mockResolvedValue('busy');
    let release: () => void = () => undefined;
    const realSetTimeout = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      if (ms !== RESTORE_CLAIM_WAIT_MS) return realSetTimeout(handler, ms);
      release = handler;
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    try {
      await renderReady();
      hide(true);
      expect(mockRelease).not.toHaveBeenCalled();
      await act(async () => release());
    } finally {
      spy.mockRestore();
    }
    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
  });

  it('a finished restore keeps no claim of its own, so the pagehide gives none back', async () => {
    mockRestore.mockResolvedValue(undefined);
    await renderReady();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    hide(true);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('while the switch is off, the restore goes on and opens the wallet', async () => {
    FeatureFlags.walletPasskeyOnOpen = false;
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    await renderReady();
    hide(true);
    expect(mockRelease).not.toHaveBeenCalled();
    const opened = session();
    await act(async () => kept.resolve(opened));
    expect(getOpenPasskey()).toBe(opened);
  });

  // Switch off, as before this change: a restore the screen left (unmount) that then finds wallet-api unreachable
  // still shows the display copy of the kept entry.
  it('while the switch is off, a restore left by unmount still shows the offline copy', async () => {
    FeatureFlags.walletPasskeyOnOpen = false;
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    const view = await renderReady();
    view.unmount();
    mockUnreachable = true;
    await act(async () => kept.resolve(undefined));
    expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
    expect(
      jest
        .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
          '../components/home/wallet/passkey-offline',
        )
        .getWalletDisplay()?.entry,
    ).toBe('entry-token');
    expect(mockEndReload).not.toHaveBeenCalled();
  });
});

// Switch walletPasskeyOnOpen: the restore of a reload that leaves the page holding nothing of the entry ends the reload
// of this document (passkey-reload.ts, endReloadOfDocument), so a later restore in the same document is an opening.
describe('ConnectPasskey: the end of a reload’s restore with walletPasskeyOnOpen', () => {
  const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };
  const configured = {
    onOpen: FeatureFlags.walletPasskeyOnOpen,
    offlineView: FeatureFlags.walletOfflineView,
    password: FeatureFlags.passwordWallet,
  };
  const locked = (token = 'wallet-token'): OpenPasskey => ({
    token,
    accountId: 'account-1',
    bitcoinNetwork: 'regtest',
  });

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((next) => (resolve = next));
    return { promise, resolve };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    // below /wallet, so a restore that opens nothing leaves the login card and no prompt opens by itself
    mockPathname = '/wallet/receive';
    mockRemovals = 0;
    mockUnreachable = false;
    setOpenPasskey(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockRestoreDisplay.mockResolvedValue(undefined);
    FeatureFlags.walletReload = true;
    FeatureFlags.walletOfflineView = true;
    FeatureFlags.passwordWallet = true;
    FeatureFlags.walletPasskeyOnOpen = true;
  });

  afterEach(() => {
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();
    setOpenPasskey(undefined);
    mockUnreachable = false;
    mockPathname = '/login';
    FeatureFlags.walletPasskeyOnOpen = configured.onOpen;
    FeatureFlags.walletOfflineView = configured.offlineView;
    FeatureFlags.passwordWallet = configured.password;
  });

  it.each([
    ['nothing usable was kept', () => mockRestore.mockResolvedValue(undefined)],
    [
      'wallet-api could not be reached and no copy was kept (or walletOfflineView is off)',
      () => {
        mockUnreachable = true;
        mockRestore.mockResolvedValue(undefined);
      },
    ],
    [
      'the password part failed',
      () => {
        mockRestore.mockResolvedValue(locked());
        mockSeedState.mockRejectedValue({ statusCode: 503 });
      },
    ],
  ])('ends the reload when %s', async (_case, arrange) => {
    arrange();
    await renderReady();
    await waitFor(() => expect(mockEndReload).toHaveBeenCalledWith(true));
    expect(mockEndReload).toHaveBeenCalledTimes(1);
  });

  it('ends the reload when the screen is closed or left while the restore runs', async () => {
    const kept = deferred<OpenPasskey | undefined>();
    mockRestore.mockReturnValue(kept.promise);
    const view = await renderReady();
    view.unmount();
    expect(mockEndReload).not.toHaveBeenCalled();
    const ring = keys();
    await act(async () => kept.resolve(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(mockEndReload).toHaveBeenCalledWith(true);
  });

  it('spends the reload without removing the entry while another tab holds the wallet', async () => {
    mockClaim.mockResolvedValue('busy');
    const realSetTimeout = global.setTimeout;
    const spy = jest
      .spyOn(global, 'setTimeout')
      .mockImplementation(((handler: () => void, ms?: number) =>
        realSetTimeout(handler, ms === RESTORE_CLAIM_WAIT_MS ? 1 : ms)) as typeof setTimeout);
    try {
      await renderReady();
      await waitFor(() => expect(mockEndReload).toHaveBeenCalledWith(false));
    } finally {
      spy.mockRestore();
    }
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('keeps the reload while the wallet opened, the offline view shows, or the password step shows', async () => {
    mockRestore.mockResolvedValue(session());
    const first = await renderReady();
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    first.unmount();
    setOpenPasskey(undefined);

    mockUnreachable = true;
    mockRestore.mockResolvedValue(undefined);
    mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
    const second = await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    second.unmount();
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();

    mockUnreachable = false;
    mockRestore.mockResolvedValue(locked());
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    await renderReady();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(mockEndReload).not.toHaveBeenCalled();
  });

  it('spends the reload when the password step of a restored session is left', async () => {
    mockRestore.mockResolvedValue(locked('restored-password'));
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    onWalletPage();
    await renderReady();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    await click('Back');
    expect(mockEndReload).toHaveBeenCalledWith(false);
    expect(mockEndReload).toHaveBeenCalledTimes(1);
  });

  it('spends nothing when the password step of a passkey sign-in is left', async () => {
    mockRestore.mockResolvedValue(undefined);
    onWalletPage();
    await renderReady();
    mockEndReload.mockClear();
    mockLogin.mockResolvedValue(locked('signed-in-password'));
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    await click('Log in');
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    await click('Back');
    expect(mockEndReload).not.toHaveBeenCalled();
  });

  it('leaves the reload alone while the switch is off', async () => {
    FeatureFlags.walletPasskeyOnOpen = false;
    mockRestore.mockResolvedValue(undefined);
    const first = await renderReady();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    first.unmount();

    mockRestore.mockResolvedValue(locked('restored-switch-off'));
    mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
    mockUnlockFromDevice.mockResolvedValue(undefined);
    onWalletPage();
    await renderReady();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    await click('Back');
    expect(mockEndReload).not.toHaveBeenCalled();
  });
});

// Switch walletOfflineView: a reload while wallet-api cannot be reached shows the kept wallet's last synced state
// read-only (the display copy passkey-reload.ts keeps beside the reload entry), until a restore opens the wallet or a
// lock removes the entry.
describe('ConnectPasskey offline after a reload', () => {
  const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };
  const configuredOfflineView = FeatureFlags.walletOfflineView;

  function setOnline(online: boolean): void {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
    act(() => {
      window.dispatchEvent(new Event(online ? 'online' : 'offline'));
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    // below /wallet, so a restore that opens nothing leaves the login card and no prompt opens by itself
    mockPathname = '/wallet/receive';
    mockRemovals = 0;
    mockUnreachable = true;
    setOpenPasskey(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockRestore.mockResolvedValue(undefined);
    mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
    FeatureFlags.walletReload = true;
    // The offline view is the switch walletOfflineView; these cases switch it on themselves, whatever
    // src/config/features/ holds.
    FeatureFlags.walletOfflineView = true;
  });

  afterAll(() => {
    FeatureFlags.walletOfflineView = configuredOfflineView;
  });

  afterEach(() => {
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();
    setOpenPasskey(undefined);
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    mockUnreachable = false;
    mockPathname = '/login';
  });

  it('sweeps a display copy left without its reload entry once, when the wallet entry loads', () => {
    expect((globalThis as { __mockDisplaySweeps?: number }).__mockDisplaySweeps).toBe(1);
  });

  it('shows the last synced state when wallet-api could not be reached, and Home stays in the wallet', async () => {
    await renderReady();
    expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('offline-desk')).toHaveTextContent(String(DISPLAY.syncedAt));
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    await click('offline-home');
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
  });

  it('shows no wallet on /login/passkey, only that the service did not answer, and tries again', async () => {
    mockPathname = '/login/passkey';
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        loginReturn={() => '/buy'}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
    await act(async () => undefined);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByText(UNREACHABLE)).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
    const restores = mockRestore.mock.calls.length;
    await click('Try again');
    expect(mockRestore.mock.calls.length).toBe(restores + 1);
  });

  it('shows Log in when the restore failed for another reason', async () => {
    mockUnreachable = false;
    await renderReady();
    expect(mockRestoreDisplay).not.toHaveBeenCalled();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows Log in when no copy was kept', async () => {
    mockRestoreDisplay.mockResolvedValue(undefined);
    await renderReady();
    expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows nothing of the copy when a lock came while it was read', async () => {
    mockRestoreDisplay.mockImplementation(async () => {
      mockRemovals += 1;
      return { display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 };
    });
    await renderReady();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
  });

  it('shows nothing of the copy when a wallet opened while it was read', async () => {
    mockRestoreDisplay.mockImplementation(async () => {
      setOpenPasskey(session());
      return { display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 };
    });
    await renderReady();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByTestId('desk')).toBeInTheDocument();
  });

  it('tries the restore again with Try again; a restore that opens the wallet ends the offline view', async () => {
    await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    const opened = session();
    mockRestore.mockResolvedValue(opened);
    await click('offline-retry');
    expect(mockRestore).toHaveBeenCalledTimes(2);
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
  });

  it('tries the restore again when the browser is back online, and keeps the view while it still cannot', async () => {
    await renderReady();
    setOnline(false);
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    setOnline(true);
    await act(async () => undefined);
    expect(mockRestore).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
  });

  // wallet-api answers the next attempt, but not with the session (a 500 or 429 keeps the entry): the copy shown so far
  // goes, and the sign-in shows instead of "Last synchronized on".
  it('ends the offline view when Try again reaches wallet-api without opening the wallet, and shows Log in', async () => {
    await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    mockUnreachable = false;
    await click('offline-retry');
    expect(mockRestore).toHaveBeenCalledTimes(2);
    expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    // The entry stays: no lock, no removal.
    expect(mockForget).not.toHaveBeenCalled();
  });

  it('ends the offline view when the restore back online reaches wallet-api without opening the wallet', async () => {
    await renderReady();
    setOnline(false);
    mockUnreachable = false;
    setOnline(true);
    await act(async () => undefined);
    expect(mockRestore).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockForget).not.toHaveBeenCalled();
  });

  it('ends the offline view when Try again still cannot reach wallet-api but finds no copy any more', async () => {
    await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    mockRestoreDisplay.mockResolvedValue(undefined);
    await click('offline-retry');
    expect(mockRestoreDisplay).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  // A password wallet whose device unlock was kept showed its copy; back online the restore reaches wallet-api, but the
  // device unlock no longer opens it: the password step shows, not the copy.
  it('ends the offline view of a kept password wallet that now needs its password step', async () => {
    const original = FeatureFlags.passwordWallet;
    FeatureFlags.passwordWallet = true;
    try {
      await renderReady();
      expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
      mockUnreachable = false;
      mockRestore.mockResolvedValue({ token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' });
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      mockUnlockFromDevice.mockResolvedValue(undefined);
      await click('offline-retry');
      expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    } finally {
      FeatureFlags.passwordWallet = original;
    }
  });

  // A password wallet whose device unlock was kept: wallet-api answers the token check, so the session comes back, but
  // its password part (seed state, device unlock) cannot reach wallet-api. Its copy shows as for a PRF wallet whose
  // reload secret got no answer; restoreWalletDisplay gives none without the kept device unlock.
  describe('a kept password wallet whose password part cannot reach wallet-api', () => {
    const LOCKED: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
    let original: boolean;

    beforeEach(() => {
      original = FeatureFlags.passwordWallet;
      FeatureFlags.passwordWallet = true;
    });

    afterEach(() => {
      FeatureFlags.passwordWallet = original;
    });

    it('keeps the copy an earlier attempt showed when the seed state fails in the network', async () => {
      await renderReady();
      expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
      mockUnreachable = false;
      mockRestore.mockResolvedValue(LOCKED);
      mockSeedState.mockRejectedValue(new TypeError('Failed to fetch'));
      await click('offline-retry');
      expect(mockSeedState).toHaveBeenCalledTimes(1);
      expect(mockRestoreDisplay).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('offline-desk')).toHaveTextContent(String(DISPLAY.syncedAt));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
      // The entry stays and its session is not ended.
      expect(mockForget).not.toHaveBeenCalled();
      expect(mockEndSession).not.toHaveBeenCalled();
    });

    it('shows the copy when the password part does not answer within the restore check', async () => {
      mockUnreachable = false;
      mockRestore.mockResolvedValue(LOCKED);
      mockSeedState.mockReturnValue(new Promise(() => undefined));
      const realSetTimeout = global.setTimeout;
      const spy = jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(((handler: () => void, ms?: number) =>
          realSetTimeout(handler, ms === 8000 ? 10 : ms)) as typeof setTimeout);
      try {
        await renderReady();
        expect(await screen.findByTestId('offline-desk')).toHaveTextContent(String(DISPLAY.syncedAt));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
        expect(mockForget).not.toHaveBeenCalled();
        expect(mockEndSession).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it('shows no copy without the kept device unlock, and drops the one shown before', async () => {
      await renderReady();
      expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
      mockUnreachable = false;
      mockRestore.mockResolvedValue(LOCKED);
      mockSeedState.mockRejectedValue(new TypeError('Failed to fetch'));
      mockRestoreDisplay.mockResolvedValue(undefined);
      await click('offline-retry');
      expect(mockRestoreDisplay).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    });

    describe('when the seed state answers and the device unlock does not', () => {
      const STATE = { seedProtection: 'password', walletSeed: { id: 'seed' } };

      it('shows the copy when the device unlock cannot reach wallet-api', async () => {
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue(new TypeError('Failed to fetch'));
        await renderReady();
        expect(mockUnlockFromDevice).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('offline-desk')).toHaveTextContent(String(DISPLAY.syncedAt));
        expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(mockForget).not.toHaveBeenCalled();
        expect(mockEndSession).not.toHaveBeenCalled();
      });

      it('keeps the copy an earlier attempt showed when the device unlock gets a gateway without an answer', async () => {
        await renderReady();
        expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue({ statusCode: 503, message: 'Service Unavailable' });
        await click('offline-retry');
        expect(mockRestoreDisplay).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
      });

      it('shows the copy when the device unlock does not answer within the restore check', async () => {
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockReturnValue(new Promise(() => undefined));
        const realSetTimeout = global.setTimeout;
        const spy = jest
          .spyOn(global, 'setTimeout')
          .mockImplementation(((handler: () => void, ms?: number) =>
            realSetTimeout(handler, ms === 8000 ? 10 : ms)) as typeof setTimeout);
        try {
          await renderReady();
          expect(await screen.findByTestId('offline-desk')).toHaveTextContent(String(DISPLAY.syncedAt));
          expect(mockUnlockFromDevice).toHaveBeenCalledTimes(1);
          expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
          expect(screen.queryByRole('alert')).not.toBeInTheDocument();
          expect(mockEndSession).not.toHaveBeenCalled();
        } finally {
          spy.mockRestore();
        }
      });

      it.each([
        ['a failed device store', new Error('IndexedDB blocked')],
        ['a device key that does not open the seed', { code: 'slot-auth-failed', message: 'slot-auth-failed' }],
        ['a 500', { statusCode: 500, message: 'Internal server error' }],
      ])('asks for the password after %s, and drops the copy shown before', async (_name, failure) => {
        await renderReady();
        expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue(failure);
        await click('offline-retry');
        expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      });

      it('asks for the password when the device unlock cannot reach wallet-api and no copy is kept', async () => {
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue(new TypeError('Failed to fetch'));
        mockRestoreDisplay.mockResolvedValue(undefined);
        await renderReady();
        expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      });

      // A lock removes the entry while the copy is read: neither the copy nor the password step of that entry shows.
      it('asks for no password when a lock came while the copy was read', async () => {
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue(new TypeError('Failed to fetch'));
        mockRestoreDisplay.mockImplementation(async () => {
          mockRemovals += 1;
          return { display: { ...DISPLAY }, entry: 'entry-token', end: 1_765_000_000_000 };
        });
        await renderReady();
        expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Unlock your wallet' })).not.toBeInTheDocument();
      });

      it('shows the seed mismatch of the device key as before', async () => {
        mockUnreachable = false;
        mockRestore.mockResolvedValue(LOCKED);
        mockSeedState.mockResolvedValue(STATE);
        mockUnlockFromDevice.mockRejectedValue(new Error(SEED_MISMATCH));
        await renderReady();
        expect(mockRestoreDisplay).not.toHaveBeenCalled();
        expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
        expect(screen.getByText(SEED_MISMATCH)).toBeInTheDocument();
      });
    });

    it('shows no copy when a lock came while it was read', async () => {
      mockUnreachable = false;
      mockRestore.mockResolvedValue(LOCKED);
      mockSeedState.mockRejectedValue(new TypeError('Failed to fetch'));
      mockRestoreDisplay.mockImplementation(async () => {
        mockRemovals += 1;
        return { display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 };
      });
      await renderReady();
      expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    });

    it.each([
      ['a 500', { statusCode: 500, message: 'Internal server error' }],
      ['a 429', { statusCode: 429, code: 'WalletSeedRateLimited', message: 'WalletSeedRateLimited' }],
    ])('shows no copy after %s in the password part, and the entry stays', async (_name, failure) => {
      await renderReady();
      expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
      mockUnreachable = false;
      mockRestore.mockResolvedValue(LOCKED);
      mockSeedState.mockRejectedValue(failure);
      await click('offline-retry');
      expect(mockRestoreDisplay).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(mockForget).not.toHaveBeenCalled();
      expect(mockEndSession).not.toHaveBeenCalled();
    });
  });

  it('removes the kept entry and its copy with Sign out, and shows Log in', async () => {
    await renderReady();
    await click('offline-sign-out');
    // Only the entry the copy was read from goes: another tab may have kept a newer one.
    expect(mockForget).toHaveBeenCalledWith('entry-token', 1_765_000_000_000);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  // The idle lock of the offline view (installWalletGuards, passkey-guard.test.ts) sets the reason idle and locks.
  it('ends the offline view with the idle lock: the entry and its copy go, and Unlock shows', async () => {
    await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    act(() => {
      lockOfflineView('idle');
    });
    // Only the entry the copy was read from goes: another tab may have kept a newer one.
    expect(mockForget).toHaveBeenCalledWith('entry-token', 1_765_000_000_000);
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    setWalletLockReason(undefined);
  });

  it('does not look for the copy while the switch walletReload is off', async () => {
    FeatureFlags.walletReload = false;
    await renderReady();
    expect(mockRestoreDisplay).not.toHaveBeenCalled();
    expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
  });
});

// Owner decision of 2026-12-26: whoever opens /wallet and would see the login card gets the passkey prompt at once,
// without a click. The prompt opens once per opening, from the place of the login card; the card does not render
// meanwhile, a dismissed or refused prompt ends on the choice, and the other views of the sign-in these cases name stay
// as they were, without a prompt. The cases open /wallet directly unless they set the request the Passkey tile of
// /login hands over in the history state (owner order of 2026-12-17, passkey-login-start.ts; the tile itself:
// home-screen.test.tsx).
describe('ConnectPasskey: the passkey prompt /wallet opens by itself', () => {
  const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };
  const configured = {
    password: FeatureFlags.passwordWallet,
    offlineView: FeatureFlags.walletOfflineView,
    tilePrompt: FeatureFlags.walletPasskeyTilePrompt,
  };
  const lockedSession = (): OpenPasskey => ({
    token: 'wallet-token',
    accountId: 'account-1',
    bitcoinNetwork: 'regtest',
  });
  const LOGIN_CARD = '[data-testid="passkey-login-card"]';

  // Every login card that was added to the page, also one that a later commit of the same act removed again.
  function watchLoginCard(): { shown: () => boolean; stop: () => void } {
    let shown = document.querySelector(LOGIN_CARD) != null;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element && (node.matches(LOGIN_CARD) || node.querySelector(LOGIN_CARD) != null)) {
            shown = true;
          }
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return {
      shown: () => {
        for (const record of observer.takeRecords()) {
          record.addedNodes.forEach((node) => {
            if (node instanceof Element && (node.matches(LOGIN_CARD) || node.querySelector(LOGIN_CARD) != null)) {
              shown = true;
            }
          });
        }
        return shown || document.querySelector(LOGIN_CARD) != null;
      },
      stop: () => observer.disconnect(),
    };
  }

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((next, fail) => {
      resolve = next;
      reject = fail;
    });
    return { promise, resolve, reject };
  }

  function flowBack(): Promise<void> {
    return act(async () => {
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' }));
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockPathname = '/wallet';
    mockState = null;
    mockKey = undefined;
    mockRemovals = 0;
    mockUnreachable = false;
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    rememberEmailAccount(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockRestore.mockResolvedValue(undefined);
    mockLogin.mockReturnValue(new Promise(() => undefined));
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
    // As the router does: a replace with `state: null` takes the state out of the history entry.
    mockNavigate.mockImplementation((_to: unknown, options?: { replace?: boolean; state?: unknown }) => {
      if (options?.replace) mockState = options.state ?? null;
    });
    FeatureFlags.walletReload = true;
    // Off, so a plain opening of /wallet is seen to need no switch; the cases of the tile's request switch it on.
    FeatureFlags.walletPasskeyTilePrompt = false;
  });

  // The request of the Passkey tile of /login, as its click hands it over.
  function openFromTile(): void {
    FeatureFlags.walletPasskeyTilePrompt = true;
    mockState = PASSKEY_LOGIN_START;
  }

  function setVisibility(state: 'visible' | 'hidden'): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }

  // The choice as the resting view of /wallet: an existing or a new wallet, and the way back out of the wallet.
  function expectRestingChoice(): void {
    expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
    expect(buttonNames()).toEqual(['Back to DFX', 'Log in with existing wallet', 'Create a new wallet']);
    expect(screen.queryByTestId('passkey-login-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  }

  afterEach(() => {
    delete (document as { visibilityState?: unknown }).visibilityState;
    setWalletLockReason(undefined);
    mockKey = undefined;
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-offline')>(
        '../components/home/wallet/passkey-offline',
      )
      .dropWalletDisplay();
    setOpenPasskey(undefined);
    rememberEmailAccount(undefined);
    mockUnreachable = false;
    mockPathname = '/login';
    mockState = null;
    mockNavigate.mockReset();
    FeatureFlags.walletReload = true;
    FeatureFlags.passwordWallet = configured.password;
    FeatureFlags.walletOfflineView = configured.offlineView;
    FeatureFlags.walletPasskeyTilePrompt = configured.tilePrompt;
  });

  it('opens the passkey prompt once without a click, and shows the preparing view with Cancel instead of the card', async () => {
    const card = watchLoginCard();
    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    // the package is asked to start without a click
    expect(mockLogin).toHaveBeenCalledWith(true);
    // a plain opening leaves its history entry alone
    expect(mockNavigate).not.toHaveBeenCalled();
    // the restore of a kept session had its turn first
    expect(mockRestore.mock.invocationCallOrder[0]).toBeLessThan(mockLogin.mock.invocationCallOrder[0]);
    expect(preparingStatus()).toBeDefined();
    expect(screen.getByTestId('passkey-dfx-spinner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(card.shown()).toBe(false);
    card.stop();
  });

  it('opens the wallet after the prompt, with no second prompt', async () => {
    const card = watchLoginCard();
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await renderReady();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(card.shown()).toBe(false);
    card.stop();
  });

  it('takes the request of the tile out of the history entry before the prompt starts, and a return to the entry shows the choice', async () => {
    openFromTile();
    mockKey = 'tile-entry';
    const first = await renderReady();
    expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true, state: null });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate.mock.invocationCallOrder[0]).toBeLessThan(mockLogin.mock.invocationCallOrder[0]);
    expect(mockState).toBeNull();
    first.unmount();

    // the same history entry again, as after Cancel, Back or Forward
    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expectRestingChoice();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  // One prompt per opening (history entry): the screen mounted again on it (Cancel starts the wallet over, Back or
  // Forward returns) rests on the choice, and a new opening gets its own prompt.
  it('opens no second prompt on the same history entry, and one on the next opening', async () => {
    mockKey = 'first-opening';
    mockLogin.mockRejectedValue(namedError('NotAllowedError'));
    const first = await renderReady();
    expectRestingChoice();
    first.unmount();

    const again = await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expectRestingChoice();
    again.unmount();

    mockKey = 'second-opening';
    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });

  // The screen removed before its prompt could start (the app's spinner while the DFX session loads): the start is not
  // used up, so the prompt opens once on the next mount.
  it('opens the one prompt on the next mount when the screen was removed while the platform check still ran', async () => {
    mockKey = 'early-removal';
    renderPasskey().unmount();
    expect(mockLogin).not.toHaveBeenCalled();

    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // Once a wallet opened, an opening that rests on the choice no longer counts: after the wallet closed without a
  // sentence (a DFX logout, the revoked passkey), a new mount on the entry shows the login card and opens no prompt.
  it('shows the login card, with no prompt, on an entry whose wallet opened and closed again', async () => {
    mockKey = 'opened-entry';
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    const first = await renderReady();
    mockLogin.mockResolvedValueOnce(session());
    await click('Log in with existing wallet');
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    await click('desk-revoked');
    expect(screen.getByText('The DFX Web Wallet was revoked.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    first.unmount();

    await renderReady();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['signed-out', 'Log in', 'You signed out of your wallet.'],
    ['idle', 'Unlock', 'Your wallet was locked after 15 minutes without activity.'],
    ['other-tab', 'Unlock', 'Your wallet was opened in another tab.'],
  ] as const)('opens no prompt after a lock of this tab (%s): the login card says why', async (reason, label, text) => {
    setWalletLockReason(reason);
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(buttonNames()).toEqual(['Back to DFX', label]);
    expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent(text);
  });

  // A DFX logout, "Use another passkey" and a blocked passkey close the wallet without a sentence on the card.
  it('opens no prompt after a lock of this tab without a reason, and shows the login card', async () => {
    markWalletClosed();
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(buttonNames()).toEqual(['Back to DFX', 'Log in']);
    expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
  });

  // The click on the tile is the visitor's own choice of the passkey sign-in.
  it('opens the prompt for the request of the tile also after a sign-out of this tab', async () => {
    openFromTile();
    setWalletLockReason('signed-out');
    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('opens no prompt on a page that came with an invitation', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        invited
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
    await act(async () => undefined);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(buttonNames()).toEqual(['Back to DFX', 'Log in']);
  });

  it('waits in a background tab until the page is visible, then opens the prompt once', async () => {
    setVisibility('hidden');
    const card = watchLoginCard();
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(preparingStatus()).toBeDefined();
    // still hidden: a change of the visibility alone starts nothing
    setVisibility('hidden');
    expect(mockLogin).not.toHaveBeenCalled();

    setVisibility('visible');
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    setVisibility('hidden');
    setVisibility('visible');
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(card.shown()).toBe(false);
    card.stop();
  });

  it('opens no prompt when the screen is left in a background tab', async () => {
    setVisibility('hidden');
    const view = await renderReady();
    view.unmount();
    setVisibility('visible');
    await act(async () => undefined);
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('opens the prompt on /wallet/ and /Wallet as on /wallet', async () => {
    for (const path of ['/wallet/', '/Wallet']) {
      mockLogin.mockClear();
      mockPathname = path;
      const view = await renderReady();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  });

  it('opens the prompt once also under StrictMode', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    const card = watchLoginCard();
    render(
      <StrictMode>
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          wallet={'Passkey' as never}
          isConnect={false}
          onLogin={mockOnLogin}
          onCancel={mockOnCancel}
          onSwitch={mockOnSwitch}
        />
      </StrictMode>,
    );
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(preparingStatus()).toBeDefined();
    expect(card.shown()).toBe(false);
    card.stop();
  });

  it('opens the prompt without a restore while the switch walletReload is off', async () => {
    FeatureFlags.walletReload = false;
    const card = watchLoginCard();
    await renderReady();
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(card.shown()).toBe(false);
    card.stop();
  });

  it('waits for the platform check, showing the preparing view, and opens the prompt once it is ready', async () => {
    const card = watchLoginCard();
    const check = deferred<unknown>();
    mockCheckPasskeyPlatform.mockReturnValue(check.promise);
    renderPasskey();
    await act(async () => undefined);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(preparingStatus()).toBeDefined();

    await act(async () => check.resolve(READY));
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(card.shown()).toBe(false);
    card.stop();
  });

  // A direct /wallet, its reload, the home Wallet tile, the menu entry and DFX Web Wallet carry no request; another
  // state of the history entry is none. After a sign-out only a request opens a prompt, so these show the login card.
  it.each([
    ['no state', null],
    ['the payment hand-off', { payment: true }],
    ['a flag that is not exactly true', { passkeyLogin: 'true' }],
    ['a flag of another type', { passkeyLogin: 1 }],
  ])('reads no request from %s', async (_name, state) => {
    openFromTile();
    mockState = state;
    setWalletLockReason('signed-out');
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it.each(['/login', '/wallet/receive'])('opens no prompt on %s and leaves its history entry alone', async (path) => {
    openFromTile();
    mockPathname = path;
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockState).toBe(PASSKEY_LOGIN_START);
  });

  // The switch gates the receiving side too: with it off, a history entry that still carries the request (written
  // while the switch was on) is a plain opening: a prompt, but none after a sign-out.
  it('reads no request and leaves its history entry alone while the switch walletPasskeyTilePrompt is off', async () => {
    openFromTile();
    FeatureFlags.walletPasskeyTilePrompt = false;
    setWalletLockReason('signed-out');
    const locked = await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockState).toBe(PASSKEY_LOGIN_START);
    locked.unmount();

    setWalletLockReason(undefined);
    await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('opens no prompt while the wallet is open in this tab, also after it closes again', async () => {
    openFromTile();
    setOpenPasskey(session());
    await renderReady();
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(mockRestore).not.toHaveBeenCalled();
    await click('desk-revoked');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
    // the request is out of the history entry all the same
    expect(mockState).toBeNull();
  });

  // A failed restore of a kept session shows its error card: a settled view that is not the login card, so it ends the
  // request, and the login card reached from it with Back opens no prompt either.
  it('opens no prompt over the error card of a failed restore, nor after leaving it for the login card', async () => {
    mockRestore.mockRejectedValue(new Error('the kept session could not be restored'));
    await renderReady();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(mockLogin).not.toHaveBeenCalled();

    await flowBack();
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // The open wallet shows before the platform check is in, so it ends the request at once: a lock that comes before
  // the check leaves the login card once the check is in, never a prompt.
  it('opens no prompt when the wallet open at mount locks while the platform check still runs', async () => {
    setOpenPasskey(session());
    const check = deferred<unknown>();
    mockCheckPasskeyPlatform.mockReturnValue(check.promise);
    renderPasskey();
    await act(async () => undefined);
    expect(screen.getByTestId('desk')).toBeInTheDocument();

    await act(async () => setOpenPasskey(undefined));
    expect(mockLogin).not.toHaveBeenCalled();
    await act(async () => check.resolve(READY));
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('opens no prompt when the kept session opens the wallet', async () => {
    const opened = session();
    mockRestore.mockResolvedValue(opened);
    await renderReady();
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('opens no prompt on the password step of the kept session, nor on the login card after its Back', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(lockedSession());
    mockSeedState.mockResolvedValue({ seedProtection: 'password' });
    await renderReady();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();

    await flowBack();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('opens no prompt while another tab holds the wallet, nor on the login card after Back', async () => {
    mockClaim.mockResolvedValue('busy');
    const realSetTimeout = global.setTimeout;
    const spy = jest
      .spyOn(global, 'setTimeout')
      .mockImplementation(((handler: () => void, ms?: number) =>
        realSetTimeout(handler, ms === RESTORE_CLAIM_WAIT_MS ? 1 : ms)) as typeof setTimeout);
    try {
      await renderReady();
      await waitFor(() =>
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.'),
      );
    } finally {
      spy.mockRestore();
    }
    expect(mockLogin).not.toHaveBeenCalled();

    await flowBack();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('opens no prompt on the offline view of the kept wallet', async () => {
    FeatureFlags.walletOfflineView = true;
    mockUnreachable = true;
    mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
    await renderReady();
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // The offline view also shows before the platform check is in: its Sign out before the check leaves the login card.
  it('opens no prompt when the offline view is signed out while the platform check still runs', async () => {
    FeatureFlags.walletOfflineView = true;
    mockUnreachable = true;
    mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
    const check = deferred<unknown>();
    mockCheckPasskeyPlatform.mockReturnValue(check.promise);
    renderPasskey();
    await act(async () => undefined);
    expect(screen.getByTestId('offline-desk')).toBeInTheDocument();

    await click('offline-sign-out');
    expect(mockLogin).not.toHaveBeenCalled();
    await act(async () => check.resolve(READY));
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
  });

  // The password step of a kept session also shows before the platform check is in: its Back before the check leaves
  // the login card, never a prompt.
  it('opens no prompt when the password step is left while the platform check still runs', async () => {
    FeatureFlags.passwordWallet = true;
    mockRestore.mockResolvedValue(lockedSession());
    mockSeedState.mockResolvedValue({ seedProtection: 'password' });
    const check = deferred<unknown>();
    mockCheckPasskeyPlatform.mockReturnValue(check.promise);
    renderPasskey();
    await act(async () => undefined);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();

    await flowBack();
    expect(mockLogin).not.toHaveBeenCalled();
    await act(async () => check.resolve(READY));
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
  });

  it('opens no prompt for the e-mail account of this tab, and still takes the request out of the history', async () => {
    openFromTile();
    rememberEmailAccount({ address: 'customer@example.com' });
    await renderReady();
    expect(mockLogin).not.toHaveBeenCalled();
    // wallet-api offers no e-mail sign-in here, so the login card shows instead of the e-mail step
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true, state: null });
  });

  // wallet-api offers the e-mail sign-in: the e-mail step of this tab's account shows, and leaving it for the passkey
  // login card while the platform check still runs reaches the card, never a prompt.
  it("shows the e-mail step of this tab's e-mail account, and no prompt after leaving it for the card", async () => {
    openFromTile();
    FeatureFlags.passwordWallet = true;
    resetWalletFeatures();
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    rememberEmailAccount({ address: 'customer@example.com' });
    const check = deferred<unknown>();
    mockCheckPasskeyPlatform.mockReturnValue(check.promise);
    try {
      renderPasskey();
      expect(await screen.findByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true, state: null });

      await click('Use a passkey instead');
      await act(async () => check.resolve(READY));
      expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();
    } finally {
      mockWalletConfig.mockImplementation(NO_WALLET_CONFIG);
      resetWalletFeatures();
    }
  });

  it.each([
    ['an in-app browser', { available: false, prf: 'unknown', reason: 'in-app-browser' }],
    ['an operating system too old', { available: false, prf: 'unknown', reason: 'os-too-old', os: 'iOS 15.0' }],
    ['a host that is not the passkey host', { available: false, prf: 'unknown', reason: 'wrong-origin' }],
    ['a browser without passkey support', { available: false, prf: 'no' }],
  ])('opens no prompt on %s', async (_name, report) => {
    await renderReady(report);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(preparingStatus()).toBeUndefined();
  });

  // The two ways to a prompt that opens by itself end alike.
  const OPENINGS: [string, () => void][] = [
    ['/wallet opened directly', () => undefined],
    ['the request of the tile', openFromTile],
  ];

  // NotAllowedError: a dismissal, or a browser that refuses a prompt without a click; the page cannot tell them apart.
  it.each(OPENINGS)(
    'ends a dismissed or refused prompt on the choice (%s), with no second one',
    async (_name, open) => {
      open();
      const card = watchLoginCard();
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await renderReady();
      expectRestingChoice();
      await act(async () => undefined);
      expect(mockLogin).toHaveBeenCalledTimes(1);

      // Log in with existing wallet is a click of its own; refused again, the choice stays
      mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
      await click('Log in with existing wallet');
      expect(mockLogin).toHaveBeenCalledTimes(2);
      expect(mockLogin).toHaveBeenLastCalledWith();
      expectRestingChoice();
      expect(card.shown()).toBe(false);
      card.stop();
    },
  );

  it('leads from the choice to a new wallet and back, and out to DFX', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Create a new wallet');
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
    await flowBack();
    expectRestingChoice();
    await click('Back to DFX');
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it.each([
    ['the error card', new Error('boom')],
    ['the unknown passkey', UNKNOWN_PASSKEY_REFUSAL],
  ])('returns from %s of the prompt to the choice, never to the login card', async (_name, error) => {
    mockLogin.mockRejectedValueOnce(error);
    await renderReady();
    expect(screen.queryByTestId('passkey-choice-card')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await flowBack();
    expectRestingChoice();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the sentence of a passkey that did not unlock the wallet on the login card', async () => {
    mockLogin.mockResolvedValueOnce({ ...session(), keys: undefined });
    await renderReady();
    expect(screen.getByRole('alert')).toHaveTextContent(DID_NOT_UNLOCK);
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows the other-tab view when another tab holds the wallet, and the login card after its Back', async () => {
    FeatureFlags.walletReload = false;
    mockClaim.mockResolvedValue('busy');
    await renderReady();
    expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet is open in another tab.');
    expect(mockLogin).not.toHaveBeenCalled();
    await flowBack();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // The user-activation check of @dfx.swiss/wallet (UserActivationMissingError, `code` 'user-activation-missing'), which
  // the automatic start asks the package to leave out: should it refuse all the same, the end is the same.
  const activationMissing = (): Error =>
    Object.assign(new Error('The passkey ceremony must start from a user gesture'), {
      name: 'UserActivationMissingError',
      code: 'user-activation-missing',
    });

  it.each(OPENINGS)('ends a refusal by the library on the choice (%s), with no second prompt', async (_name, open) => {
    open();
    mockLogin.mockRejectedValueOnce(activationMissing());
    await renderReady();
    expectRestingChoice();
    expect(screen.queryByText('The passkey was not confirmed. Please try again.')).not.toBeInTheDocument();
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // The browser names WebAuthn but cannot run it: the visitor asked for nothing yet, so the choice shows, not an error
  // whose Try again cannot help. After a click of their own the error card names the reason.
  it.each([
    ['NotSupportedError', () => namedError('NotSupportedError')],
    ['platform-unsupported', () => Object.assign(new Error('no WebAuthn'), { code: 'platform-unsupported' })],
  ])('ends a prompt of a browser without passkey support on the choice (%s)', async (_name, error) => {
    mockLogin.mockRejectedValueOnce(error());
    await renderReady();
    expectRestingChoice();
    expect(screen.queryByText('This browser has no passkey support')).not.toBeInTheDocument();
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    mockLogin.mockRejectedValueOnce(error());
    await click('Log in with existing wallet');
    expect(screen.getByText('This browser has no passkey support')).toBeInTheDocument();
    await flowBack();
    expectRestingChoice();
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });

  it('keeps the error card for a Log in without user activation', async () => {
    setWalletLockReason('signed-out');
    mockLogin.mockRejectedValueOnce(activationMissing());
    await renderReady();
    await click('Log in');
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The passkey was not confirmed. Please try again.')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-login-card')).not.toBeInTheDocument();
  });

  it('shows the choice for an AbortError of the prompt', async () => {
    mockLogin.mockRejectedValueOnce(namedError('AbortError'));
    await renderReady();
    expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // A password account (switch passwordWallet) gets the same prompt, the same login as Log in, and its password step
  // follows as after Log in. The login card never shows, and Back of the step leads to the choice, with no second prompt.
  it.each([
    ['a stored seed', { id: 'seed' }, 'Unlock your wallet'],
    ['no seed yet', null, 'Set your wallet password'],
  ])(
    'leads a password account with %s from the prompt to its password step, with no second prompt',
    async (_name, walletSeed, heading) => {
      FeatureFlags.passwordWallet = true;
      mockUnlockFromDevice.mockResolvedValue(undefined);
      mockLogin.mockResolvedValue(lockedSession());
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed });
      const card = watchLoginCard();
      await renderReady();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockSeedState).toHaveBeenCalledWith(lockedSession());
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(getOpenPasskey()).toBeUndefined();
      expect(card.shown()).toBe(false);
      card.stop();

      await flowBack();
      expectRestingChoice();
      await act(async () => undefined);
      expect(mockLogin).toHaveBeenCalledTimes(1);
    },
  );

  it('a failed prompt ends on the error card and opens no second one', async () => {
    mockLogin.mockRejectedValueOnce(new Error('boom'));
    await renderReady();
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // As the package answers a ceremony its cancel() gave up: the pending navigator.credentials call is aborted.
  function superseded(): Error {
    return Object.assign(new Error('A newer passkey ceremony superseded this one'), {
      name: 'CeremonySupersededError',
      code: 'ceremony-superseded',
    });
  }

  it('Cancel of the prompt gives the ceremony up and starts the wallet over, with no second prompt', async () => {
    const answer = deferred<OpenPasskey>();
    mockLogin.mockReturnValue(answer.promise);
    // The rejection follows from the cancel of the client, as with the real package.
    mockCancelCeremony.mockImplementationOnce(() => answer.reject(superseded()));
    await renderReady();
    await click('Cancel');
    expect(mockCancelCeremony).toHaveBeenCalledTimes(1);
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
    expectRestingChoice();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // The wallet pages put a new screen in the place of the cancelled one in one commit (a new key, home.screen.tsx).
  // React renders the new screen before the cleanup of the old one runs, so the new one must find the end of the start.
  function StartsOver(): JSX.Element {
    const [run, setRun] = useState(0);
    return (
      <ConnectPasskey
        key={run}
        rootRef={createRef<HTMLDivElement>()}
        scrollRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        onLogin={mockOnLogin}
        onCancel={() => setRun((current) => current + 1)}
        onSwitch={mockOnSwitch}
      />
    );
  }

  it('Cancel of the prompt opens no second one on the screen that takes its place in the same commit', async () => {
    mockKey = 'cancelled-in-place';
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    const answer = deferred<OpenPasskey>();
    mockLogin.mockReturnValue(answer.promise);
    mockCancelCeremony.mockImplementationOnce(() => answer.reject(superseded()));
    render(<StartsOver />);
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    await click('Cancel');
    await act(async () => undefined);
    expectRestingChoice();
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  // Cancel while the tab claim of the automatic sign-in is still pending: no login starts once the claim is granted, and
  // the claim goes back.
  it('starts no login after Cancel during its tab claim, and releases the claim', async () => {
    const claims: { resolve: (value: string) => void }[] = [];
    mockClaim.mockImplementation(() => {
      const claim = deferred<string>();
      claims.push(claim);
      return claim.promise;
    });
    await renderReady();
    // The first claim is the restore of a kept session (none here), the second the automatic sign-in.
    await act(async () => claims[0].resolve('acquired'));
    expect(claims).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    const released = mockRelease.mock.calls.length;

    await click('Cancel');
    await act(async () => claims[1].resolve('acquired'));
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockCancelCeremony).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(released + 1);
  });

  // The browser's Back during the prompt removes the screen without Cancel; the prompt is given up all the same.
  it('gives the prompt up once when the screen is removed during it', async () => {
    const answer = deferred<OpenPasskey>();
    mockLogin.mockReturnValue(answer.promise);
    mockCancelCeremony.mockImplementationOnce(() => answer.reject(superseded()));
    const view = await renderReady();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(mockCancelCeremony).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('gives no ceremony up that has ended: neither after an opened wallet nor after a refused prompt', async () => {
    mockLogin.mockResolvedValueOnce(session());
    const opened = await renderReady();
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    opened.unmount();

    setOpenPasskey(undefined);
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    const refused = await renderReady();
    expectRestingChoice();
    refused.unmount();
    expect(mockCancelCeremony).not.toHaveBeenCalled();
  });
});
