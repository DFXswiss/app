// The e-mail steps inside the login screen of /wallet (wallet-api feature emailPasswordLogin, with the app's passwordWallet): where they are
// offered, the sign-in and the registration, their failures, the lock of an e-mail account, another tab, a reload that
// reopens an e-mail account, and both positions of wallet-api's feature as its config answers it.
const mockNavigate = jest.fn();
const mockCheckPasskeyPlatform = jest.fn();
const mockLogin = jest.fn();
const mockEmailLogin = jest.fn();
const mockEmailRegister = jest.fn();
const mockSeedState = jest.fn();
const mockUnlockFromDevice = jest.fn();
const mockWalletConfig = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

// A wallet page whose login card waits for a click; /wallet itself starts the passkey sign-in by itself (its own case).
let mockPathname = '/wallet/receive';
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({}),
  useLocation: () => ({ pathname: mockPathname, search: '', state: null }),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  openInSystemBrowser: jest.fn(),
  PASSWORD_MIN_LENGTH: 10,
  // The package's address rule (normalizeEmail of DFXswiss/packages#356), as the installed release will have it.
  normalizeEmail: (email: unknown) => {
    const normalized = typeof email === 'string' ? email.normalize('NFC').trim().toLowerCase() : '';
    if (
      [...normalized].length > 254 ||
      /[\s\p{Cc}]/u.test(normalized) ||
      !/^[^@]+@[^@.]+(\.[^@.]+)+$/u.test(normalized)
    ) {
      throw Object.assign(new Error('Enter a valid e-mail address'), { code: 'invalid-email' });
    }
    return normalized;
  },
  checkNewPassword: (password: string) => {
    if (password.length < 10) throw Object.assign(new Error('weak'), { code: 'weak-password' });
  },
}));

jest.mock('../components/home/wallet/wallet-client', () => ({
  PASSWORD_DEVICE_UNLOCK_DAYS: 7,
  createWalletClient: () => ({
    login: () => mockLogin(),
    emailLogin: (...args: unknown[]) => mockEmailLogin(...args),
    emailRegister: (...args: unknown[]) => mockEmailRegister(...args),
    seedState: (...args: unknown[]) => mockSeedState(...args),
    unlockFromDevice: (...args: unknown[]) => mockUnlockFromDevice(...args),
    walletConfig: () => mockWalletConfig(),
    cancelCeremony: () => undefined,
  }),
}));

const mockClaim = jest.fn();
const mockRelease = jest.fn();
const mockTakeOver = jest.fn();
const mockHoldsTab = jest.fn();
const mockEndSession = jest.fn();
jest.mock('../components/home/wallet/passkey-guard', () => ({
  WALLET_IDLE_MINUTES: 15,
  installWalletGuards: () => undefined,
  claimWalletTab: () => mockClaim(),
  releaseWalletTab: () => mockRelease(),
  takeOverWalletTab: () => mockTakeOver(),
  holdsWalletTab: () => mockHoldsTab() !== false,
  endWalletSession: (session: unknown) => mockEndSession(session),
}));

const mockRestore = jest.fn();
const mockEndReload = jest.fn();
jest.mock('../components/home/wallet/passkey-reload', () => ({
  RESTORE_CHECK_MS: 8000,
  restoreOpenPasskey: () => mockRestore(),
  reloadRemovals: () => 0,
  restoreWasUnreachable: () => false,
  restoreWalletDisplay: () => Promise.resolve(undefined),
  sweepDisplay: () => Promise.resolve(),
  // Switch walletPasskeyOnOpen (passkey-reload.test.ts covers the entry and its marker).
  endReloadOfDocument: (ran: boolean) => {
    mockEndReload(ran);
    return Promise.resolve();
  },
  forgetOpenPasskey: () => Promise.resolve(),
  forgetRestoredEntry: () => Promise.resolve(),
}));

jest.mock('../components/home/wallet/passkey-desk', () => ({
  __esModule: true,
  PasskeyOfflineDesk: () => <div data-testid="offline-desk" />,
  default: () => <div data-testid="desk" />,
}));

