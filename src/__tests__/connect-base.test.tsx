// Component-level: ConnectBase only auto-connects to a wallet that is supported in this browser,
// plus the connect and login flow behind the connect call.

const mockLogin = jest.fn();
const mockSetSession = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockLogout = jest.fn();
const mockGetAccount = jest.fn();
const mockSignMessage = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
let mockActiveWallet: string | undefined;
let mockSession: { address?: string } | undefined;
// the SDK keeps an expired session set with isLoggedIn false
let mockLoggedIn = false;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', POLYGON: 'Polygon', BITCOIN: 'Bitcoin' },
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ logout: mockLogout, isLoggedIn: mockLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray-outline' },
  StyledButtonWidth: { MIN: 'min' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, text: string) => text }),
}));

jest.mock('../contexts/wallet.context', () => {
  const WalletBlockchains: Record<string, string[] | undefined> = { MetaMask: ['Ethereum', 'Polygon'] };

  return {
    WalletType: {
      META_MASK: 'MetaMask',
      WALLET_CONNECT: 'WalletConnect',
      MAIL: 'Mail',
      LEDGER_BTC: 'LedgerBtc',
      LEDGER_ETH: 'LedgerEth',
      TREZOR_BTC: 'TrezorBtc',
      TREZOR_ETH: 'TrezorEth',
      BITBOX_BTC: 'BitBoxBtc',
      BITBOX_ETH: 'BitBoxEth',
    },
    WalletBlockchains,
    supportsBlockchain: (wallet: string, blockchain: string) => {
      const chains = WalletBlockchains[wallet];
      return !chains || chains.includes(blockchain);
    },
    useWalletContext: () => ({
      login: mockLogin,
      setSession: mockSetSession,
      switchBlockchain: mockSwitchBlockchain,
      activeWallet: mockActiveWallet,
    }),
  };
});

jest.mock('../components/home/install-hint', () => ({
  InstallHint: ({ type, onConfirm }: { type: string; onConfirm: () => void }) => (
    <button type="button" onClick={onConfirm}>
      install {type}
    </button>
  ),
}));

jest.mock('../components/home/sign-hint', () => ({
  SignHint: () => <div>sign hint</div>,
}));

import { Blockchain } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ComponentProps, createRef, type JSX } from 'react';
import { BitcoinAddressType } from '../config/key-path';
import { ConnectBase, USER_PACED_DEADLINE, boundedErrorText } from '../components/home/connect-base';
// USER_PACED_WALLETS of connect-base.tsx: WalletConnect (and DFX Taro) get USER_PACED_DEADLINE for the account step
import { FeatureFlags } from '../config/feature-flags';
import { isSignInLeft } from '../util/wallet-login/left-sign-in';
import { WalletLoginError, WalletLoginErrorKind } from '../util/wallet-login/wallet-login-error';
import { WalletLoginPhase } from '../util/wallet-login/wallet-login-phase';
import { UserRejectedError } from '../util/user-rejection';
import { ConnectContentProps } from '../components/home/connect-shared';
import { WalletType } from '../contexts/wallet.context';
import { AbortError } from '../util/abort-error';
import { WalletSwitchError } from '../util/wallet-switch-error';

let contentProps: ConnectContentProps | undefined;

function renderContent(props: ConnectContentProps): JSX.Element {
  contentProps = props;

  return (
    <div>
      content
      {props.isConnecting && <span>connecting</span>}
      {props.error && <span>error: {props.error}</span>}
    </div>
  );
}

function content(): ConnectContentProps {
  expect(contentProps).toBeDefined();
  return contentProps as ConnectContentProps;
}

function renderBase(overrides: Partial<ComponentProps<typeof ConnectBase>> = {}) {
  return render(
    <ConnectBase
      rootRef={createRef<HTMLDivElement>()}
      wallet={WalletType.META_MASK}
      blockchain={Blockchain.ETHEREUM}
      isConnect={false}
      isSupported={() => true}
      getAccount={mockGetAccount}
      signMessage={mockSignMessage}
      renderContent={renderContent}
      onLogin={mockOnLogin}
      onCancel={mockOnCancel}
      onSwitch={mockOnSwitch}
      {...overrides}
    />,
  );
}

