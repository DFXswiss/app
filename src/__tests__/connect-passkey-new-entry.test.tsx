// The direct entry for a new wallet, /wallet/new (switch walletNewEntry), on the real ConnectPasskey: the welcome step at
// once with no login and no passkey prompt before Create wallet, the switch to the login of an existing wallet, and a
// wallet already on this device (open, offline view, a reload's password step) that is never replaced without the
// customer's confirmation. wallet-api, the platform check, the reload store and the tab guards are faked, as in
// connect-passkey.test.tsx. Synthetic values only.
const mockNavigate = jest.fn();
const mockOnCancel = jest.fn();
const mockLogin = jest.fn();
const mockRegister = jest.fn();
const mockCheckPasskeyPlatform = jest.fn();
const mockOpenInSystemBrowser = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

let mockPathname = '/wallet/new';
// The history entry of the page: undefined (no entry is remembered) but in the case of a second mount on one entry.
let mockKey: string | undefined;
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({}),
  useLocation: () => ({ pathname: mockPathname, search: '', state: null, key: mockKey }),
}));

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => undefined,
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  openInSystemBrowser: (...args: unknown[]) => mockOpenInSystemBrowser(...args),
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: () => undefined,
}));

const mockSeedState = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  PASSWORD_DEVICE_UNLOCK_DAYS: 7,
  createWalletClient: () => ({
    login: () => mockLogin(),
    register: (name: string) => mockRegister(name),
    seedState: (...args: unknown[]) => mockSeedState(...args),
    unlockFromDevice: () => Promise.resolve(undefined),
    createPasswordWallet: () => new Promise(() => undefined),
    unlockWithPassword: () => new Promise(() => undefined),
    cancelCeremony: () => undefined,
  }),
}));

const mockClaim = jest.fn();
const mockEndSession = jest.fn();
const mockLockWallet = jest.fn();
jest.mock('../components/home/wallet/passkey-guard', () => ({
  WALLET_IDLE_MINUTES: 15,
  installWalletGuards: () => undefined,
  claimWalletTab: () => mockClaim(),
  releaseWalletTab: () => undefined,
  takeOverWalletTab: () => undefined,
  holdsWalletTab: () => true,
  endWalletSession: (session: unknown) => mockEndSession(session),
  // Sign out of the settings: the open wallet locks (passkey-guard.test.ts covers the lock itself).
  lockWallet: (reason?: string) => {
    mockLockWallet(reason);
    jest
      .requireActual<typeof import('../components/home/wallet/passkey-session')>(
        '../components/home/wallet/passkey-session',
      )
      .setOpenPasskey(undefined);
  },
}));

const mockRestore = jest.fn();
let mockUnreachable = false;
const mockRestoreDisplay = jest.fn();
const mockForget = jest.fn();
jest.mock('../components/home/wallet/passkey-reload', () => ({
  RESTORE_CHECK_MS: 8000,
  endReloadOfDocument: () => Promise.resolve(),
  restoreOpenPasskey: () => mockRestore(),
  reloadRemovals: () => 0,
  restoreWasUnreachable: () => mockUnreachable,
  restoreWalletDisplay: () => mockRestoreDisplay(),
  sweepDisplay: () => Promise.resolve(),
  forgetOpenPasskey: (token?: string) => {
    mockForget(token);
    return Promise.resolve();
  },
  forgetRestoredEntry: (token: string, end: number) => {
    mockForget(token, end);
    return Promise.resolve();
  },
}));

jest.mock('../components/home/wallet/passkey-desk', () => ({
  __esModule: true,
  PasskeyOfflineDesk: () => <div data-testid="offline-desk" />,
  default: () => <div data-testid="desk" />,
}));

// The DFX account session the wallet opened: Sign out ends it with the wallet (passkey-dfx-account.test.tsx covers it).
const mockDisconnect = jest.fn();
let mockDisconnectFails = false;
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  usePasskeyDfxAccount: () => ({
    disconnect: () => {
      mockDisconnect();
      return mockDisconnectFails ? Promise.reject(new Error('logout failed')) : Promise.resolve();
    },
  }),
}));