// The live updates of the open wallet (passkey-live.test.tsx covers them).
jest.mock('../components/home/wallet/passkey-live', () => ({ usePasskeyLiveUpdates: () => undefined }));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, type RefObject } from 'react';
import ConnectPasskey from '../components/home/wallet/connect-passkey';
import { lastEmailAccountOfTab, rememberEmailAccount } from '../components/home/wallet/passkey-email';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { setWalletLockReason } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { FeatureFlags } from '../config/feature-flags';

const flags = { ...FeatureFlags };
const READY = { available: true, prf: 'yes' };
const PASSWORD = 'correct horse battery';
const ADDRESS = 'person@example.com';

function emailSession(address: string | undefined = ADDRESS): OpenPasskey & { keys: { wipe: jest.Mock } } {
  return {
    token: 'email-token',
    accountId: 'account-1',
    bitcoinNetwork: 'regtest',
    keys: { wipe: jest.fn() } as never,
    email: { address },
  } as OpenPasskey & { keys: { wipe: jest.Mock } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderReady(report: unknown = READY) {
  mockCheckPasskeyPlatform.mockResolvedValue(report);
  const view = render(
    <ConnectPasskey
      rootRef={createRef<HTMLDivElement>()}
      scrollRef={createRef<HTMLDivElement>()}
      wallet={'Passkey' as never}
      isConnect={false}
      onLogin={jest.fn()}
      onCancel={jest.fn()}
      onSwitch={jest.fn()}
    />,
  );
  await act(async () => undefined);
  return view;
}

// The passkey sign-in of /login/passkey (loginReturn of ConnectPasskey).
async function renderAutoLogin(report: unknown = READY) {
  mockPathname = '/login/passkey';
  mockCheckPasskeyPlatform.mockResolvedValue(report);
  const view = render(
    <ConnectPasskey
      rootRef={createRef<HTMLDivElement>()}
      scrollRef={createRef<HTMLDivElement>()}
      wallet={'Passkey' as never}
      isConnect={false}
      loginReturn={() => '/partner/onboarding-fee'}
      onLogin={jest.fn()}
      onCancel={jest.fn()}
      onSwitch={jest.fn()}
    />,
  );
  await act(async () => undefined);
  return view;
}

async function click(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

// The welcome step of a new passkey wallet: a dismissed passkey prompt shows the choice, whose "Create a new wallet"
// opens it.
async function toWelcome(): Promise<void> {
  mockLogin.mockRejectedValue(Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' }));
  await click('Log in');
  await click('Create a new wallet');
  expect(screen.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeInTheDocument();
}

async function logIn(address = ADDRESS, password = PASSWORD): Promise<void> {
  type('E-mail address', address);
  type('Password', password);
  await click('Log in');
}

describe('ConnectPasskey with the e-mail sign-in', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPathname = '/wallet/receive';
    // The passkey on every opening (walletPasskeyOnOpen) is switched on only by the cases of that switch below.
    Object.assign(FeatureFlags, flags, {
      passwordWallet: true,
      walletReload: false,
      walletPasskeyOnOpen: false,
    });
    // wallet-api offers the e-mail account (`features.emailPasswordLogin` of GET /v1/wallet/config).
    resetWalletFeatures();
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    rememberEmailAccount(undefined);
    mockClaim.mockResolvedValue('acquired');
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
  });

  // /login/passkey (loginReturn): the passkey prompt opens at once only where the passkey login card itself would show,
  // never over the e-mail step of an e-mail account of this tab.
  describe('the passkey prompt of /login/passkey (loginReturn)', () => {
    it('opens no prompt after "Use a passkey instead" where this browser has no passkeys', async () => {
      rememberEmailAccount({ address: ADDRESS });
      await renderAutoLogin({ available: false, prf: 'no' });
      await click('Use a passkey instead');
      await act(async () => undefined);
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('opens the passkey prompt at once while the e-mail sign-in is offered but no e-mail account of this tab waits', async () => {
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderAutoLogin();
      await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    });

    it('opens no passkey prompt over the e-mail step of an e-mail account of this tab', async () => {
      rememberEmailAccount({ address: ADDRESS });
      await renderAutoLogin();
      expect(await screen.findByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('opens the passkey prompt once the person leaves that e-mail step for the passkey', async () => {
      rememberEmailAccount({ address: ADDRESS });
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderAutoLogin();
      await screen.findByRole('heading', { name: 'Log in with e-mail and password' });
      expect(mockLogin).not.toHaveBeenCalled();
      await click('Use a passkey instead');
      await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    });

    // The password step of an e-mail account a reload reopened: its passkey action leaves the e-mail step out as well.
    describe('from the password step of a kept e-mail account', () => {
      beforeEach(() => {
        FeatureFlags.walletReload = true;
        rememberEmailAccount({ address: ADDRESS });
        mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest', email: {} });
        mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockResolvedValue(undefined);
        mockLogin.mockReturnValue(new Promise(() => undefined));
      });

      it('opens the passkey prompt with "Use a passkey instead"', async () => {
        await renderAutoLogin();
        expect(await screen.findByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
        expect(mockLogin).not.toHaveBeenCalled();
        await click('Use a passkey instead');
        await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('heading', { name: 'Log in with e-mail and password' })).not.toBeInTheDocument();
      });

      it('shows the passkey login without a prompt where the page has no loginReturn', async () => {
        mockPathname = '/login';
        await renderReady();
        expect(await screen.findByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
        await click('Use a passkey instead');
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Log in with e-mail and password' })).not.toBeInTheDocument();
        expect(mockLogin).not.toHaveBeenCalled();
      });
    });
  });

  describe('switch on', () => {
    // The way back of the wallet page at the top left has only its label.
    const buttonNames = () =>
      screen.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'));

    it('offers Log in and the e-mail sign-in on the login card, without a passkey prompt', async () => {
      await renderReady();
      expect(buttonNames()).toEqual(['Back to DFX', 'Log in', 'Use e-mail and password']);
      expect(mockLogin).not.toHaveBeenCalled();
    });

    // /wallet opened directly: its prompt opens by itself, and the login card with the e-mail sign-in never shows, so the
    // choice after the dismissed prompt offers it.
    it('offers the e-mail sign-in on the choice after the prompt /wallet opened by itself', async () => {
      mockPathname = '/wallet';
      mockLogin.mockRejectedValue(Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' }));
      await renderReady();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(buttonNames()).toEqual([
        'Back to DFX',
        'Log in with existing wallet',
        'Create a new wallet',
        'Use e-mail and password',
      ]);
      await click('Use e-mail and password');
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      // leaving it for the passkey returns to the choice, with no second prompt
      await click('Use a passkey instead');
      expect(screen.getByRole('button', { name: 'Log in with existing wallet' })).toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    // A browser that names WebAuthn but cannot run it (no authenticator): the platform check reports passkeys, and only the
    // request answers NotSupportedError, at once and with nothing shown.
    it('offers the e-mail sign-in on the choice when the browser turns out to have no passkey support', async () => {
      mockPathname = '/wallet';
      mockLogin.mockRejectedValue(Object.assign(new Error('not supported'), { name: 'NotSupportedError' }));
      await renderReady();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('This browser has no passkey support')).not.toBeInTheDocument();
      expect(buttonNames()).toEqual([
        'Back to DFX',
        'Log in with existing wallet',
        'Create a new wallet',
        'Use e-mail and password',
      ]);
      await click('Use e-mail and password');
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    it.each(['no-webauthn', 'no-prf'])(
      'starts no passkey prompt and offers the e-mail sign-in in a browser the platform check refuses (%s)',
      async (reason) => {
        mockPathname = '/wallet';
        const opened = emailSession();
        mockEmailLogin.mockResolvedValue(opened);
        await renderReady({ available: false, reason, prf: 'unknown' });
        expect(screen.getByText('This browser has no passkey support')).toBeInTheDocument();
        expect(buttonNames()).toEqual(['Back to DFX', 'Use e-mail and password']);
        await click('Use e-mail and password');
        await logIn();
        expect(getOpenPasskey()).toBe(opened);
        expect(mockLogin).not.toHaveBeenCalled();
      },
    );

    it('offers no e-mail sign-in in a frame of another site or on a host that is not the passkey host', async () => {
      mockPathname = '/wallet';
      const framed = await renderReady({ available: false, reason: 'embedded', prf: 'unknown' });
      expect(buttonNames()).toEqual(['Back to DFX']);
      framed.unmount();
      await renderReady({ available: false, reason: 'wrong-origin', prf: 'unknown' });
      expect(buttonNames()).toEqual(['Back to DFX']);
    });

    it('offers the e-mail sign-in beside the passkey login and opens the wallet with it', async () => {
      const opened = emailSession();
      const answer = deferred<OpenPasskey>();
      mockEmailLogin.mockReturnValue(answer.promise);
      await renderReady();
      await click('Use e-mail and password');
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      await logIn(` ${ADDRESS} `);
      expect(mockClaim).toHaveBeenCalled();
      expect(mockEmailLogin).toHaveBeenCalledWith(ADDRESS, PASSWORD, true);
      // Argon2id runs: the step stays with its busy line.
      expect(screen.getByRole('status')).toHaveTextContent('Checking your password');
      await act(async () => answer.resolve(opened));
      expect(screen.getByTestId('desk')).toBeInTheDocument();
      expect(getOpenPasskey()).toBe(opened);
      expect(mockRelease).toHaveBeenCalled();
      expect(lastEmailAccountOfTab()).toEqual({ address: ADDRESS });
      expect(mockLogin).not.toHaveBeenCalled();
    });

    // The glass design logs in on a sheet; behind it stands the card it was opened from.
    describe('in the glass design', () => {
      const renderGlass = async () => {
        mockCheckPasskeyPlatform.mockResolvedValue(READY);
        render(
          <GlassDesignContext.Provider value={createRef<Set<string>>() as RefObject<Set<string>>}>
            <ConnectPasskey
              rootRef={createRef<HTMLDivElement>()}
              scrollRef={createRef<HTMLDivElement>()}
              wallet={'Passkey' as never}
              isConnect={false}
              onLogin={jest.fn()}
              onCancel={jest.fn()}
              onSwitch={jest.fn()}
            />
          </GlassDesignContext.Provider>,
        );
        await act(async () => undefined);
      };
      const sheet = () => screen.queryByRole('dialog', { name: 'Log in with e-mail and password' });

      it('opens the login sheet over the login card, and Close leads back to that card', async () => {
        await renderGlass();
        // A click with a pointer or a key focuses the button in a browser; fireEvent does not.
        const entry = screen.getByRole('button', { name: 'Use e-mail and password' });
        entry.focus();
        await click('Use e-mail and password');
        expect(sheet()).toBeInTheDocument();
        expect(screen.getByLabelText('E-mail address')).toHaveFocus();
        expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
        await click('Close');
        expect(sheet()).not.toBeInTheDocument();
        expect(screen.getByTestId('passkey-login-card')).toBeInTheDocument();
        // The card stayed mounted behind the sheet, so its button has the focus again.
        expect(entry).toHaveFocus();
        expect(mockLogin).not.toHaveBeenCalled();
      });

      it('opens the login sheet over the choice after a dismissed prompt', async () => {
        mockPathname = '/wallet';
        mockLogin.mockRejectedValue(Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' }));
        await renderGlass();
        const entry = screen.getByRole('button', { name: 'Use e-mail and password' });
        entry.focus();
        await click('Use e-mail and password');
        expect(sheet()).toBeInTheDocument();
        expect(screen.getByTestId('passkey-choice-card')).toBeInTheDocument();
        await click('Close');
        expect(sheet()).not.toBeInTheDocument();
        expect(entry).toHaveFocus();
        expect(mockLogin).toHaveBeenCalledTimes(1);
      });

      it('names the reason of a lock once, on the sheet', async () => {
        rememberEmailAccount({ address: ADDRESS });
        setWalletLockReason('idle');
        await renderGlass();
        expect(sheet()).toBeInTheDocument();
        expect(screen.getAllByTestId('passkey-login-notice')).toHaveLength(1);
        expect(sheet()).toContainElement(screen.getByTestId('passkey-login-notice'));
      });
    });

    it('sends nothing for an address or password the step refuses', async () => {
      await renderReady();
      await click('Use e-mail and password');
      await logIn('not an address', '');
      expect(mockEmailLogin).not.toHaveBeenCalled();
      expect(mockClaim).not.toHaveBeenCalled();
    });

    it.each([
      [{ statusCode: 401, code: 'EmailLoginFailed' }, 'The e-mail address or the password is not correct.'],
      [
        { statusCode: 429, code: 'EmailLoginRateLimited', retryAfter: 300 },
        'Too many attempts. Please try again in 5 minutes.',
      ],
      [
        { statusCode: 403, code: 'WalletFeatureDisabled' },
        'Signing in with e-mail and password is not available right now. Please try again later.',
      ],
      [
        { statusCode: 0 },
        'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
      ],
    ])('stays on the step and says why (%j)', async (error, text) => {
      mockEmailLogin.mockRejectedValue(error);
      await renderReady();
      await click('Use e-mail and password');
      await logIn();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.getByLabelText('Password')).toHaveValue('');
      expect(screen.getByLabelText('E-mail address')).toHaveValue(ADDRESS);
      expect(getOpenPasskey()).toBeUndefined();
    });

    it('creates a wallet on the create step, with the address carried over and without "keep unlocked"', async () => {
      const opened = emailSession();
      mockEmailRegister.mockResolvedValue(opened);
      await renderReady();
      await click('Use e-mail and password');
      type('E-mail address', ADDRESS);
      await click('Create a new wallet');
      expect(screen.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByLabelText('E-mail address')).toHaveValue(ADDRESS);
      expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toMatch(
        /^DFX Web Wallet \d{4}-\d{2}-\d{2}/,
      );
      type('Password', PASSWORD);
      type('Confirm password', PASSWORD);
      type('Wallet name', 'Savings');
      fireEvent.click(screen.getByLabelText('Keep the wallet unlocked on this device for 7 days.'));
      await click('Create wallet');
      expect(mockEmailRegister).toHaveBeenCalledWith(ADDRESS, PASSWORD, 'Savings', false);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    it('says that an address has a wallet and leads to the login with it', async () => {
      mockEmailRegister.mockRejectedValue({ statusCode: 409, code: 'EmailTaken' });
      await renderReady();
      await click('Use e-mail and password');
      await click('Create a new wallet');
      type('E-mail address', ADDRESS);
      type('Password', PASSWORD);
      type('Confirm password', PASSWORD);
      await click('Create wallet');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'There is already a wallet with this e-mail address. Log in instead.',
      );
      expect(screen.getByLabelText('Wallet name')).toBeInTheDocument();
      await click('I already have a wallet with this e-mail address');
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByLabelText('E-mail address')).toHaveValue(ADDRESS);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('offers the e-mail account on the welcome step, with the name chosen there', async () => {
      await renderReady();
      await toWelcome();
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'Holiday' } });
      await click('Use e-mail and password instead');
      expect(screen.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByLabelText('Wallet name')).toHaveValue('Holiday');
    });

    it('starts the create step with the default name when the welcome step has none', async () => {
      await renderReady();
      await toWelcome();
      fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: '' } });
      await click('Use e-mail and password instead');
      expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toMatch(/^DFX Web Wallet /);
    });

    it('goes back to the passkey login', async () => {
      await renderReady();
      await click('Use e-mail and password');
      await click('Use a passkey instead');
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    });

    it('gives a running sign-in up: its late session is wiped and ended, nothing opens', async () => {
      const opened = emailSession();
      const answer = deferred<OpenPasskey>();
      mockEmailLogin.mockReturnValue(answer.promise);
      await renderReady();
      await click('Use e-mail and password');
      await logIn();
      await click('Use a passkey instead');
      await act(async () => answer.resolve(opened));
      expect(opened.keys.wipe).toHaveBeenCalled();
      expect(mockEndSession).toHaveBeenCalledWith(opened);
      expect(getOpenPasskey()).toBeUndefined();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    });

    it('shows a failure of a given-up sign-in nowhere', async () => {
      const answer = deferred<OpenPasskey>();
      mockEmailLogin.mockReturnValue(answer.promise);
      await renderReady();
      await click('Use e-mail and password');
      await logIn();
      await click('Use a passkey instead');
      await act(async () => answer.reject({ statusCode: 401, code: 'EmailLoginFailed' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
    });

    it('shows the other-tab view when another tab holds the wallet, and the step again on Use here', async () => {
      mockClaim.mockResolvedValue('busy');
      await renderReady();
      await click('Use e-mail and password');
      await logIn();
      expect(mockEmailLogin).not.toHaveBeenCalled();
      expect(screen.getByText('Your wallet is open in another tab.')).toBeInTheDocument();
      await click('Use here');
      expect(mockTakeOver).toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
    });

    it('drops a session when another tab took the wallet over during the sign-in', async () => {
      const opened = emailSession();
      mockEmailLogin.mockResolvedValue(opened);
      mockHoldsTab.mockReturnValue(false);
      await renderReady();
      await click('Use e-mail and password');
      await logIn();
      expect(getOpenPasskey()).toBeUndefined();
      expect(mockEndSession).toHaveBeenCalledWith(opened);
      expect(screen.getByText('Your wallet is open in another tab.')).toBeInTheDocument();
    });

    describe('the lock of an e-mail account', () => {
      it.each([
        ['idle', 'Your wallet was locked after 15 minutes without activity.'],
        ['other-tab', 'Your wallet was opened in another tab.'],
        ['signed-out', 'You signed out of your wallet.'],
      ] as const)('shows the e-mail step with the address (%s)', async (reason, text) => {
        mockEmailLogin.mockResolvedValue(emailSession());
        await renderReady();
        await act(async () => setOpenPasskey(emailSession()));
        await act(async () => {
          setWalletLockReason(reason);
          setOpenPasskey(undefined);
        });
        expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent(text);
        expect(screen.getByLabelText('E-mail address')).toHaveValue(ADDRESS);
        type('Password', PASSWORD);
        await click('Log in');
        expect(mockEmailLogin).toHaveBeenCalledWith(ADDRESS, PASSWORD, true);
        expect(screen.getByTestId('desk')).toBeInTheDocument();
      });

      it('shows the e-mail step without an address for an account a reload reopened', async () => {
        rememberEmailAccount({});
        setWalletLockReason('idle');
        await renderReady();
        expect(screen.getByLabelText('E-mail address')).toHaveValue('');
      });

      it('keeps the lock reason after a failed try and shows the passkey login when the person chooses it', async () => {
        rememberEmailAccount({ address: ADDRESS });
        setWalletLockReason('idle');
        mockEmailLogin.mockRejectedValue({ statusCode: 401, code: 'EmailLoginFailed' });
        await renderReady();
        type('Password', 'wrong password');
        await click('Log in');
        expect(screen.getByRole('alert')).toHaveTextContent('The e-mail address or the password is not correct.');
        await click('Use a passkey instead');
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
        expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('locked after 15 minutes');
        // A new lock shows the e-mail step again.
        await act(async () => setWalletLockReason('other-tab'));
        expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      });

      it('shows the passkey login after the lock of a passkey account', async () => {
        await renderReady();
        await act(async () => setOpenPasskey({ ...emailSession(), email: undefined }));
        await act(async () => {
          setWalletLockReason('idle');
          setOpenPasskey(undefined);
        });
        expect(lastEmailAccountOfTab()).toBeUndefined();
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      });
    });

    // Switch walletPasskeyOnOpen (DFXswiss/app#2033): every opening asks for the passkey again, and a page that goes into
    // the back/forward cache is locked without a sentence. An e-mail account has no passkey (owner decision of
    // 2026-12-15): it opens again through its e-mail login step, never through a passkey ceremony.
    describe('the passkey on every opening', () => {
      function intoBackForwardCache(): void {
        const event = new Event('pagehide');
        Object.defineProperty(event, 'persisted', { value: true });
        window.dispatchEvent(event);
      }

      beforeEach(() => {
        FeatureFlags.walletPasskeyOnOpen = true;
      });

      it('opens an e-mail account kept unlocked only through its e-mail login after an opening', async () => {
        FeatureFlags.walletReload = true;
        // The opening removed the kept entry (passkey-reload.ts): the restore finds nothing to open.
        mockRestore.mockResolvedValue(undefined);
        mockEmailLogin.mockResolvedValue(emailSession());
        await renderReady();
        await waitFor(() => expect(mockRestore).toHaveBeenCalled());
        expect(screen.getByRole('button', { name: 'Use e-mail and password' })).toBeInTheDocument();
        // The data key the device kept opens nothing by itself, and no passkey ceremony starts.
        expect(mockSeedState).not.toHaveBeenCalled();
        expect(mockUnlockFromDevice).not.toHaveBeenCalled();
        expect(mockLogin).not.toHaveBeenCalled();
        expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
        await click('Use e-mail and password');
        await logIn();
        expect(mockEmailLogin).toHaveBeenCalledWith(ADDRESS, PASSWORD, true);
        expect(screen.getByTestId('desk')).toBeInTheDocument();
        expect(mockLogin).not.toHaveBeenCalled();
      });

      it('shows the e-mail step after the lock of an open e-mail account without a sentence', async () => {
        await renderReady();
        await act(async () => setOpenPasskey(emailSession()));
        // The lock of the back/forward cache (passkey-guard.ts lockForBackForwardCache): no reason.
        await act(async () => setOpenPasskey(undefined));
        expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
        expect(screen.getByLabelText('E-mail address')).toHaveValue(ADDRESS);
        expect(screen.queryByTestId('passkey-login-notice')).not.toBeInTheDocument();
        expect(mockLogin).not.toHaveBeenCalled();
      });

      it('shows the passkey login after the same lock of a passkey account', async () => {
        await renderReady();
        await act(async () => setOpenPasskey({ ...emailSession(), email: undefined }));
        await act(async () => setOpenPasskey(undefined));
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Log in with e-mail and password' })).not.toBeInTheDocument();
      });

      it('leaves the password step of a reopened e-mail account for its e-mail login step', async () => {
        FeatureFlags.walletReload = true;
        mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest', email: {} });
        mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockResolvedValue(undefined);
        await renderReady();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument());
        await act(async () => intoBackForwardCache());
        expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
        // The reload kept no address: it is asked for.
        expect(screen.getByLabelText('E-mail address')).toHaveValue('');
        expect(lastEmailAccountOfTab()).toEqual({ address: undefined });
        expect(mockLogin).not.toHaveBeenCalled();
      });

      it('leaves the password step of a reopened passkey account for the passkey login', async () => {
        FeatureFlags.walletReload = true;
        mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest' });
        mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockResolvedValue(undefined);
        await renderReady();
        await waitFor(() => expect(screen.getByText('Enter the password of this wallet.')).toBeInTheDocument());
        await act(async () => intoBackForwardCache());
        expect(lastEmailAccountOfTab()).toBeUndefined();
        expect(screen.getByText('Log in with your passkey')).toBeInTheDocument();
      });

      it('changes nothing when the page leaves without the back/forward cache', async () => {
        FeatureFlags.walletReload = true;
        mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest', email: {} });
        mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
        mockUnlockFromDevice.mockResolvedValue(undefined);
        await renderReady();
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument());
        await act(async () => {
          window.dispatchEvent(new Event('pagehide'));
        });
        expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
        expect(lastEmailAccountOfTab()).toBeUndefined();
      });
    });

    it('asks a reopened e-mail account for its password with sentences that name no passkey', async () => {
      FeatureFlags.walletReload = true;
      mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest', email: {} });
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      mockUnlockFromDevice.mockResolvedValue(undefined);
      await renderReady();
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument());
      expect(screen.getByText('Enter the password of your e-mail wallet.')).toBeInTheDocument();
      expect(screen.getByText('Keep the wallet unlocked on this device for 7 days.')).toBeInTheDocument();
    });

    // The password step of a kept e-mail account on /login/passkey: its other login asks for the passkey at once, past
    // the e-mail step.
    it('opens the passkey prompt from the password step of a reopened e-mail account on /login/passkey', async () => {
      FeatureFlags.walletReload = true;
      mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest', email: {} });
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      mockUnlockFromDevice.mockResolvedValue(undefined);
      mockLogin.mockReturnValue(new Promise(() => undefined));
      await renderAutoLogin();
      expect(await screen.findByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();
      await click('Use a passkey instead');
      await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
      expect(screen.queryByLabelText('E-mail address')).not.toBeInTheDocument();
    });
  });

  describe('wallet-api does not offer it', () => {
    it.each([
      [
        'its config names the feature off',
        () => mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: false } }),
      ],
      [
        'its config lacks the feature',
        () =>
          mockWalletConfig.mockResolvedValue({
            networks: {
              Bitcoin: true,
              BitcoinMutinynet: true,
              BitcoinTestnet4: true,
              BitcoinRegtest: true,
              Spark: true,
              Lightning: true,
              Ethereum: true,
              Waystone: true,
            },
            families: {},
          }),
      ],
      ['its config fails', () => mockWalletConfig.mockRejectedValue(new Error('network'))],
      ['the app has its password wallet off', () => (FeatureFlags.passwordWallet = false)],
    ] as const)('offers no e-mail sign-in while %s and sends nothing', async (_reason, arrange) => {
      arrange();
      await renderReady();
      expect(screen.queryByRole('button', { name: 'Use e-mail and password' })).not.toBeInTheDocument();
      await toWelcome();
      expect(screen.queryByRole('button', { name: 'Use e-mail and password instead' })).not.toBeInTheDocument();
      expect(mockEmailLogin).not.toHaveBeenCalled();
      expect(mockEmailRegister).not.toHaveBeenCalled();
    });

    it('shows nothing of it before the config is in, and the entry once it is', async () => {
      let answer!: (config: unknown) => void;
      mockWalletConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      await renderReady();
      expect(screen.queryByRole('button', { name: 'Use e-mail and password' })).not.toBeInTheDocument();
      await act(async () => answer({ features: { emailPasswordLogin: true } }));
      expect(screen.getByRole('button', { name: 'Use e-mail and password' })).toBeInTheDocument();
    });

    it('shows the passkey login after the lock of an e-mail account', async () => {
      rememberEmailAccount({ address: ADDRESS });
      mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: false } });
      setWalletLockReason('idle');
      await renderReady();
      expect(screen.queryByLabelText('E-mail address')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    });

    it('names a reopened password wallet as before', async () => {
      mockWalletConfig.mockResolvedValue({ features: {} });
      FeatureFlags.walletReload = true;
      mockRestore.mockResolvedValue({ token: 'kept', accountId: 'account-1', bitcoinNetwork: 'regtest' });
      mockSeedState.mockResolvedValue({ seedProtection: 'password', walletSeed: { id: 'seed' } });
      mockUnlockFromDevice.mockResolvedValue(undefined);
      await renderReady();
      await waitFor(() => expect(screen.getByText('Enter the password of this wallet.')).toBeInTheDocument());
    });
  });
});