async function renderReady(overrides: Partial<ComponentProps<typeof ConnectBase>> = {}) {
  const result = renderBase(overrides);
  await waitFor(() => expect(screen.queryByText('loading')).not.toBeInTheDocument());
  return result;
}

// The cases up to the describe of walletLoginResilience cover the path with the switch off, which is the earlier path
// unchanged; that describe switches it on for itself.
const resilience = FeatureFlags.walletLoginResilience;
afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});

beforeEach(() => {
  FeatureFlags.walletLoginResilience = false;
  jest.clearAllMocks();
  contentProps = undefined;
  mockActiveWallet = undefined;
  mockSession = undefined;
  mockLoggedIn = false;
  mockGetAccount.mockResolvedValue({ address: '0xabc' });
  mockLogin.mockResolvedValue(undefined);
  mockSetSession.mockResolvedValue(undefined);
  mockSwitchBlockchain.mockResolvedValue(undefined);
  mockLogout.mockResolvedValue(undefined);
});

describe('ConnectBase auto-connect', () => {
  it('shows a spinner and hides the content until isSupported resolves', async () => {
    let resolveSupported: (supported: boolean) => void = () => undefined;
    renderBase({ isSupported: () => new Promise<boolean>((resolve) => (resolveSupported = resolve)) });

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.getByText('content').parentElement).toHaveClass('hidden');

    await act(async () => resolveSupported(true));

    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(screen.getByText('content').parentElement).not.toHaveClass('hidden');
  });

  it('does not auto-connect when isSupported resolves true after unmount', async () => {
    let resolveSupported: (supported: boolean) => void = () => undefined;
    const { unmount } = renderBase({
      autoConnect: true,
      isSupported: () => new Promise<boolean>((resolve) => (resolveSupported = resolve)),
    });

    expect(screen.getByText('loading')).toBeInTheDocument();

    unmount();

    await act(async () => resolveSupported(true));

    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  it('does not switch to the fallback wallet when isSupported resolves false after unmount', async () => {
    let resolveSupported: (supported: boolean) => void = () => undefined;
    const { unmount } = renderBase({
      autoConnect: true,
      fallback: WalletType.WALLET_CONNECT,
      isSupported: () => new Promise<boolean>((resolve) => (resolveSupported = resolve)),
    });

    expect(screen.getByText('loading')).toBeInTheDocument();

    unmount();

    await act(async () => resolveSupported(false));

    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('does not connect an unsupported wallet and shows the install hint', async () => {
    renderBase({ autoConnect: true, isSupported: () => false });

    expect(await screen.findByText('install MetaMask')).toBeInTheDocument();
    expect(screen.getByText('content').parentElement).toHaveClass('hidden');
    expect(mockGetAccount).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('switches to the fallback wallet instead of connecting an unsupported one', async () => {
    renderBase({ autoConnect: true, isSupported: async () => false, fallback: WalletType.WALLET_CONNECT });

    await waitFor(() => expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.WALLET_CONNECT));
    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  it('connects a supported wallet right away', async () => {
    await renderReady({ autoConnect: true });

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.ETHEREUM, false);
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
  });

  it('waits for an explicit connect when autoConnect is not set', async () => {
    await renderReady();

    expect(mockGetAccount).not.toHaveBeenCalled();

    await act(() => content().connect());

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.ETHEREUM, false);
  });

  it('treats a rejecting isSupported as unsupported and clears the spinner', async () => {
    renderBase({ isSupported: () => Promise.reject(new Error('not available')) });

    expect(await screen.findByText('install MetaMask')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  it('does not auto-connect when isSupported rejects', async () => {
    renderBase({ autoConnect: true, isSupported: () => Promise.reject(new Error('not available')) });

    expect(await screen.findByText('install MetaMask')).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  it('treats a synchronously throwing isSupported as unsupported', async () => {
    renderBase({
      autoConnect: true,
      isSupported: () => {
        throw new Error('no provider');
      },
    });

    expect(await screen.findByText('install MetaMask')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
  });
});

describe('ConnectBase connect', () => {
  it('uses the chain passed to connect when the wallet supports it', async () => {
    await renderReady();

    await act(() => content().connect(Blockchain.POLYGON));

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.POLYGON, false);
  });

  it('falls back to the first wallet chain when the requested chain is not supported', async () => {
    await renderReady({ blockchain: Blockchain.BITCOIN });

    await act(() => content().connect());

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.ETHEREUM, false);
  });

  it('falls back to the first wallet chain when no chain is given', async () => {
    await renderReady({ blockchain: undefined });

    await act(() => content().connect());

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.ETHEREUM, false);
  });

  it('rejects when no blockchain can be determined for the wallet', async () => {
    await renderReady({ wallet: WalletType.MAIL, blockchain: undefined });

    await act(async () => {
      await expect(content().connect()).rejects.toThrow('No blockchain');
    });

    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  it('marks the connect as a reconnect when the wallet is already active', async () => {
    mockActiveWallet = WalletType.META_MASK;
    await renderReady();

    await act(() => content().connect());

    expect(mockGetAccount).toHaveBeenCalledWith(WalletType.META_MASK, Blockchain.ETHEREUM, true);
  });

  it('cancels when the wallet aborts', async () => {
    mockGetAccount.mockRejectedValue(new AbortError('User cancelled'));
    await renderReady();

    await act(() => content().connect());

    expect(mockOnCancel).toHaveBeenCalled();
    expect(content().isConnecting).toBe(false);
    expect(content().error).toBeUndefined();
  });

  it('does not call onCancel when AbortError arrives after unmount', async () => {
    let rejectAccount: (error: Error) => void = () => undefined;
    mockGetAccount.mockReturnValue(new Promise<never>((_resolve, reject) => (rejectAccount = reject)));
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });

    unmount();

    await act(async () => rejectAccount(new AbortError('Forwarded to Phantom app')));

    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('does not log in when getAccount resolves after unmount', async () => {
    let resolveAccount: (account: { address: string }) => void = () => undefined;
    mockGetAccount.mockReturnValue(new Promise((resolve) => (resolveAccount = resolve)));
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });

    unmount();

    await act(async () => resolveAccount({ address: '0xabc' }));

    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  // Declared pre-existing defect (see the pull request description): the WalletSwitchError branch does not
  // chain the retried getAccount promise, so its result is dropped and a rejection is unhandled. The
  // assertions below record what the code does today, not what it should do.
  it('switches the wallet and requests the account there on a wallet switch error', async () => {
    mockGetAccount
      .mockRejectedValueOnce(new WalletSwitchError(WalletType.WALLET_CONNECT))
      .mockResolvedValueOnce({ address: 'x' });
    await renderReady();

    await act(() => content().connect());

    expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.WALLET_CONNECT);
    expect(mockGetAccount).toHaveBeenLastCalledWith(WalletType.WALLET_CONNECT, Blockchain.ETHEREUM, false);
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('shows the message of any other connect error', async () => {
    mockGetAccount.mockRejectedValue(new Error('Provider not set or invalid'));
    await renderReady();

    await act(() => content().connect());

    expect(screen.getByText('error: Provider not set or invalid')).toBeInTheDocument();
    expect(screen.queryByText('connecting')).not.toBeInTheDocument();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('clears the previous error when connecting again', async () => {
    mockGetAccount.mockRejectedValueOnce(new Error('first failure')).mockReturnValueOnce(new Promise(() => undefined));
    await renderReady();

    await act(() => content().connect());
    expect(screen.getByText('error: first failure')).toBeInTheDocument();

    act(() => {
      content().connect();
    });

    expect(screen.queryByText('error: first failure')).not.toBeInTheDocument();
    expect(screen.getByText('connecting')).toBeInTheDocument();
  });
});

describe('ConnectBase login', () => {
  it('only switches the blockchain when the active wallet returns the session address', async () => {
    mockActiveWallet = WalletType.META_MASK;
    mockSession = { address: '0xABC' };
    await renderReady();

    await act(() => content().connect(Blockchain.POLYGON));

    expect(mockSwitchBlockchain).toHaveBeenCalledWith(Blockchain.POLYGON);
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockOnLogin).toHaveBeenCalled();
  });

  // SEC-275: a login that logs out a live session replaces it, and the wallet context then sends only what this page
  // load's own link brought; an expired session (set, not logged in) is replaced by nothing
  it.each([
    ['another wallet is active', WalletType.WALLET_CONNECT, { address: '0xabc' }, true],
    ['the address differs from the session', WalletType.META_MASK, { address: '0xdef' }, true],
    ['the session has no address', WalletType.META_MASK, {}, true],
    ['the session has expired', WalletType.META_MASK, { address: '0xdef' }, false],
    ['there is no session', WalletType.META_MASK, undefined, false],
  ])('logs out and logs in again when %s', async (_case, activeWallet, session, replacesSession) => {
    mockActiveWallet = activeWallet;
    mockSession = session;
    mockLoggedIn = replacesSession;
    await renderReady();

    await act(() => content().connect());

    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledWith(
      WalletType.META_MASK,
      '0xabc',
      Blockchain.ETHEREUM,
      expect.any(Function),
      undefined,
      undefined,
      replacesSession,
    );
    expect(mockOnLogin).toHaveBeenCalled();
  });

  it('logs in without logging out or switching the blockchain on an explicit connect', async () => {
    mockActiveWallet = WalletType.META_MASK;
    mockSession = { address: '0xabc' };
    mockGetAccount.mockResolvedValue({ address: '0xabc', key: 'public-key' });
    await renderReady({ isConnect: true });

    await act(() => content().connect());

    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledWith(
      WalletType.META_MASK,
      '0xabc',
      Blockchain.ETHEREUM,
      expect.any(Function),
      'public-key',
      undefined,
      false,
    );
  });

  it('sets the session when the wallet returns a session', async () => {
    mockActiveWallet = WalletType.META_MASK;
    mockGetAccount.mockResolvedValue({ session: 'access-token' });
    await renderReady();

    await act(() => content().connect());

    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalled();
    expect(mockSetSession).toHaveBeenCalledWith('access-token', WalletType.META_MASK, Blockchain.ETHEREUM);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockOnLogin).toHaveBeenCalled();
  });

  it('uses the signature the account already carries', async () => {
    mockGetAccount.mockResolvedValue({ address: '0xabc', signature: 'existing-signature' });
    mockLogin.mockImplementation((_wallet, address, _chain, sign) => sign(address, 'message'));
    await renderReady();

    await act(() => content().connect());

    await expect(mockLogin.mock.results[0].value).resolves.toBe('existing-signature');
    expect(mockSignMessage).not.toHaveBeenCalled();
  });

  // SEC-084: a signature made before the login (the command line) belongs to the sign info it was made for.
  it('passes the sign info of the signature the account already carries to the login', async () => {
    const signInfo = { message: 'sign this', challenge: 'sign this_Nonce:_abc' };
    mockGetAccount.mockResolvedValue({ address: '0xabc', signature: 'existing-signature', signInfo });
    await renderReady();

    await act(() => content().connect());

    expect(mockLogin).toHaveBeenCalledWith(
      WalletType.META_MASK,
      '0xabc',
      Blockchain.ETHEREUM,
      expect.any(Function),
      undefined,
      signInfo,
      false,
    );
  });

  it('asks the wallet to sign and shows the sign hint while it does', async () => {
    let resolveSignature: (signature: string) => void = () => undefined;
    mockSignMessage.mockReturnValue(new Promise<string>((resolve) => (resolveSignature = resolve)));
    mockGetAccount.mockResolvedValue({ address: '0xabc', accountIndex: 1, index: 2, type: BitcoinAddressType.TAPROOT });
    mockLogin.mockImplementation((_wallet, address, _chain, sign) => sign(address, 'message'));
    await renderReady();

    act(() => {
      content().connect();
    });

    expect(await screen.findByText('sign hint')).toBeInTheDocument();
    expect(screen.getByText('content').parentElement).toHaveClass('hidden');
    expect(mockSignMessage).toHaveBeenCalledWith(
      'message',
      '0xabc',
      Blockchain.ETHEREUM,
      1,
      2,
      BitcoinAddressType.TAPROOT,
    );

    await act(async () => resolveSignature('wallet-signature'));

    expect(screen.queryByText('sign hint')).not.toBeInTheDocument();
    await expect(mockLogin.mock.results[0].value).resolves.toBe('wallet-signature');
    expect(mockOnLogin).toHaveBeenCalled();
  });

  it('keeps the wallet signature request running after unmount', async () => {
    let resolveSignature: (signature: string) => void = () => undefined;
    mockSignMessage.mockReturnValue(new Promise<string>((resolve) => (resolveSignature = resolve)));
    mockGetAccount.mockResolvedValue({ address: '0xabc', accountIndex: 1, index: 2, type: BitcoinAddressType.TAPROOT });
    mockLogin.mockImplementation((_wallet, address, _chain, sign) => sign(address, 'message'));
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });

    expect(await screen.findByText('sign hint')).toBeInTheDocument();

    unmount();

    await act(async () => resolveSignature('wallet-signature'));

    await expect(mockLogin.mock.results[0].value).resolves.toBe('wallet-signature');
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  // Another sign-in began or the device stores another session: the login says that it signed nothing in.
  it.each([false, true])(
    'stops waiting, without an error, when the sign-in ends while the screen is open (walletLoginResilience %p)',
    async (isOn) => {
      FeatureFlags.walletLoginResilience = isOn;
      mockLogin.mockRejectedValue(new WalletLoginError(WalletLoginErrorKind.CANCELLED, WalletLoginPhase.AUTH));
      await renderReady();

      await act(() => content().connect());

      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(content().isConnecting).toBe(false);
      expect(screen.queryByText('connecting')).not.toBeInTheDocument();
      expect(screen.queryByText(/error:/)).not.toBeInTheDocument();
      expect(screen.queryByText('sign hint')).not.toBeInTheDocument();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockOnCancel).not.toHaveBeenCalled();
    },
  );

  it('leaves the sign-in it began when the screen closes', async () => {
    mockGetAccount.mockResolvedValue({ address: '0xabc' });
    mockLogin.mockReturnValue(new Promise(() => undefined));
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });

    await waitFor(() => expect(mockLogin).toHaveBeenCalled());
    const sign = mockLogin.mock.calls[0][3];
    expect(isSignInLeft(sign)).toBe(false);

    unmount();

    expect(isSignInLeft(sign)).toBe(true);
  });

  it('keeps requesting the wallet signature when sign is requested after unmount', async () => {
    let requestSign: (address: string, message: string) => Promise<string> = () => Promise.resolve('');
    mockSignMessage.mockResolvedValue('wallet-signature');
    mockGetAccount.mockResolvedValue({ address: '0xabc' });
    mockLogin.mockImplementation((_wallet, _address, _chain, sign) => {
      requestSign = sign;
      return new Promise(() => undefined);
    });
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });

    await waitFor(() => expect(mockLogin).toHaveBeenCalled());

    unmount();

    await act(async () => {
      await requestSign('0xabc', 'message');
    });

    expect(screen.queryByText('sign hint')).not.toBeInTheDocument();
    expect(mockSignMessage).toHaveBeenCalledWith(
      'message',
      '0xabc',
      Blockchain.ETHEREUM,
      undefined,
      undefined,
      undefined,
    );
  });
});

// walletLoginResilience: the common connect path of every wallet on ConnectBase (hardware wallets, WalletConnect,
// Phantom, Trust, TronLink, the command line, DFX Taro) is bounded per phase and cancel-safe, and keeps the
// wallet-specific errors (a rejection, a switch of the wallet, the wallet's own text).
describe('ConnectBase with walletLoginResilience', () => {
  type Steps = { run: <T>(phase: string, task: () => Promise<T>) => Promise<T>; isCurrent: () => boolean };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => (resolve = res));
    return { promise, resolve };
  }

  // the login of the wallet context, as it runs its steps: the challenge, then the signature, then the sign-in
  function loginRunsSteps(auth: () => Promise<unknown> = () => Promise.resolve('token')) {
    mockLogin.mockImplementation(
      async (
        _w: string,
        address: string,
        _c: string,
        sign: (a: string, m: string) => Promise<string>,
        ...rest: unknown[]
      ) => {
        const steps = rest[3] as Steps;
        await steps.run('challenge', () => Promise.resolve());
        await steps.run('signing', () => sign(address, 'message'));
        await steps.run('auth', auth);
      },
    );
  }

  async function advance(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  }

  beforeEach(() => {
    FeatureFlags.walletLoginResilience = true;
    mockSignMessage.mockResolvedValue('wallet-signature');
    loginRunsSteps();
  });

  afterEach(() => jest.useRealTimers());

  it('signs in through the bounded steps and hands them to the login', async () => {
    await renderReady();

    await act(() => content().connect());

    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][7]).toEqual({ run: expect.any(Function), isCurrent: expect.any(Function) });
    expect(mockSignMessage).toHaveBeenCalledTimes(1);
    expect(mockOnLogin).toHaveBeenCalledTimes(1);
  });

  it('ends an account step that never answers after two minutes, and its late answer signs nothing in', async () => {
    jest.useFakeTimers();
    const late = deferred<{ address: string }>();
    mockGetAccount.mockReturnValue(late.promise);
    await renderReady();

    act(() => {
      content().connect();
    });
    await advance(119_999);
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
    await advance(1);

    expect(
      screen.getByText('error: Your wallet did not answer in time. Check your wallet and try again.'),
    ).toBeInTheDocument();
    await act(async () => late.resolve({ address: '0xabc' }));
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('gives a step the user paces outside the app (a QR code, an LNURL) its own longer deadline', async () => {
    jest.useFakeTimers();
    mockGetAccount.mockReturnValue(new Promise(() => undefined));
    await renderReady({ wallet: WalletType.WALLET_CONNECT });

    act(() => {
      content().connect();
    });
    await advance(120_000);
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
    await advance(USER_PACED_DEADLINE - 120_000);

    expect(
      screen.getByText('error: Your wallet did not answer in time. Check your wallet and try again.'),
    ).toBeInTheDocument();
  });

  // the user picks the address of a hardware wallet on DFX's own screen, at their own pace (connect-ledger.tsx,
  // connect-trezor.tsx, connect-bitbox.tsx): no deadline cuts that off, and Back still ends the attempt
  it.each([['LedgerEth'], ['TrezorBtc'], ['BitBoxEth']])(
    'lets the user choose the address of a hardware wallet without a deadline (%s), then bounds the rest',
    async (hardware) => {
      jest.useFakeTimers();
      const chosen = deferred<{ address: string }>();
      mockGetAccount.mockReturnValue(chosen.promise);
      mockSignMessage.mockReturnValue(new Promise(() => undefined));
      await renderReady({ wallet: hardware as WalletType });

      act(() => {
        content().connect();
      });
      await advance(USER_PACED_DEADLINE + 60_000);
      expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();

      await act(async () => chosen.resolve({ address: '0xabc' }));
      await advance(0);
      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(screen.getByText('sign hint')).toBeInTheDocument();
      // the signature on the device keeps its own deadline
      await advance(120_000);
      expect(
        screen.getByText(
          'error: Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
        ),
      ).toBeInTheDocument();
    },
  );

  it('ends the address choice of a hardware wallet with Back, and the address chosen afterwards signs nothing in', async () => {
    const chosen = deferred<{ address: string }>();
    mockGetAccount.mockReturnValue(chosen.promise);
    await renderReady({ wallet: 'LedgerBtc' as WalletType });

    act(() => {
      content().connect();
    });
    act(() => content().back());
    await act(async () => chosen.resolve({ address: 'bc1qabc' }));

    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('ends a logout that never answers by its deadline', async () => {
    jest.useFakeTimers();
    mockLogout.mockReturnValue(new Promise(() => undefined));
    await renderReady();

    act(() => {
      content().connect();
    });
    await advance(0);
    await advance(15_000);

    expect(screen.getByText('error: DFX did not answer in time. Please try again.')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('never asks for a signature again by itself: one that never answers ends by its deadline', async () => {
    jest.useFakeTimers();
    mockSignMessage.mockReturnValue(new Promise(() => undefined));
    await renderReady();

    act(() => {
      content().connect();
    });
    await advance(0);
    expect(screen.getByText('sign hint')).toBeInTheDocument();
    await advance(120_000);
    await advance(600_000);

    // #2225: the text asks for an answer to the signature request that ran out of time
    expect(
      screen.getByText(
        'error: Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
      ),
    ).toBeInTheDocument();
    expect(mockSignMessage).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('sign hint')).not.toBeInTheDocument();
    expect(screen.getByText(/^error:/).closest('.hidden')).toBeNull();
  });

  it('keeps the new signing hint when a timed-out signature arrives during a retry', async () => {
    jest.useFakeTimers();
    const first = deferred<string>();
    const retry = deferred<string>();
    mockSignMessage.mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    await renderReady();

    act(() => {
      content().connect();
    });
    await advance(0);
    await advance(120_000);
    expect(screen.queryByText('sign hint')).not.toBeInTheDocument();

    act(() => {
      content().connect();
    });
    await advance(0);
    expect(mockSignMessage).toHaveBeenCalledTimes(2);
    await act(async () => first.resolve('late'));
    expect(screen.getByText('sign hint')).toBeInTheDocument();
    expect(mockOnLogin).not.toHaveBeenCalled();
    await act(async () => retry.resolve('current'));
    await advance(0);
    expect(screen.queryByText('sign hint')).not.toBeInTheDocument();
    expect(mockOnLogin).toHaveBeenCalledTimes(1);
  });

  it('cancels a waiting signature with Cancel: back to the selection, the late signature signs nothing in', async () => {
    const signature = deferred<string>();
    mockSignMessage.mockReturnValue(signature.promise);
    let steps: Steps | undefined;
    mockLogin.mockImplementation(
      async (
        _w: string,
        address: string,
        _c: string,
        sign: (a: string, m: string) => Promise<string>,
        ...rest: unknown[]
      ) => {
        steps = rest[3] as Steps;
        await steps.run('signing', () => sign(address, 'message'));
      },
    );
    await renderReady();

    act(() => {
      content().connect();
    });
    fireEvent.click(await screen.findByText('Cancel'));

    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(steps?.isCurrent()).toBe(false);
    await act(async () => signature.resolve('late'));
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('goes back with the content back button and ignores the late account', async () => {
    const late = deferred<{ address: string }>();
    mockGetAccount.mockReturnValue(late.promise);
    await renderReady();

    act(() => {
      content().connect();
    });
    act(() => content().back());
    await act(async () => late.resolve({ address: '0xabc' }));

    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('calls no login done when the attempt ended while a login that ignores its steps still ran', async () => {
    const done = deferred<void>();
    mockLogin.mockReturnValue(done.promise);
    await renderReady();

    act(() => {
      content().connect();
    });
    await waitFor(() => expect(mockLogin).toHaveBeenCalled());
    act(() => content().back());
    await act(async () => done.resolve());

    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('runs one attempt at a time: a new connect ends the one before, whose late answer is ignored', async () => {
    const first = deferred<{ address: string }>();
    mockGetAccount.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ address: '0xdef' });
    await renderReady();

    act(() => {
      content().connect();
    });
    await act(() => content().connect());
    await act(async () => first.resolve({ address: '0xabc' }));

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][1]).toBe('0xdef');
    expect(mockOnLogin).toHaveBeenCalledTimes(1);
  });

  it('uses nothing a closed screen still waited for', async () => {
    const late = deferred<{ address: string }>();
    mockGetAccount.mockReturnValue(late.promise);
    const { unmount } = await renderReady();

    act(() => {
      content().connect();
    });
    unmount();
    await act(async () => late.resolve({ address: '0xabc' }));

    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('explains the loss of the network while DFX is asked', async () => {
    loginRunsSteps(() => new Promise(() => undefined));
    await renderReady();

    act(() => {
      content().connect();
    });
    await waitFor(() => expect(mockLogin).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new Event('offline'));
    });

    expect(
      await screen.findByText('error: You are offline. Check your internet connection and try again.'),
    ).toBeInTheDocument();
  });

  it('says DFX cannot be reached, not offline, when a DFX request reaches no server while the browser is online', async () => {
    loginRunsSteps(() => Promise.reject({ statusCode: 0, message: 'Network error' }));
    await renderReady();

    act(() => {
      content().connect();
    });

    expect(
      await screen.findByText('error: DFX cannot be reached right now. Please try again in a moment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/offline/)).not.toBeInTheDocument();
  });

  it('keeps the wallet-specific answers: a rejection goes back, a switch of the wallet switches, a text shows', async () => {
    mockGetAccount.mockRejectedValueOnce(new UserRejectedError());
    await renderReady();
    await act(() => content().connect());
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();

    mockGetAccount
      .mockRejectedValueOnce(new WalletSwitchError(WalletType.WALLET_CONNECT))
      .mockResolvedValueOnce({ address: '0xabc' });
    await act(() => content().connect());
    expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.WALLET_CONNECT);

    mockGetAccount.mockRejectedValueOnce(new Error('Ledger device locked'));
    await act(() => content().connect());
    expect(screen.getByText('error: Ledger device locked')).toBeInTheDocument();

    mockGetAccount.mockImplementationOnce(() => {
      throw new Error('thrown at once');
    });
    await act(() => content().connect());
    expect(screen.getByText('error: thrown at once')).toBeInTheDocument();
  });

  it('sets a session the wallet returns as before', async () => {
    mockGetAccount.mockResolvedValueOnce({ session: 'access-token' });
    await renderReady();
    await act(() => content().connect());

    expect(mockSetSession).toHaveBeenCalledWith('access-token', WalletType.META_MASK, Blockchain.ETHEREUM);
    expect(mockOnLogin).toHaveBeenCalledTimes(1);
  });

  it('switches the chain of the same session as before', async () => {
    mockActiveWallet = WalletType.META_MASK;
    mockSession = { address: '0xABC' };
    mockGetAccount.mockResolvedValueOnce({ address: '0xabc' });
    await renderReady();
    await act(() => content().connect(Blockchain.POLYGON));

    expect(mockSwitchBlockchain).toHaveBeenCalledWith(Blockchain.POLYGON);
    expect(mockLogin).not.toHaveBeenCalled();
  });
});

describe('boundedErrorText', () => {
  const text = (kind: WalletLoginErrorKind, phase: WalletLoginPhase) =>
    boundedErrorText(new WalletLoginError(kind, phase));

  it('explains a deadline by the side that did not answer, the loss of the network and an expiry, nothing else', () => {
    expect(text(WalletLoginErrorKind.TIMEOUT, WalletLoginPhase.SIGNING)).toContain('Your wallet did not answer');
    expect(text(WalletLoginErrorKind.TIMEOUT, WalletLoginPhase.SIGNING)).toContain('signature request');
    expect(text(WalletLoginErrorKind.TIMEOUT, WalletLoginPhase.PERMISSION)).toBe(
      'Your wallet did not answer in time. Check your wallet and try again.',
    );
    expect(text(WalletLoginErrorKind.TIMEOUT, WalletLoginPhase.AUTH)).toContain('DFX did not answer');
    expect(text(WalletLoginErrorKind.OFFLINE, WalletLoginPhase.AUTH)).toContain('offline');
    expect(text(WalletLoginErrorKind.EXPIRED, WalletLoginPhase.AUTH)).toContain('expired');
    expect(text(WalletLoginErrorKind.UNKNOWN, WalletLoginPhase.AUTH)).toBeUndefined();
  });
});
