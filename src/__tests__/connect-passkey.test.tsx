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

let mockFramed = false;
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: mockFramed }),
}));

let mockParams: { txid?: string } = {};
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => mockParams,
}));

jest.mock('../components/home/wallet/passkey-tx-detail', () => ({
  __esModule: true,
  default: ({ txid, onBack }: { txid: string; onBack: () => void }) => (
    <div data-testid="tx-detail">
      {txid}
      <button type="button" onClick={onBack}>
        tx-back
      </button>
    </div>
  ),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  openInSystemBrowser: (...args: unknown[]) => mockOpenInSystemBrowser(...args),
}));

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ login: () => mockLogin(), register: (name: string) => mockRegister(name) }),
}));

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

jest.mock('../components/home/wallet/passkey-desk', () => ({
  __esModule: true,
  default: (props: {
    onHome: () => void;
    onCancel: () => void;
    onRevoked: () => void;
    balance?: unknown;
    history?: unknown;
    assets?: unknown;
    receiveError?: unknown;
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
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import ConnectPasskey from '../components/home/wallet/connect-passkey';
import {
  PASSKEY_GENERIC_ERROR,
  passkeyDismissed,
  passkeyMessage,
  passkeyOsTooOld,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeySeedMismatch,
  passkeyShowIosHint,
  passkeyUnknownCredential,
  walletEnvForHost,
} from '../components/home/wallet/passkey-host';
import { getWalletLockReason, setWalletLockReason } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { appOrigin } from '../util/app-origin';

const READY = { available: true, prf: 'yes' };
const GENERIC = 'Something went wrong. Please try again.';
const PRF = 'This passkey cannot hold a wallet on this device.';
const SEED_MISMATCH = 'This passkey does not match the addresses of this account. The wallet was not opened.';
const DID_NOT_UNLOCK = 'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';
const NAME_REJECTED = 'This wallet name cannot be used. Please choose another name.';

function keys() {
  return { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };
}

function session(ring = keys()): OpenPasskey {
  return { token: 'wallet-token', credentialId: 'cred', keys: ring, bitcoinNetwork: 'regtest' };
}

function namedError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

function renderPasskey() {
  return render(
    <ConnectPasskey
      rootRef={createRef<HTMLDivElement>()}
      wallet={'Passkey' as never}
      isConnect={false}
      onLogin={mockOnLogin}
      onCancel={mockOnCancel}
      onSwitch={mockOnSwitch}
    />,
  );
}

async function renderReady(report: unknown = READY) {
  mockCheckPasskeyPlatform.mockResolvedValue(report);
  const view = renderPasskey();
  await act(async () => undefined);
  return view;
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

// "Open a new account" opens the welcome step; its button starts the passkey ceremony.
async function createWallet(): Promise<void> {
  await click('Open a new account');
  expect(screen.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeInTheDocument();
  await click('Create wallet');
}

const DEFAULT_NAME = /^DFX Wallet \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

describe('ConnectPasskey', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockFramed = false;
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    mockClaim.mockResolvedValue('acquired');
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
  });

  describe('lock, sign-out and one tab (M-07)', () => {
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
      expect(screen.getByRole('status')).toHaveTextContent('Your wallet is open in another tab.');
      await click('Use here');
      expect(mockTakeOver).toHaveBeenCalledTimes(1);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockRelease).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });

    it('leaves the wallet to the other tab with Close', async () => {
      mockClaim.mockResolvedValueOnce('busy');
      await renderReady();
      await click('Log in');
      await click('Close');
      expect(mockOnCancel).toHaveBeenCalledTimes(1);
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
      expect(screen.getByRole('status')).toHaveTextContent('Your wallet is open in another tab.');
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

    it.each([
      ['idle', 'Your wallet was locked after 15 minutes without activity.', 'Unlock'],
      ['other-tab', 'Your wallet was opened in another tab.', 'Unlock'],
      ['signed-out', 'You signed out of your wallet.', 'Log in'],
    ] as const)('says why the wallet is closed (%s) and logs in again', async (reason, text, button) => {
      setWalletLockReason(reason);
      mockLogin.mockResolvedValue(session());
      await renderReady();
      expect(screen.getByRole('status')).toHaveTextContent(text);
      await click(button);
      expect(getWalletLockReason()).toBeUndefined();
      expect(screen.getByTestId('desk')).toBeInTheDocument();
    });
  });

  describe('embedded in another site (a frame or the widget)', () => {
    function expectOnlyFrameNote(): void {
      const link = screen.getByRole('link', { name: 'Open in its own tab' });
      expect(link).toHaveAttribute('href', `${appOrigin()}/wallet`);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener');
      expect(
        screen.getByText(
          'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    }

    beforeEach(() => {
      mockFramed = true;
    });

    it('runs no platform check and offers no ceremony, only the link to its own tab', async () => {
      mockCheckPasskeyPlatform.mockResolvedValue(READY);
      renderPasskey();
      await act(async () => undefined);
      expectOnlyFrameNote();
      expect(mockCheckPasskeyPlatform).not.toHaveBeenCalled();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockRegister).not.toHaveBeenCalled();
    });

    it('shows neither the desk nor a transaction for an open passkey', async () => {
      setOpenPasskey(session());
      renderPasskey();
      await act(async () => undefined);
      expectOnlyFrameNote();
      expect(mockDeskProps).not.toHaveBeenCalled();
      expect(mockClaim).not.toHaveBeenCalled();

      mockParams = { txid: 'abc' };
      renderPasskey();
      await act(async () => undefined);
      expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    });
  });

  it('unlocks on a transaction URL and then shows that transaction, with a way back to the wallet', async () => {
    mockParams = { txid: 'abc' };
    const opened = session();
    mockLogin.mockResolvedValue(opened);
    await renderReady();
    expect(screen.getByText('Log in with your device')).toBeInTheDocument();
    expect(screen.queryByTestId('tx-detail')).not.toBeInTheDocument();
    await click('Log in');
    expect(screen.getByTestId('tx-detail')).toHaveTextContent('abc');
    expect(screen.queryByTestId('desk')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'tx-back' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
  });

  it('shows preparing with Close while the platform check is open', () => {
    renderPasskey();
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockCheckPasskeyPlatform).toHaveBeenCalledWith('loc');
  });

  it('ignores a platform report that arrives after unmount', async () => {
    let resolve: (report: unknown) => void = () => undefined;
    mockCheckPasskeyPlatform.mockReturnValue(new Promise((next) => (resolve = next)));
    const view = renderPasskey();
    view.unmount();
    await act(async () => resolve(READY));
    expect(screen.queryByText('Log in with your device')).not.toBeInTheDocument();
  });

  it('shows the platform block', async () => {
    await renderReady({ available: false, reason: 'no-webauthn', prf: 'unknown' });
    expect(screen.getByText('This browser has no passkey support')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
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
      await click('Copied');
      act(() => jest.advanceTimersByTime(1200));
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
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
      second.unmount();

      setClipboard({});
      setExec(() => {
        throw new Error('exec failed');
      });
      await renderReady(IN_APP);
      await click('Copy link');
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
    expect(screen.getByText('Log in with your device')).toBeInTheDocument();
    await click('Log in');
    expect(getOpenPasskey()).toBe(opened);
    expect(screen.getByTestId('desk')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'desk-home' }));
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('passes handbook fixtures to the desk outside production only', async () => {
    window.__dfxHandbookPasskeyBalance = { chf: 1, eur: 2 };
    try {
      setOpenPasskey(session());
      const view = renderPasskey();
      expect(mockDeskProps.mock.calls.at(-1)?.[0].balance).toEqual({ chf: 1, eur: 2 });
      view.unmount();
      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        renderPasskey();
        expect(mockDeskProps.mock.calls.at(-1)?.[0].balance).toBeUndefined();
      } finally {
        process.env.NODE_ENV = previous;
      }
    } finally {
      delete window.__dfxHandbookPasskeyBalance;
    }
  });

  it('shows the revoked notice when the desk reports a revocation', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue(READY);
    setOpenPasskey(session());
    renderPasskey();
    await click('desk-revoked');
    expect(screen.getByText('The passkey wallet was revoked.')).toBeInTheDocument();
  });

  it('keeps a session without keys on the login card', async () => {
    mockLogin.mockResolvedValue({ ...session(), keys: undefined });
    await renderReady();
    await click('Log in');
    expect(screen.getByRole('alert')).toHaveTextContent(DID_NOT_UNLOCK);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('does not replace a session that opened while the login was running', async () => {
    const ring = keys();
    let finish: (value: OpenPasskey) => void = () => undefined;
    mockLogin.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderReady();
    await click('Log in');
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
    await act(async () => finish(session(ring)));
    expect(ring.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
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

  it('offers the account choice after a dismissed login and registers without an e-mail', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    expect(screen.getByText('Do you already have an account?')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();

    mockLogin.mockRejectedValueOnce(namedError('AbortError'));
    await click('Log in with existing account');
    expect(screen.getByText('Do you already have an account?')).toBeInTheDocument();

    await click('Open a new account');
    expect(mockRegister).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toHaveFocus();
    const field = screen.getByLabelText('Wallet name') as HTMLInputElement;
    expect(field.value).toMatch(DEFAULT_NAME);

    mockRegister.mockRejectedValueOnce({ code: 'ceremony-cancelled' });
    await act(async () => {
      fireEvent.change(field, { target: { value: '  My savings  ' } });
    });
    await click('Create wallet');
    expect(mockRegister).toHaveBeenLastCalledWith('My savings');
    // A dismissed passkey prompt returns to the welcome step and keeps the name.
    expect(screen.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeInTheDocument();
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
    await click('Open a new account');
    const field = screen.getByLabelText('Wallet name');
    const create = screen.getByRole('button', { name: 'Create wallet' });
    // Both events land in one act scope, so React has not yet swapped the welcome step for the preparing card.
    await act(async () => {
      fireEvent.click(create);
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your login…');

    const opened = session();
    await act(async () => finish(opened));
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
  });

  it('goes back from the welcome step to the account choice without a ceremony', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Open a new account');
    await click('Back');
    expect(screen.getByText('Do you already have an account?')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('keeps the welcome step on an invalid name and does not start the ceremony', async () => {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await renderReady();
    await click('Log in');
    await click('Open a new account');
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
    await renderReady();
    await click('Log in');
    await click('Open a new account');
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
    await click('Open a new account');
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
    mockLogin.mockRejectedValueOnce({ code: 'UnknownCredential' });
    await renderReady();
    await click('Log in');
    await click('Open a new account');
    await click('Back');
    expect(screen.getByText('This passkey is not an account')).toBeInTheDocument();
  });

  it('shows the unknown card and keeps it after a later dismissed login', async () => {
    mockLogin.mockRejectedValueOnce({ code: 'UnknownCredential' });
    await renderReady();
    await click('Log in');
    expect(screen.getByText('This passkey is not an account')).toBeInTheDocument();
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    await click('Try again');
    expect(screen.getByText('This passkey is not an account')).toBeInTheDocument();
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
    expect(screen.getByText('This passkey is not an account')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    const opened = session();
    mockRegister.mockResolvedValueOnce(opened);
    await createWallet();
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBe(opened);
  });

  it('opens the unknown card from the existing-account login', async () => {
    mockLogin
      .mockRejectedValueOnce(namedError('NotAllowedError'))
      .mockRejectedValueOnce({ message: 'Unknown credential' });
    await renderReady();
    await click('Log in');
    await click('Log in with existing account');
    expect(screen.getByText('This passkey is not an account')).toBeInTheDocument();
  });

  it.each([
    ['login', 'Log in'],
    ['authenticate', 'Log in with existing account'],
    ['register', 'Open a new account'],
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
    mockRegister.mockRejectedValueOnce({ code: 'UnknownCredential' });
    await createWallet();
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
  });
});

describe('passkey platform helpers', () => {
  it('maps the page host onto the wallet environment', () => {
    expect(walletEnvForHost('localhost')).toBe('loc');
    expect(walletEnvForHost('127.0.0.1')).toBe('loc');
    expect(walletEnvForHost('dev-app.dfx.swiss')).toBe('dev');
    expect(String(walletEnvForHost('stg-app.dfx.swiss'))).toBe('stg');
    expect(walletEnvForHost('app.dfx.swiss')).toBe('prd');
    expect(walletEnvForHost('example.test')).toBe('prd');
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
    expect(passkeyUnknownCredential({ message: 'Unknown credential' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'UNKNOWN CREDENTIAL' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'UnknownCredential', message: 'nope' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'unknown' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 1 })).toBe(false);

    expect(passkeyPrfUnsupported(null)).toBe(false);
    expect(passkeyPrfUnsupported({ message: 'no PRF' })).toBe(true);
    expect(passkeyPrfUnsupported({ code: 'prf-unavailable' })).toBe(true);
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
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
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

  it("treats wallet-api's PasskeyCredentialNotFound as an unknown credential", () => {
    const body = { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' };
    expect(passkeyUnknownCredential(body)).toBe(true);
    expect(passkeyUnknownCredential({ code: 'passkeycredentialnotfound' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 404, message: 'PASSKEYCREDENTIALNOTFOUND' })).toBe(true);
    expect(passkeyUnknownCredential(new Error('HTTP 404: {"code":"PasskeyCredentialNotFound"}'))).toBe(true);
    expect(passkeyUnknownCredential({ statusCode: 404, code: 'NotFound', message: 'Not found' })).toBe(false);
  });

  it('finds PasskeyCredentialNotFound in an error the SDK wraps', () => {
    const body = { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' };
    const wrapped = Object.assign(new Error('Request failed'), { cause: body });
    expect(passkeyUnknownCredential(wrapped)).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', data: body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', error: body })).toBe(true);
    expect(passkeyUnknownCredential({ message: 'Request failed', response: { status: 404, data: body } })).toBe(true);
    expect(passkeyUnknownCredential({ cause: { cause: { cause: { code: 'UnknownCredential' } } } })).toBe(true);

    expect(passkeyUnknownCredential({ message: 'Request failed', cause: 'PasskeyCredentialNotFound' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 'Request failed', cause: { code: 'NotFound' } })).toBe(false);
    expect(passkeyUnknownCredential({ cause: { cause: { cause: { cause: body } } } })).toBe(false);

    const cyclic: Record<string, unknown> = { message: 'Request failed' };
    cyclic.cause = cyclic;
    expect(passkeyUnknownCredential(cyclic)).toBe(false);
  });

  it('returns the message of an error and the generic sentence otherwise', () => {
    expect(passkeyMessage(new Error('Insufficient funds'))).toBe('Insufficient funds');
    expect(passkeyMessage('nope')).toBe(PASSKEY_GENERIC_ERROR);
    expect(passkeyMessage(new Error('  '))).toBe(PASSKEY_GENERIC_ERROR);
  });
});