// A payment of an imported wallet that is still being sent (passkey-imports-sheet.tsx covers it).
let mockImportPaying = false;
jest.mock('../components/home/wallet/passkey-imports-sheet', () => ({
  importPaymentInFlight: () => mockImportPaying,
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, useState, type JSX } from 'react';
import ConnectPasskey, { RESTORE_CLAIM_TRIES, RESTORE_CLAIM_WAIT_MS } from '../components/home/wallet/connect-passkey';
import { FeatureFlags } from '../config/feature-flags';
import { getWalletLockReason, setWalletLockReason } from '../components/home/wallet/passkey-lock';
import {
  getOpenPasskey,
  reserveDeskSend,
  setOpenPasskey,
  settleDeskSend,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

const READY = { available: true, prf: 'yes' };
const WELCOME = 'Welcome to your DFX Web Wallet';
const DEFAULT_NAME = /^DFX Web Wallet \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const INVITE = 'Synthetic Referrer 01';
const DISPLAY = { v: 2, accountId: 'account-1', syncedAt: 1_765_000_000_000, currency: 'CHF', network: 'regtest' };

function session(): OpenPasskey {
  return {
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as never,
    bitcoinNetwork: 'regtest',
  };
}

function renderPasskey(invite?: string) {
  return render(
    <ConnectPasskey
      rootRef={createRef<HTMLDivElement>()}
      scrollRef={createRef<HTMLDivElement>()}
      invitation={invite !== undefined}
      invite={invite}
      invited={invite !== undefined}
      wallet={'Passkey' as never}
      isConnect={false}
      onLogin={jest.fn()}
      onCancel={mockOnCancel}
      onSwitch={jest.fn()}
    />,
  );
}

async function renderReady(report: unknown = READY, invite?: string) {
  mockCheckPasskeyPlatform.mockResolvedValue(report);
  const view = renderPasskey(invite);
  await act(async () => undefined);
  return view;
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

function expectWelcome(): void {
  expect(screen.getByRole('heading', { name: WELCOME })).toBeInTheDocument();
  expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toMatch(DEFAULT_NAME);
}

// No login of an existing wallet and no passkey prompt of any kind ran.
function expectNoCeremony(): void {
  expect(mockLogin).not.toHaveBeenCalled();
  expect(mockRegister).not.toHaveBeenCalled();
}

const configured = {
  entry: FeatureFlags.walletNewEntry,
  reload: FeatureFlags.walletReload,
  offline: FeatureFlags.walletOfflineView,
  password: FeatureFlags.passwordWallet,
};

describe('ConnectPasskey on /wallet/new (switch walletNewEntry)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPathname = '/wallet/new';
    mockKey = undefined;
    mockUnreachable = false;
    mockImportPaying = false;
    mockDisconnectFails = false;
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockRestore.mockResolvedValue(undefined);
    mockRestoreDisplay.mockResolvedValue(undefined);
    FeatureFlags.walletNewEntry = true;
    FeatureFlags.walletReload = true;
    FeatureFlags.walletOfflineView = true;
    FeatureFlags.passwordWallet = false;
  });

  afterAll(() => {
    FeatureFlags.walletNewEntry = configured.entry;
    FeatureFlags.walletReload = configured.reload;
    FeatureFlags.walletOfflineView = configured.offline;
    FeatureFlags.passwordWallet = configured.password;
    setOpenPasskey(undefined);
  });

  describe('a visitor without a wallet on this device', () => {
    it.each([
      ['without an invitation', undefined],
      ['with an invitation', INVITE],
    ])('shows the welcome step at once %s, with no login and no passkey prompt', async (_case, invite) => {
      await renderReady(READY, invite);

      expectWelcome();
      expect(screen.getByRole('button', { name: 'Create wallet' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log in with existing wallet' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
      expect(screen.queryByText('Do you already have a DFX Web Wallet?')).not.toBeInTheDocument();
      // the self-custody and recovery information of the welcome step stays
      expect(screen.getByTestId('passkey-welcome-custody')).toHaveTextContent('You alone hold your bitcoin.');
      expectNoCeremony();
      // the check of a kept session ran without a prompt and found nothing
      expect(mockRestore).toHaveBeenCalledTimes(1);
    });

    it('shows the preparing view while the check of a kept session runs, never the login card', async () => {
      mockRestore.mockReturnValue(new Promise(() => undefined));
      await renderReady();

      expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
      expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
      expectNoCeremony();
    });

    it('shows the welcome step also without the reload switch, and after a failed check of a kept session', async () => {
      FeatureFlags.walletReload = false;
      const plain = await renderReady();
      expectWelcome();
      expect(mockRestore).not.toHaveBeenCalled();
      plain.unmount();

      FeatureFlags.walletReload = true;
      mockRestore.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }));
      await renderReady();
      expectWelcome();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expectNoCeremony();
    });

    it('stays on the welcome step when another tab holds the wallet during the check', async () => {
      const realSetTimeout = global.setTimeout;
      const spy = jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(((handler: () => void, ms?: number) =>
          realSetTimeout(handler, ms === RESTORE_CLAIM_WAIT_MS ? 1 : ms)) as typeof setTimeout);
      mockClaim.mockResolvedValue('busy');
      try {
        await renderReady();
        // the restore asks for the claim RESTORE_CLAIM_TRIES times before it gives up, however slow the machine is
        await waitFor(() => expect(mockClaim).toHaveBeenCalledTimes(RESTORE_CLAIM_TRIES), { timeout: 5000 });
        await waitFor(() => expect(screen.getByRole('heading', { name: WELCOME })).toBeInTheDocument());
      } finally {
        spy.mockRestore();
      }
      expectWelcome();
      expect(screen.queryByText('Your wallet is open in another tab.')).not.toBeInTheDocument();
      expect(mockRestore).not.toHaveBeenCalled();
      expectNoCeremony();
    });

    it('leads to the login of an existing wallet on /wallet with the switch and with Back, without a prompt', async () => {
      const view = await renderReady(READY, INVITE);
      await click('Log in with existing wallet');
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');

      // the router moves on to /wallet: the same screen shows the login card, which waits for Log in
      mockPathname = '/wallet';
      view.rerender(
        <ConnectPasskey
          rootRef={createRef<HTMLDivElement>()}
          invitation
          invite={INVITE}
          wallet={'Passkey' as never}
          isConnect={false}
          onLogin={jest.fn()}
          onCancel={mockOnCancel}
          onSwitch={jest.fn()}
        />,
      );
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
      expectNoCeremony();
      view.unmount();

      mockPathname = '/wallet/new';
      mockNavigate.mockClear();
      await renderReady();
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
      expectNoCeremony();
    });

    // Cancel puts a new screen in the place of this one in one commit (a new key, home.screen.tsx). The entry of /wallet
    // it stands on was reached from /wallet/new, so it is no opening of its own: no prompt opens by itself.
    it('opens no prompt by itself after Cancel of the login the visitor started from /wallet/new', async () => {
      mockCheckPasskeyPlatform.mockResolvedValue(READY);
      mockLogin.mockReturnValue(new Promise(() => undefined));
      mockKey = 'new-entry';
      function StartsOver(): JSX.Element {
        const [run, setRun] = useState(0);
        return (
          <ConnectPasskey
            key={run}
            rootRef={createRef<HTMLDivElement>()}
            wallet={'Passkey' as never}
            isConnect={false}
            onLogin={jest.fn()}
            onCancel={() => setRun((current) => current + 1)}
            onSwitch={jest.fn()}
          />
        );
      }
      const view = render(<StartsOver />);
      await act(async () => undefined);
      await click('Log in with existing wallet');
      mockPathname = '/wallet';
      mockKey = 'login-of-existing';
      view.rerender(<StartsOver />);
      await click('Log in');
      expect(mockLogin).toHaveBeenCalledTimes(1);

      await click('Cancel');
      await act(async () => undefined);
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    it('creates the wallet only from Create wallet and hands it to /wallet once it opened', async () => {
      const opened = session();
      mockRegister.mockResolvedValue(opened);
      await renderReady(READY, INVITE);
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'My new wallet' } });
      expect(mockRegister).not.toHaveBeenCalled();

      await click('Create wallet');

      expect(mockRegister).toHaveBeenCalledWith('My new wallet');
      expect(mockLogin).not.toHaveBeenCalled();
      expect(getOpenPasskey()).toBe(opened);
      // the wallet created here is no wallet "already on this device": no question, it goes to /wallet in place
      expect(screen.queryByText('Your wallet is open on this device')).not.toBeInTheDocument();
      expect(screen.getByTestId('desk')).toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledWith('/wallet', { replace: true });
    });

    it('returns to the welcome step with the chosen name after a dismissed prompt, and Cancel starts it over', async () => {
      const dismissed = new Error('NotAllowedError');
      dismissed.name = 'NotAllowedError';
      mockRegister.mockRejectedValueOnce(dismissed);
      await renderReady();
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'Kept name' } });
      await click('Create wallet');
      expect(screen.getByRole('heading', { name: WELCOME })).toBeInTheDocument();
      expect(screen.getByLabelText('Wallet name')).toHaveValue('Kept name');
      expect(getOpenPasskey()).toBeUndefined();

      mockRegister.mockReturnValueOnce(new Promise(() => undefined));
      await click('Create wallet');
      expect(screen.getByRole('heading', { name: 'Creating your wallet' })).toBeInTheDocument();
      await click('Cancel');
      expect(mockOnCancel).toHaveBeenCalledTimes(1);
    });

    it('returns from the error card of a failed registration to the welcome step', async () => {
      mockRegister.mockRejectedValueOnce(new Error('boom'));
      await renderReady();
      await click('Create wallet');
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' }));
      await act(async () => undefined);
      expectWelcome();
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('keeps the platform checks: a browser without passkeys and an in-app browser with the invitation', async () => {
      const blocked = await renderReady({ available: false });
      expect(screen.getByText('This browser has no passkey support')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create wallet' })).not.toBeInTheDocument();
      blocked.unmount();

      await renderReady({ available: false, reason: 'in-app-browser' }, INVITE);
      expect(screen.queryByRole('button', { name: 'Create wallet' })).not.toBeInTheDocument();
      await click('Open in browser');
      // the page for the other browser carries the invitation, which the address bar may no longer show
      expect(mockOpenInSystemBrowser).toHaveBeenCalledWith(expect.stringContaining('invite=Synthetic+Referrer+01'));
      expectNoCeremony();
    });
  });

  describe('a wallet already on this device', () => {
    it('asks first about a wallet a reload reopened, and opens it on /wallet without a prompt', async () => {
      mockRestore.mockResolvedValue(session());
      await renderReady();

      expect(screen.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeInTheDocument();
      expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
      await click('Open my wallet');

      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
      expect(mockLockWallet).not.toHaveBeenCalled();
      expect(getOpenPasskey()).toBeDefined();
      expectNoCeremony();
    });

    it('leaves the question with Back to DFX at the top left, nothing signed out', async () => {
      const opened = session();
      setOpenPasskey(opened);
      await renderReady();
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back to DFX' }));
      expect(mockNavigate).toHaveBeenCalledWith('/');
      expect(getOpenPasskey()).toBe(opened);
      expect(mockLockWallet).not.toHaveBeenCalled();
      expect(mockDisconnect).not.toHaveBeenCalled();
    });

    it('ends on the welcome step without an error when the DFX logout of the signed-out wallet fails', async () => {
      mockDisconnectFails = true;
      setOpenPasskey(session());
      await renderReady();
      await click('Create a new wallet');
      await click('Sign out and create a new wallet');
      await act(async () => undefined);

      expect(mockLockWallet).toHaveBeenCalledWith('signed-out');
      expect(mockDisconnect).toHaveBeenCalledTimes(1);
      expectWelcome();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('asks about the wallet that is open in this tab already when the visitor arrives', async () => {
      setOpenPasskey(session());
      await renderReady();
      expect(screen.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeInTheDocument();
      expect(mockRestore).not.toHaveBeenCalled();
    });

    it('signs the open wallet out only after the confirmation, then shows the welcome step', async () => {
      const opened = session();
      setOpenPasskey(opened);
      await renderReady();

      await click('Create a new wallet');
      expect(screen.getByTestId('passkey-new-entry-confirm')).toHaveTextContent(
        'It is not deleted: you open it again with its passkey or password, and its 12 recovery words stay under Settings → Export.',
      );
      expect(mockLockWallet).not.toHaveBeenCalled();

      // Cancel and Back return to the question, nothing signed out
      await click('Cancel');
      expect(screen.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeInTheDocument();
      await click('Create a new wallet');
      fireEvent.click(within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeInTheDocument();
      expect(getOpenPasskey()).toBe(opened);
      expect(mockLockWallet).not.toHaveBeenCalled();

      await click('Create a new wallet');
      await click('Sign out and create a new wallet');

      expect(mockLockWallet).toHaveBeenCalledWith('signed-out');
      expect(mockDisconnect).toHaveBeenCalledTimes(1);
      expect(getOpenPasskey()).toBeUndefined();
      expectWelcome();
      expectNoCeremony();
    });

    it.each(['desk', 'import'] as const)(
      'signs nothing out while a payment (%s) is still being sent, and signs out once it is done',
      async (kind) => {
        const opened = session();
        setOpenPasskey(opened);
        const operation = new Promise<unknown>(() => undefined);
        if (kind === 'desk') expect(reserveDeskSend(opened, operation, undefined)).toBe(true);
        else mockImportPaying = true;
        await renderReady();
        await click('Create a new wallet');
        await click('Sign out and create a new wallet');

        expect(screen.getByText(/A payment of this wallet is still being sent/)).toBeInTheDocument();
        expect(mockLockWallet).not.toHaveBeenCalled();
        expect(mockDisconnect).not.toHaveBeenCalled();
        expect(getOpenPasskey()).toBe(opened);

        // the payment ended: the same confirmation signs out now
        if (kind === 'desk') settleDeskSend(opened, operation, undefined);
        else mockImportPaying = false;
        await click('Sign out and create a new wallet');
        expect(mockLockWallet).toHaveBeenCalledWith('signed-out');
        expectWelcome();
      },
    );

    it('asks about the offline view of a kept wallet and signs it out only after the confirmation', async () => {
      mockUnreachable = true;
      mockRestoreDisplay.mockResolvedValue({ display: DISPLAY, entry: 'entry-token', end: 1_765_000_000_000 });
      await renderReady();

      expect(screen.getByRole('heading', { name: 'There is already a wallet on this device' })).toBeInTheDocument();
      expect(screen.queryByTestId('offline-desk')).not.toBeInTheDocument();
      await click('Create a new wallet');
      await click('Sign out and create a new wallet');

      expect(mockForget).toHaveBeenCalledWith('entry-token', 1_765_000_000_000);
      expect(getWalletLockReason()).toBe('signed-out');
      expectWelcome();
      expectNoCeremony();
    });

    it('asks about a password wallet a reload brought back, without its password step first', async () => {
      FeatureFlags.passwordWallet = true;
      mockRestore.mockResolvedValue({ token: 'kept-token', accountId: 'account-1', bitcoinNetwork: 'regtest' });
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: false });
      await renderReady();

      expect(screen.getByRole('heading', { name: 'There is already a wallet on this device' })).toBeInTheDocument();
      expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
      await click('Create a new wallet');
      await click('Sign out and create a new wallet');

      // the kept entry and its session end as with a sign-out; nothing else is removed
      expect(mockForget).toHaveBeenCalledWith(undefined);
      expectWelcome();
      expectNoCeremony();
    });
  });

  it('is the usual login card on /wallet/new while the switch walletNewEntry is off', async () => {
    FeatureFlags.walletNewEntry = false;
    await renderReady();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
  });

  it('keeps /wallet with an invitation as it is: the login card, no prompt, no welcome step and no switch', async () => {
    mockPathname = '/wallet';
    await renderReady(READY, INVITE);
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: WELCOME })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in with existing wallet' })).not.toBeInTheDocument();
    expectNoCeremony();
  });
});
