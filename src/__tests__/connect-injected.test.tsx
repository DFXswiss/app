// The browser wallet login screen of the switch walletLoginResilience (connect-injected.tsx) with simulated EIP-1193
// wallets: discovery and explicit choice, the chosen wallet kept for every step, each phase with its text and
// deadline, typed errors with retry, change of wallet and cancel, account and network drift, late answers that change
// nothing, and one privacy-safe metrics record per attempt. The wallet context's login is replaced by one that runs
// the same steps through the screen's `steps`; its own handling of `steps` is tested in wallet-context.test.tsx.

const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockCall = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
let mockActiveWallet: string | undefined;
let mockSession: { address?: string } | undefined;
let mockIsMobile = false;

// the SDK's logged-in state, which the screen waits for in its session phase
let mockLoggedIn = false;
const mockLoginListeners = new Set<() => void>();
function setLoggedIn(value: boolean): void {
  mockLoggedIn = value;
  mockLoginListeners.forEach((listener) => listener());
}

jest.mock('@dfx.swiss/react', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  return {
    Blockchain: { ETHEREUM: 'Ethereum', POLYGON: 'Polygon', BITCOIN: 'Bitcoin' },
    useApi: () => ({ call: mockCall }),
    useAuthContext: () => ({ session: mockSession }),
    useSessionContext: () => ({
      logout: mockLogout,
      isLoggedIn: useSyncExternalStore(
        (listener: () => void) => {
          mockLoginListeners.add(listener);
          return () => mockLoginListeners.delete(listener);
        },
        () => mockLoggedIn,
      ),
    }),
  };
});

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray-outline' },
  StyledButtonWidth: { MIN: 'min' },
  StyledLoadingSpinner: () => <div>spinner</div>,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockIsMobile;
  },
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, text: string, params?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (_m, name: string) => String(params?.[name] ?? '')),
  }),
}));

jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: () => undefined }));

jest.mock('../components/home/install-hint', () => ({
  InstallHint: ({ type, onConfirm }: { type: string; onConfirm: () => void }) => (
    <button type="button" onClick={onConfirm}>
      install {type}
    </button>
  ),
}));

jest.mock('../contexts/wallet.context', () => {
  const WalletBlockchains: Record<string, string[] | undefined> = { MetaMask: ['Ethereum', 'Polygon'] };
  return {
    WalletType: { META_MASK: 'MetaMask', WALLET_CONNECT: 'WalletConnect' },
    WalletBlockchains,
    supportsBlockchain: (wallet: string, chain: string) =>
      !WalletBlockchains[wallet] || WalletBlockchains[wallet]?.includes(chain),
    useWalletContext: () => ({
      login: mockLogin,
      switchBlockchain: mockSwitchBlockchain,
      activeWallet: mockActiveWallet,
    }),
  };
});

jest.mock('../hooks/web3.hook', () => ({
  useWeb3: () => ({
    toChainHex: (chain: string) => ({ Ethereum: '0x1', Polygon: '0x89' })[chain],
    toChainObject: (chain: string) => ({ chainId: chain === 'Polygon' ? '0x89' : '0x1', chainName: chain }),
  }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import ConnectInjected, {
  OPEN_SIGNATURE_TEXT,
  WALLET_HINT_DELAY,
  errorText,
} from '../components/home/wallet/connect-injected';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import itLang from '../translations/languages/it.json';
import { FeatureFlags } from '../config/feature-flags';
import { WalletType } from '../contexts/wallet.context';
import type { LoginSteps } from '../contexts/wallet.context';
import { pinInjectedWallet, pinnedInjectedWallet, resetInjectedWallet } from '../hooks/wallets/injected-provider';
import { WalletFamily, WalletSource } from '../util/wallet-login/injected-wallets';
import { WalletLoginError, WalletLoginErrorKind } from '../util/wallet-login/wallet-login-error';
import { WalletLoginPhase } from '../util/wallet-login/wallet-login-phase';

const K = WalletLoginErrorKind;
const P = WalletLoginPhase;
const ADDRESS = '0x1234567890123456789012345678901234567890';
const OTHER = '0x9999999999999999999999999999999999999999';

// --- simulated wallets --- //

type Handler = (params?: unknown) => unknown;

interface Wallet {
  request: jest.Mock;
  on: jest.Mock;
  removeListener: jest.Mock;
  emit: (event: string, value: unknown) => void;
  listeners: (event: string) => number;
  answer: (method: string, handler: Handler) => void;
  methods: () => string[];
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

function simulatedWallet(chainId = '0x1', flags: Record<string, unknown> = {}): Wallet {
  const handlers: Record<string, Handler> = {
    eth_requestAccounts: () => [ADDRESS],
    eth_accounts: () => [ADDRESS],
    eth_chainId: () => chainId,
    personal_sign: () => '0xsignature',
  };
  const events = new Map<string, Set<(value: unknown) => void>>();
  const wallet: Wallet = {
    ...flags,
    request: jest.fn(({ method, params }: { method: string; params?: unknown }) => {
      const handler = handlers[method];
      if (!handler) return Promise.reject(new Error(`unexpected ${method}`));
      try {
        return Promise.resolve(handler(params));
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    on: jest.fn((event: string, listener: (value: unknown) => void) => {
      if (!events.has(event)) events.set(event, new Set());
      events.get(event)?.add(listener);
    }),
    removeListener: jest.fn((event: string, listener: (value: unknown) => void) => events.get(event)?.delete(listener)),
    emit: (event, value) => events.get(event)?.forEach((listener) => listener(value)),
    listeners: (event) => events.get(event)?.size ?? 0,
    answer: (method, handler) => {
      handlers[method] = handler;
    },
    methods: () => wallet.request.mock.calls.map(([args]) => args.method),
  } as Wallet;
  return wallet;
}

let undoAnnounce: (() => void) | undefined;

function announce(...wallets: { uuid: string; name: string; rdns: string; provider: Wallet }[]): void {
  const onRequest = () => {
    for (const { uuid, name, rdns, provider } of wallets) {
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: { info: { uuid, name, rdns, icon: 'data:image/svg+xml;base64,PHN2Zy8+' }, provider },
        }),
      );
    }
  };
  window.addEventListener('eip6963:requestProvider', onRequest);
  undoAnnounce = () => window.removeEventListener('eip6963:requestProvider', onRequest);
}

const win = window as unknown as { ethereum?: unknown };

// --- the login of the wallet context, as it runs its steps --- //

let signed: string | undefined;

function loginRunsSteps(auth: () => Promise<unknown> = () => Promise.resolve('token')) {
  mockLogin.mockImplementation(
    async (
      _wallet: string,
      address: string,
      _chain: string,
      onSign: (a: string, m: string) => Promise<string>,
      _key: undefined,
      _info: undefined,
      _replaces: boolean,
      steps: LoginSteps,
    ) => {
      await steps.run(P.CHALLENGE, () => Promise.resolve({ message: 'sign this' }));
      signed = await steps.run(P.SIGNING, () => onSign(address, 'sign this'));
      await steps.run(P.AUTH, auth);
      if (steps.isCurrent()) setLoggedIn(true);
    },
  );
}

function renderScreen(props: { wallet?: WalletType; blockchain?: string; isConnect?: boolean } = {}) {
  return render(
    <ConnectInjected
      rootRef={createRef<HTMLDivElement>()}
      wallet={props.wallet ?? WalletType.META_MASK}
      blockchain={(props.blockchain ?? 'Ethereum') as never}
      isConnect={props.isConnect ?? false}
      onLogin={mockOnLogin}
      onCancel={mockOnCancel}
      onSwitch={mockOnSwitch}
    />,
  );
}

function metrics(): Record<string, unknown>[] {
  return mockCall.mock.calls.map(([config]) => {
    expect(config).toMatchObject({
      url: 'telemetry/wallet-login',
      method: 'POST',
      token: false,
      skipAuthHandling: true,
    });
    return config.data;
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

const flags = { ...FeatureFlags };

beforeEach(() => {
  jest.clearAllMocks();
  FeatureFlags.walletLoginResilience = true;
  FeatureFlags.walletLoginMetrics = true;
  resetInjectedWallet();
  mockActiveWallet = undefined;
  mockSession = undefined;
  mockIsMobile = false;
  mockLoggedIn = false;
  signed = undefined;
  mockLogout.mockResolvedValue(undefined);
  mockCall.mockResolvedValue(undefined);
  loginRunsSteps();
  delete win.ethereum;
  // every test is a fresh tab: no signature request of another test is still open
  sessionStorage.clear();
});

afterEach(() => {
  undoAnnounce?.();
  undoAnnounce = undefined;
  jest.useRealTimers();
  delete win.ethereum;
});

afterAll(() => {
  Object.assign(FeatureFlags, flags);
});

describe('one wallet', () => {
  it('signs in with the announced wallet, never window.ethereum, and counts one success', async () => {
    const rabby = simulatedWallet('0x1', { isRabby: true, isMetaMask: true });
    const metaMask = simulatedWallet();
    win.ethereum = metaMask;
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });
    // window.ethereum is announced as well in real browsers; here it holds a wallet that never announced itself
    win.ethereum = { ...metaMask, providers: [rabby] };

    renderScreen();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(rabby.methods()).toEqual(['eth_requestAccounts', 'eth_chainId', 'personal_sign']);
    expect(metaMask.request).not.toHaveBeenCalled();
    expect(signed).toBe('0xsignature');
    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockLogin).toHaveBeenCalledWith(
      WalletType.META_MASK,
      ADDRESS,
      'Ethereum',
      expect.any(Function),
      undefined,
      undefined,
      false,
      expect.objectContaining({ run: expect.any(Function), isCurrent: expect.any(Function) }),
    );
    expect(pinnedInjectedWallet()?.provider).toBe(rabby);
    // the drift listeners are gone after the attempt
    expect(rabby.listeners('accountsChanged')).toBe(0);
    expect(rabby.listeners('chainChanged')).toBe(0);

    const [metric] = metrics();
    expect(metrics()).toHaveLength(1);
    expect(metric).toMatchObject({
      outcome: 'success',
      phase: 'session',
      walletFamily: WalletFamily.RABBY,
      walletSource: WalletSource.EIP6963,
      walletCount: 1,
      flow: 'login',
      retry: 0,
    });
    expect(JSON.stringify(metric)).not.toContain(ADDRESS.slice(2, 12));
  });

  it('uses the legacy window.ethereum when nothing announces itself', async () => {
    const legacy = simulatedWallet('0x1', { isMetaMask: true });
    win.ethereum = legacy;

    renderScreen();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(metrics()[0]).toMatchObject({ walletSource: WalletSource.LEGACY, walletFamily: WalletFamily.METAMASK });
  });

  it('names the wallet in each phase it waits for', async () => {
    const rabby = simulatedWallet('0x89');
    const permission = deferred<string[]>();
    const switching = deferred<null>();
    const signature = deferred<string>();
    const auth = deferred<string>();
    rabby.answer('eth_requestAccounts', () => permission.promise);
    rabby.answer('wallet_switchEthereumChain', () => switching.promise);
    rabby.answer('personal_sign', () => signature.promise);
    loginRunsSteps(() => auth.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    expect(screen.getByText('Looking for wallets in your browser …')).toBeInTheDocument();
    expect(await screen.findByText('Please confirm the connection in Rabby Wallet.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    permission.resolve([ADDRESS]);
    expect(await screen.findByText('Please confirm the switch to Ethereum in Rabby Wallet.')).toBeInTheDocument();
    rabby.answer('eth_chainId', () => '0x1');
    switching.resolve(null);
    expect(await screen.findByText('Please sign the message in Rabby Wallet.')).toBeInTheDocument();
    signature.resolve('0xsig');
    expect(await screen.findByText('Signing in to DFX …')).toBeInTheDocument();
    auth.resolve('token');
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
  });

  it('shows the logout, challenge and session phases', async () => {
    const rabby = simulatedWallet();
    const logout = deferred<void>();
    const challenge = deferred<unknown>();
    mockLogout.mockReturnValue(logout.promise);
    mockLogin.mockImplementation(async (...args: unknown[]) => {
      const steps = args[7] as LoginSteps;
      await steps.run(P.CHALLENGE, () => challenge.promise);
    });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    expect(await screen.findByText('Ending the previous session …')).toBeInTheDocument();
    logout.resolve();
    expect(await screen.findByText('Preparing the sign-in …')).toBeInTheDocument();
    challenge.resolve({});
    expect(await screen.findByText('Loading your account …')).toBeInTheDocument();
    act(() => setLoggedIn(true));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
  });

  it('adds an unknown chain, checks the switch and fails when the wallet stays on another network', async () => {
    const rabby = simulatedWallet('0x89');
    rabby.answer('wallet_switchEthereumChain', () => {
      throw { code: 4902, message: 'Unrecognized chain' };
    });
    const adding = deferred<null>();
    rabby.answer('wallet_addEthereumChain', () => adding.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    expect(await screen.findByText('Please confirm adding Ethereum in Rabby Wallet.')).toBeInTheDocument();
    adding.resolve(null);

    expect(
      await screen.findByText('The network in Rabby Wallet is not Ethereum. Please try again.'),
    ).toBeInTheDocument();
    expect(rabby.request).toHaveBeenCalledWith({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: '0x1', chainName: 'Ethereum' }],
    });
    expect(mockLogin).not.toHaveBeenCalled();
    expect(metrics()[0]).toMatchObject({ outcome: K.NETWORK_CHANGED, phase: P.CHAIN_READ });
  });

  // A rejection in the wallet is the user's cancel, as on the earlier screen (e2e-stack/specs/auth.spec.ts): back to
  // the wallet selection without an error and without a report, counted as rejected in its phase.
  it.each([
    ['eth_requestAccounts', '0x1', P.PERMISSION],
    ['wallet_switchEthereumChain', '0x89', P.CHAIN_SWITCH],
    ['personal_sign', '0x1', P.SIGNING],
  ])('goes back to the wallet selection when %s is declined', async (method, chainId, phase) => {
    const rabby = simulatedWallet(chainId);
    rabby.answer(method, () => {
      throw { code: 4001, message: 'User rejected the request.', data: { cause: 'rejectAllApprovals' } };
    });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('User rejected the request.')).not.toBeInTheDocument();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: K.REJECTED, phase })]);
  });

  it('falls back to the first chain of the wallet for a chain the wallet does not support', async () => {
    const rabby = simulatedWallet('0x1');
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen({ blockchain: 'Bitcoin' });

    await waitFor(() => expect(mockLogin).toHaveBeenCalled());
    expect(mockLogin.mock.calls[0][2]).toBe('Ethereum');
    expect(rabby.methods()).not.toContain('wallet_switchEthereumChain');
  });

  it('logs in on a chain without a chain id without network steps', async () => {
    const rabby = simulatedWallet('0x5');
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen({ wallet: 'Unknown' as WalletType, blockchain: 'Bitcoin' });

    await waitFor(() => expect(mockLogin).toHaveBeenCalled());
    expect(rabby.methods()).toEqual(['eth_requestAccounts', 'eth_chainId', 'personal_sign']);
  });

  it('shows an error without any chain', async () => {
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen({ wallet: 'Unknown' as WalletType, blockchain: '' });

    expect(await screen.findByText('No blockchain')).toBeInTheDocument();
  });

  it('only switches the chain of the session that is already signed in with this wallet and address', async () => {
    mockActiveWallet = WalletType.META_MASK;
    mockSession = { address: ADDRESS.toLowerCase() };
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(mockSwitchBlockchain).toHaveBeenCalledWith('Ethereum');
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('adds the wallet to the signed-in account without a logout (connect)', async () => {
    mockLoggedIn = true;
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen({ isConnect: true });

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin.mock.calls[0][6]).toBe(false);
    expect(metrics()[0]).toMatchObject({ flow: 'connect' });
  });

  it('replaces a live session (SEC-275), also on the retry after a failed sign-in', async () => {
    mockLoggedIn = true;
    loginRunsSteps(() => Promise.reject({ statusCode: 500, message: 'Internal server error' }));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();
    await screen.findByText('Internal server error');
    act(() => setLoggedIn(false));
    loginRunsSteps();
    fireEvent.click(screen.getByText('Try again'));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(mockLogin.mock.calls.map((call) => call[6])).toEqual([true, true]);
    expect(metrics().map((m) => [m.outcome, m.retry])).toEqual([
      [K.API, 0],
      ['success', 1],
    ]);
  });
});

describe('several wallets', () => {
  it('asks no wallet before the user chooses, and then only the chosen one', async () => {
    const metaMask = simulatedWallet();
    const rabby = simulatedWallet();
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );

    renderScreen();

    expect(await screen.findByText('Choose your wallet', { selector: 'h2' })).toBeInTheDocument();
    expect(metaMask.request).not.toHaveBeenCalled();
    expect(rabby.request).not.toHaveBeenCalled();
    // the choice does not count as an attempt of its own
    expect(mockCall).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Rabby Wallet/ }));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(metaMask.request).not.toHaveBeenCalled();
    expect(rabby.methods()).toEqual(['eth_requestAccounts', 'eth_chainId', 'personal_sign']);
    expect(metrics()).toEqual([expect.objectContaining({ walletCount: 2, walletFamily: WalletFamily.RABBY })]);
    expect(metrics()[0].timings).toHaveProperty('discovery');
  });

  it('takes the wallet chosen earlier in this tab without asking again', async () => {
    const metaMask = simulatedWallet();
    const rabby = simulatedWallet();
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );
    pinInjectedWallet({
      key: 'rb',
      name: 'Rabby Wallet',
      family: WalletFamily.RABBY,
      source: WalletSource.EIP6963,
      provider: rabby,
    });

    renderScreen();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(metaMask.request).not.toHaveBeenCalled();
  });

  it('changes the wallet while one waits, with the waiting attempt ended and its late answer ignored', async () => {
    const metaMask = simulatedWallet();
    const rabby = simulatedWallet();
    const lateAccounts = deferred<string[]>();
    metaMask.answer('eth_requestAccounts', () => lateAccounts.promise);
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /MetaMask/ }));
    await screen.findByText('Please confirm the connection in MetaMask.');

    fireEvent.click(screen.getByText('Change wallet'));
    expect(await screen.findByText('Choose your wallet', { selector: 'h2' })).toBeInTheDocument();
    expect(pinnedInjectedWallet()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: /Rabby Wallet/ }));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));

    lateAccounts.resolve([OTHER]);
    await act(() => Promise.resolve());
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][1]).toBe(ADDRESS);
    expect(metaMask.methods()).toEqual(['eth_requestAccounts']);
    expect(metrics().map((m) => [m.outcome, m.walletFamily])).toEqual([
      [K.CANCELLED, WalletFamily.METAMASK],
      ['success', WalletFamily.RABBY],
    ]);
  });

  it('offers no change of wallet after an error when only one wallet is known', async () => {
    const rabby = simulatedWallet();
    rabby.answer('eth_requestAccounts', () => {
      throw new Error('Internal JSON-RPC error.');
    });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    expect(await screen.findByText('Internal JSON-RPC error.')).toBeInTheDocument();
    // one wallet: nothing to change to
    expect(screen.queryByText('Change wallet')).not.toBeInTheDocument();
  });

  it('starts a new search when the wallet is changed with only one wallet known', async () => {
    const rabby = simulatedWallet();
    const accounts = deferred<string[]>();
    rabby.answer('eth_requestAccounts', () => accounts.promise);
    const metaMask = simulatedWallet();
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));
    await screen.findByText('Please confirm the connection in Rabby Wallet.');
    undoAnnounce?.();
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });
    fireEvent.click(screen.getByText('Change wallet'));
    // the list of the last search had two wallets: the choice shows again
    expect(await screen.findByText('Choose your wallet', { selector: 'h2' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back'));
    expect(mockOnCancel).toHaveBeenCalled();
  });
});

describe('deadlines, errors and retry', () => {
  // Issue #1293: Rabby alone, the connection request never answered. The screen ends the wait by its deadline, says
  // which wallet did not answer and offers a retry; a retry while the wallet still holds the first request shows the
  // pending hint instead of waiting again.
  it('ends a connection request that never answers after two minutes and explains the pending one on retry', async () => {
    jest.useFakeTimers();
    const rabby = simulatedWallet('0x1', { isRabby: true });
    rabby.answer('eth_requestAccounts', () => new Promise(() => undefined));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await advance(400);
    expect(screen.getByText('Please confirm the connection in Rabby Wallet.')).toBeInTheDocument();

    await advance(WALLET_HINT_DELAY);
    expect(
      screen.getByText(
        'No window opened? Click the Rabby Wallet icon in the toolbar of your browser and check that Rabby Wallet is unlocked.',
      ),
    ).toBeInTheDocument();

    await advance(120_000 - WALLET_HINT_DELAY);
    expect(
      screen.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet, check that it is unlocked, then try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(metrics()[0]).toMatchObject({ outcome: K.TIMEOUT, phase: P.PERMISSION });

    rabby.answer('eth_requestAccounts', () => {
      throw { code: -32002, message: 'Request of type eth_requestAccounts already pending' };
    });
    fireEvent.click(screen.getByText('Try again'));
    await advance(0);

    // the pending-request hint of the earlier screen, shown and reported through ConnectError, with a retry
    expect(screen.getByText('Please confirm or close the pending request in your wallet.')).toBeInTheDocument();
    expect(screen.queryByText('Request of type eth_requestAccounts already pending')).not.toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
    expect(metrics()[1]).toMatchObject({ outcome: K.PENDING, retry: 1 });
    expect(mockLogin).not.toHaveBeenCalled();
    expect(rabby.methods().filter((m) => m === 'eth_requestAccounts')).toHaveLength(2);
  });

  it('never retries a signature by itself: a signature that never answers ends by its deadline', async () => {
    jest.useFakeTimers();
    const rabby = simulatedWallet();
    rabby.answer('personal_sign', () => new Promise(() => undefined));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await advance(400);
    await advance(0);
    expect(screen.getByText('Please sign the message in Rabby Wallet.')).toBeInTheDocument();
    await advance(120_000);
    await advance(0);

    // #2225: the wallet is unlocked and holds the signature request, so the text asks for an answer to it
    expect(
      screen.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet and confirm or reject the signature request, then try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/check that it is unlocked/)).not.toBeInTheDocument();
    expect(metrics()[0]).toMatchObject({ outcome: K.TIMEOUT, phase: P.SIGNING });
    await advance(600_000);
    expect(rabby.methods().filter((m) => m === 'personal_sign')).toHaveLength(1);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('ends a DFX request that never answers and writes no session for it', async () => {
    jest.useFakeTimers();
    const late = deferred<string>();
    loginRunsSteps(() => late.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();
    await advance(400);
    await advance(0);
    await advance(20_000);
    await advance(0);

    expect(screen.getByText('DFX did not answer in time. Please try again.')).toBeInTheDocument();
    late.resolve('token');
    await advance(0);
    expect(mockLoggedIn).toBe(false);
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('ends the session phase by its deadline when the session never applies', async () => {
    jest.useFakeTimers();
    mockLogin.mockResolvedValue(undefined);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();
    await advance(400);
    await advance(0);
    expect(screen.getByText('Loading your account …')).toBeInTheDocument();
    await advance(20_000);

    expect(screen.getByText('DFX did not answer in time. Please try again.')).toBeInTheDocument();
    expect(metrics()[0]).toMatchObject({ outcome: K.TIMEOUT, phase: P.SESSION });
  });

  it('explains the loss of the network while DFX is asked', async () => {
    const auth = deferred<string>();
    loginRunsSteps(() => auth.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();
    await screen.findByText('Signing in to DFX …');
    window.dispatchEvent(new Event('offline'));

    expect(
      await screen.findByText('You are offline. Check your internet connection and try again.'),
    ).toBeInTheDocument();
  });

  it('explains an expired challenge, a wallet without account and an unknown failure', async () => {
    loginRunsSteps(() => Promise.reject({ statusCode: 401, message: 'Challenge expired', code: 'CHALLENGE_EXPIRED' }));
    const rabby = simulatedWallet();
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    const { unmount } = renderScreen();
    expect(await screen.findByText('The sign-in request has expired. Please try again.')).toBeInTheDocument();
    unmount();

    rabby.answer('eth_requestAccounts', () => []);
    const second = renderScreen();
    expect(
      await screen.findByText('Rabby Wallet shared no account. Unlock Rabby Wallet and try again.'),
    ).toBeInTheDocument();
    second.unmount();

    rabby.answer('eth_requestAccounts', () => {
      throw undefined;
    });
    renderScreen();
    expect(await screen.findByText('Promise was rejected with a falsy value')).toBeInTheDocument();
  });

  it('shows the API text of a final error without a retry, and of another one with it', async () => {
    loginRunsSteps(() =>
      Promise.reject({
        statusCode: 403,
        message: 'The country of IP address is not allowed',
        code: 'IP_COUNTRY_NOT_ALLOWED',
      }),
    );
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    const { unmount } = renderScreen();

    expect(await screen.findByText('The country of IP address is not allowed')).toBeInTheDocument();
    expect(screen.queryByText('Try again')).not.toBeInTheDocument();
    expect(metrics()[0]).toMatchObject({ outcome: K.API, apiCode: 'IP_COUNTRY_NOT_ALLOWED' });
    unmount();

    loginRunsSteps(() => Promise.reject({ statusCode: 500 }));
    renderScreen();
    expect(await screen.findByText('An unexpected error occurred.')).toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
  });

  it('starts a retry only once for a double click: the button is gone once the new attempt runs', async () => {
    const rabby = simulatedWallet();
    rabby.answer('eth_requestAccounts', () => {
      throw new Error('Internal JSON-RPC error.');
    });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    const retryButton = await screen.findByText('Try again');
    rabby.answer('eth_requestAccounts', () => [ADDRESS]);
    fireEvent.click(retryButton);
    fireEvent.click(retryButton);

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(metrics().map((m) => m.outcome)).toEqual([K.UNKNOWN, 'success']);
    expect(rabby.methods().filter((m) => m === 'personal_sign')).toHaveLength(1);
  });
});

describe('cancel, closing and drift', () => {
  it('cancels a waiting signature: the screen goes back, the late signature signs nothing in', async () => {
    const rabby = simulatedWallet();
    const signature = deferred<string>();
    rabby.answer('personal_sign', () => signature.promise);
    let isCurrent: (() => boolean) | undefined;
    mockLogin.mockImplementation(async (...args: unknown[]) => {
      const steps = args[7] as LoginSteps;
      isCurrent = steps.isCurrent;
      await steps.run(P.SIGNING, () => (args[3] as (a: string, m: string) => Promise<string>)(ADDRESS, 'm'));
      setLoggedIn(true);
    });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await screen.findByText('Please sign the message in Rabby Wallet.');
    fireEvent.click(screen.getByText('Cancel'));

    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(isCurrent?.()).toBe(false);
    signature.resolve('0xlate');
    await act(() => Promise.resolve());
    expect(mockLoggedIn).toBe(false);
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: K.CANCELLED, phase: P.SIGNING })]);
  });

  it('goes back to the wallet selection, without an error, when the sign-in ends while the screen still waits', async () => {
    mockLogin.mockRejectedValue(new WalletLoginError(K.CANCELLED, P.AUTH));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();

    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: K.CANCELLED })]);
  });

  it('ends the attempt when the screen closes and uses nothing it still waits for', async () => {
    const auth = deferred<string>();
    loginRunsSteps(() => auth.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    const { unmount } = renderScreen();
    await screen.findByText('Signing in to DFX …');
    unmount();
    auth.resolve('token');
    await act(() => Promise.resolve());

    expect(mockLoggedIn).toBe(false);
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: K.CANCELLED, phase: P.AUTH })]);
  });

  it('stops when the account changes during the sign-in, before the signature reaches DFX', async () => {
    const rabby = simulatedWallet();
    const signature = deferred<string>();
    rabby.answer('personal_sign', () => signature.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await screen.findByText('Please sign the message in Rabby Wallet.');
    act(() => rabby.emit('accountsChanged', [OTHER]));

    expect(
      await screen.findByText(
        'The account in Rabby Wallet changed during the sign-in. Please try again with the account you want to use.',
      ),
    ).toBeInTheDocument();
    signature.resolve('0xsig');
    await act(() => Promise.resolve());
    expect(mockLoggedIn).toBe(false);
    expect(metrics()[0]).toMatchObject({ outcome: K.IDENTITY_CHANGED, phase: P.SIGNING });
  });

  it('stops when the network changes after the switch', async () => {
    const rabby = simulatedWallet();
    const signature = deferred<string>();
    rabby.answer('personal_sign', () => signature.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await screen.findByText('Please sign the message in Rabby Wallet.');
    act(() => rabby.emit('chainChanged', '0x89'));

    expect(
      await screen.findByText('The network in Rabby Wallet is not Ethereum. Please try again.'),
    ).toBeInTheDocument();
  });
});

describe('without any wallet and without metrics', () => {
  it('shows the install hint on a desktop browser after the discovery deadline', async () => {
    jest.useFakeTimers();
    renderScreen();
    await advance(4_000);

    fireEvent.click(screen.getByText('install MetaMask'));
    expect(mockOnCancel).toHaveBeenCalled();
    expect(metrics()[0]).toMatchObject({ outcome: K.NO_WALLET, phase: P.DISCOVERY, walletCount: 0 });
  });

  it('switches to WalletConnect on a mobile browser at once', async () => {
    jest.useFakeTimers();
    mockIsMobile = true;
    renderScreen();
    await advance(400);

    expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.WALLET_CONNECT);
    expect(metrics()[0]).toMatchObject({ mobile: true });
  });

  it('sends no metrics with walletLoginMetrics off', async () => {
    FeatureFlags.walletLoginMetrics = false;
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    renderScreen();

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('names no wallet before one is chosen', async () => {
    jest.useFakeTimers();
    renderScreen();
    expect(screen.getByText('Looking for wallets in your browser …')).toBeInTheDocument();
    await advance(4_000);
  });
});

// #2225, API blocked during login: a request that reached no server while the browser is online is no offline browser.
describe('the DFX API cannot be reached while the browser is online', () => {
  it.each([
    ['before the signature', P.CHALLENGE],
    ['after the signature', P.AUTH],
  ])(
    'says DFX cannot be reached %s, never offline, records an API failure and Try again signs in',
    async (_, phase) => {
      const unreachable = () => Promise.reject({ statusCode: 0, message: 'Network error' });
      mockLogin.mockImplementation(async (...args: unknown[]) => {
        const steps = args[7] as LoginSteps;
        await steps.run(P.CHALLENGE, () => (phase === P.CHALLENGE ? unreachable() : Promise.resolve({ message: 'm' })));
        await steps.run(P.SIGNING, () => (args[3] as (a: string, m: string) => Promise<string>)(ADDRESS, 'm'));
        await steps.run(P.AUTH, () => (phase === P.AUTH ? unreachable() : Promise.resolve('token')));
      });
      announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

      renderScreen();

      expect(
        await screen.findByText('DFX cannot be reached right now. Please try again in a moment.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/offline|internet connection/)).not.toBeInTheDocument();
      expect(metrics()).toEqual([expect.objectContaining({ outcome: K.API, phase })]);
      expect(metrics()[0]).not.toHaveProperty('apiCode');

      loginRunsSteps();
      fireEvent.click(screen.getByText('Try again'));
      await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
      expect(metrics().map((m) => [m.outcome, m.retry])).toEqual([
        [K.API, 0],
        ['success', 1],
      ]);
    },
  );
});

// #2225, test 6B: a signature request of the page before a reload may still be open in the wallet.
describe('a signature request of the page before a reload', () => {
  const NOTE = 'dfx.walletLogin.openSignatures';
  const STALE_TEXT =
    'Before the page was reloaded, a signature request was sent to Rabby Wallet. It may still be open there. Close it in Rabby Wallet, then continue here.';

  const FAMILIES: Record<string, string> = {
    'io.rabby': 'rabby',
    rabby: 'rabby',
    'io.metamask': 'metamask',
    metamask: 'metamask',
  };
  const RELOAD_TEXT = (wallet: string) =>
    `Before the page was reloaded, a signature request was sent to ${wallet}. It may still be open there. Close it in ${wallet}, then continue here.`;
  const THIS_LOAD_TEXT = (wallet: string) =>
    `A signature request sent to ${wallet} earlier was not answered yet. It may still be open there. Close it in ${wallet}, then continue here.`;

  // notes a request of an earlier page load for each wallet, as the page before the reload left them; each call is a
  // page load of its own, so a note decided on in one test is never the note of another one
  let earlierLoads = 0;
  function earlierRequest(wallet = 'io.rabby', at = Date.now() - 5_000, ...more: string[]): void {
    const load = `an-earlier-page-load-${++earlierLoads}`;
    const all = Object.fromEntries([wallet, ...more].map((w) => [w, { load, at, family: FAMILIES[w] }]));
    sessionStorage.setItem(NOTE, JSON.stringify(all));
  }

  function notes(): Record<string, { load: string; at: number; family: string }> {
    return JSON.parse(sessionStorage.getItem(NOTE) ?? '{}');
  }

  beforeEach(() => sessionStorage.removeItem(NOTE));
  afterEach(() => sessionStorage.removeItem(NOTE));

  it('asks to close it first, sends no second request until the visitor goes on, then signs in once', async () => {
    mockLoggedIn = true;
    earlierRequest();
    const rabby = simulatedWallet();
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent('Signature request still open');
    expect(screen.getByText(STALE_TEXT)).toBeInTheDocument();
    expect(rabby.methods()).toEqual(['eth_requestAccounts', 'eth_chainId']);
    // nothing is signed and the live session is not logged out before the visitor decided
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: K.PENDING, phase: P.CHAIN_READ, retry: 0 })]);

    fireEvent.click(screen.getByText('Continue'));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(rabby.methods().filter((m) => m === 'personal_sign')).toHaveLength(1);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
    expect(metrics().map((m) => [m.outcome, m.retry])).toEqual([
      [K.PENDING, 0],
      ['success', 1],
    ]);
    // the note of the earlier page load is gone; the answered request of this load left none
    expect(sessionStorage.getItem(NOTE)).toBeNull();
  });

  it('keeps going on after Continue even when the note cannot be removed', async () => {
    earlierRequest();
    const rabby = simulatedWallet();
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });
    renderScreen();
    await screen.findByText(STALE_TEXT);

    const remove = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => undefined);
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined);
    try {
      fireEvent.click(screen.getByText('Continue'));
      await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    } finally {
      remove.mockRestore();
      setItem.mockRestore();
    }
    expect(screen.queryByText(STALE_TEXT)).not.toBeInTheDocument();
  });

  it('offers Back and Change wallet, and asks nothing of a wallet that holds no request of the earlier page', async () => {
    earlierRequest();
    const metaMask = simulatedWallet();
    const rabby = simulatedWallet();
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));
    await screen.findByText(STALE_TEXT);

    fireEvent.click(screen.getByText('Change wallet'));
    fireEvent.click(await screen.findByRole('button', { name: /MetaMask/ }));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(rabby.methods()).not.toContain('personal_sign');
    expect(metaMask.methods()).toContain('personal_sign');
    // the request of the earlier page is still Rabby's: its note stays, and MetaMask's answered request left none
    expect(Object.keys(notes())).toEqual(['io.rabby']);
  });

  it('asks for a legacy wallet without rdns and icon by its family', async () => {
    earlierRequest('rabby');
    win.ethereum = simulatedWallet('0x1', { isRabby: true });

    renderScreen();

    expect(
      await screen.findByText(
        'Before the page was reloaded, a signature request was sent to Rabby. It may still be open there. Close it in Rabby, then continue here.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert').querySelector('img')).toBeNull();
  });

  it('goes back with Back and asks again on the next visit of the screen', async () => {
    earlierRequest();
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });

    const { unmount } = renderScreen();
    await screen.findByText(STALE_TEXT);
    fireEvent.click(screen.getByText('Back'));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogin).not.toHaveBeenCalled();
    unmount();

    renderScreen();
    expect(await screen.findByText(STALE_TEXT)).toBeInTheDocument();
  });

  it('does not ask for a note that is too old, of another wallet, or while only the chain of the session changes', async () => {
    earlierRequest('io.rabby', Date.now() - 11 * 60_000);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: simulatedWallet() });
    const first = renderScreen();
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    first.unmount();

    earlierRequest('io.metamask');
    act(() => setLoggedIn(false));
    const second = renderScreen();
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(2));
    second.unmount();

    earlierRequest();
    mockActiveWallet = WalletType.META_MASK;
    mockSession = { address: ADDRESS.toLowerCase() };
    renderScreen();
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(3));
    expect(mockSwitchBlockchain).toHaveBeenCalledWith('Ethereum');
    expect(screen.queryByText(STALE_TEXT)).not.toBeInTheDocument();
  });

  it('notes a signature request while it is open and removes the note with its answer, also a rejection', async () => {
    const rabby = simulatedWallet();
    const signature = deferred<string>();
    rabby.answer('personal_sign', () => signature.promise);
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await screen.findByText('Please sign the message in Rabby Wallet.');
    expect(notes()).toEqual({
      'io.rabby': { load: expect.stringMatching(/^[0-9a-f]{16}$/), at: expect.any(Number), family: 'rabby' },
    });
    expect(sessionStorage.getItem(NOTE)).not.toMatch(/0x|sign this/i);

    signature.reject({ code: 4001, message: 'User rejected the request.' });
    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem(NOTE)).toBeNull();
  });

  it('keeps the note of a signature that ran out of time, without asking again on a retry of the same page', async () => {
    jest.useFakeTimers();
    const rabby = simulatedWallet();
    let answersSignature = false;
    rabby.answer('personal_sign', () => (answersSignature ? '0xsignature' : new Promise(() => undefined)));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();
    await advance(400);
    await advance(0);
    expect(screen.getByText('Please sign the message in Rabby Wallet.')).toBeInTheDocument();
    await advance(120_000);
    await advance(0);
    expect(
      screen.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet and confirm or reject the signature request, then try again.',
      ),
    ).toBeInTheDocument();
    // the request may still be open in the wallet: the note stays for a reload
    expect(sessionStorage.getItem(NOTE)).not.toBeNull();

    answersSignature = true;
    fireEvent.click(screen.getByText('Try again'));
    await advance(0);
    await advance(0);
    expect(mockOnLogin).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(STALE_TEXT)).not.toBeInTheDocument();
  });

  function twoWallets() {
    const metaMask = simulatedWallet();
    const rabby = simulatedWallet();
    announce(
      { uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: metaMask },
      { uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby },
    );
    return { metaMask, rabby };
  }

  const signs = (wallet: Wallet) => wallet.methods().filter((m) => m === 'personal_sign').length;

  it('decides per wallet: Continue for one wallet never skips the request still open in another one', async () => {
    earlierRequest('io.rabby', Date.now() - 5_000, 'io.metamask');
    const { metaMask, rabby } = twoWallets();
    // the sign-in with Rabby fails after its signature, so the visitor changes the wallet
    loginRunsSteps(() => Promise.reject({ statusCode: 500, message: 'Server error' }));

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));
    await screen.findByText(RELOAD_TEXT('Rabby Wallet'));
    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Server error');
    expect(signs(rabby)).toBe(1);
    expect(Object.keys(notes())).toEqual(['io.metamask']);

    loginRunsSteps();
    fireEvent.click(screen.getByText('Change wallet'));
    fireEvent.click(await screen.findByRole('button', { name: /MetaMask/ }));

    // MetaMask's own request of the earlier page is still named, and nothing is sent to it yet
    expect(await screen.findByText(RELOAD_TEXT('MetaMask'))).toBeInTheDocument();
    expect(signs(metaMask)).toBe(0);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Continue'));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(signs(metaMask)).toBe(1);
    expect(signs(rabby)).toBe(1);
    expect(sessionStorage.getItem(NOTE)).toBeNull();
    expect(metrics().map((m) => [m.outcome, m.walletFamily])).toEqual([
      [K.PENDING, 'rabby'],
      [K.API, 'rabby'],
      [K.PENDING, 'metamask'],
      ['success', 'metamask'],
    ]);
  });

  it('goes on after Continue with exactly the wallet it named, never the pinned or another one', async () => {
    earlierRequest('io.rabby', Date.now() - 5_000, 'io.metamask');
    const { metaMask, rabby } = twoWallets();

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));
    await screen.findByText(RELOAD_TEXT('Rabby Wallet'));
    // another wallet is pinned meanwhile (another screen of the page): the decision still holds for Rabby alone
    act(() =>
      pinInjectedWallet({
        key: 'mm',
        name: 'MetaMask',
        rdns: 'io.metamask',
        family: WalletFamily.METAMASK,
        source: WalletSource.EIP6963,
        provider: metaMask as never,
      }),
    );
    fireEvent.click(screen.getByText('Continue'));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(metaMask.request).not.toHaveBeenCalled();
    expect(signs(rabby)).toBe(1);
    expect(pinnedInjectedWallet()?.provider).toBe(rabby);
    // MetaMask's note stays for its own decision
    expect(Object.keys(notes())).toEqual(['io.metamask']);
  });

  it('keeps the request of a legacy isMetaMask wallet named after Continue for the announced MetaMask', async () => {
    earlierRequest('io.metamask', Date.now() - 5_000, 'metamask');
    const announcedMetaMask = simulatedWallet();
    const legacy = simulatedWallet('0x1', { isMetaMask: true });
    win.ethereum = legacy;
    announce({ uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: announcedMetaMask });
    loginRunsSteps(() => Promise.reject({ statusCode: 500, message: 'Server error' }));

    renderScreen();
    // the wallet list keeps both: isMetaMask alone proves nothing
    const [announcedEntry] = await screen.findAllByRole('button', { name: /MetaMask/ });
    fireEvent.click(announcedEntry);
    await screen.findByText(RELOAD_TEXT('MetaMask'));
    fireEvent.click(screen.getByText('Continue'));
    await screen.findByText('Server error');
    expect(signs(announcedMetaMask)).toBe(1);
    expect(Object.keys(notes())).toEqual(['metamask']);

    loginRunsSteps();
    fireEvent.click(screen.getByText('Change wallet'));
    const entries = await screen.findAllByRole('button', { name: /MetaMask/ });
    expect(entries).toHaveLength(2);
    fireEvent.click(entries[1]);

    expect(await screen.findByText(RELOAD_TEXT('MetaMask'))).toBeInTheDocument();
    expect(legacy.methods()).not.toContain('personal_sign');
    fireEvent.click(screen.getByText('Continue'));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(signs(legacy)).toBe(1);
    expect(signs(announcedMetaMask)).toBe(1);
    expect(sessionStorage.getItem(NOTE)).toBeNull();
  });

  it('names the request when the reload finds the wallet the legacy way instead of by its announcement', async () => {
    earlierRequest('io.rabby');
    const rabby = simulatedWallet('0x1', { isRabby: true });
    win.ethereum = rabby;

    renderScreen();

    expect(await screen.findByText(RELOAD_TEXT('Rabby'))).toBeInTheDocument();
    expect(signs(rabby)).toBe(0);
    fireEvent.click(screen.getByText('Continue'));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(signs(rabby)).toBe(1);
    expect(sessionStorage.getItem(NOTE)).toBeNull();
  });

  it('names the request when the reload finds the wallet by its announcement instead of the legacy way', async () => {
    earlierRequest('rabby');
    const rabby = simulatedWallet('0x1', { isRabby: true });
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    renderScreen();

    expect(await screen.findByText(RELOAD_TEXT('Rabby Wallet'))).toBeInTheDocument();
    expect(signs(rabby)).toBe(0);
  });

  it('names a request of this page that is still open after Cancel, before a second one goes to the wallet', async () => {
    const rabby = simulatedWallet();
    rabby.answer('personal_sign', () => new Promise(() => undefined));
    announce({ uuid: 'rb', name: 'Rabby Wallet', rdns: 'io.rabby', provider: rabby });

    const first = renderScreen();
    await screen.findByText('Please sign the message in Rabby Wallet.');
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    first.unmount();

    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent('Signature request still open');
    expect(screen.getByText(THIS_LOAD_TEXT('Rabby Wallet'))).toBeInTheDocument();
    expect(signs(rabby)).toBe(1);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    rabby.answer('personal_sign', () => '0xsignature');
    fireEvent.click(screen.getByText('Continue'));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(signs(rabby)).toBe(2);
  });

  it('names a request of this page still open after a change of wallet back to the same wallet', async () => {
    const { metaMask, rabby } = twoWallets();
    rabby.answer('personal_sign', () => new Promise(() => undefined));

    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));
    await screen.findByText('Please sign the message in Rabby Wallet.');
    fireEvent.click(screen.getByText('Change wallet'));
    fireEvent.click(await screen.findByRole('button', { name: /Rabby Wallet/ }));

    expect(await screen.findByText(THIS_LOAD_TEXT('Rabby Wallet'))).toBeInTheDocument();
    expect(signs(rabby)).toBe(1);

    // the other wallet holds nothing and signs at once
    fireEvent.click(screen.getByText('Change wallet'));
    fireEvent.click(await screen.findByRole('button', { name: /MetaMask/ }));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(signs(metaMask)).toBe(1);
    expect(signs(rabby)).toBe(1);
    expect(Object.keys(notes())).toEqual(['io.rabby']);
  });

  it('has its texts in every catalog', () => {
    for (const catalog of [de, fr, itLang]) {
      const home = (catalog as Record<string, Record<string, string>>)['screens/home'];
      for (const text of [...Object.values(OPEN_SIGNATURE_TEXT), 'Signature request still open']) {
        expect(home[text]).toBeTruthy();
        expect(home[text].match(/{{\w+}}/g)?.sort()).toEqual(text.match(/{{\w+}}/g)?.sort());
      }
    }
  });
});

describe('errorText', () => {
  const text = (kind: WalletLoginErrorKind, phase: WalletLoginPhase) => errorText(new WalletLoginError(kind, phase));

  it('explains every typed error by its phase', () => {
    // a rejection goes back to the wallet selection; a pending request shows the reported hint of ConnectError
    expect(text(K.REJECTED, P.CHAIN_ADD)).toBeUndefined();
    expect(text(K.PENDING, P.PERMISSION)).toBeUndefined();
    expect(text(K.TIMEOUT, P.DISCOVERY)).toBe('No wallet answered. Check that your wallet extension is on.');
    expect(text(K.TIMEOUT, P.PERMISSION)).toBe(
      '{{wallet}} did not answer in time. Open {{wallet}}, check that it is unlocked, then try again.',
    );
    expect(text(K.TIMEOUT, P.CHAIN_SWITCH)).toBe(
      '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the network change, then try again.',
    );
    expect(text(K.TIMEOUT, P.SIGNING)).toBe(
      '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the signature request, then try again.',
    );
    expect(text(K.TIMEOUT, P.LOGOUT)).toBe('DFX did not answer in time. Please try again.');
    expect(text(K.OFFLINE, P.CHALLENGE)).toContain('offline');
    expect(text(K.UNREACHABLE, P.CHALLENGE)).toBe('DFX cannot be reached right now. Please try again in a moment.');
    expect(text(K.EXPIRED, P.AUTH)).toContain('expired');
    expect(text(K.API, P.AUTH)).toBeUndefined();
    expect(text(K.UNKNOWN, P.AUTH)).toBeUndefined();
    expect(text(K.CANCELLED, P.AUTH)).toBeUndefined();
    expect(text(K.NO_WALLET, P.DISCOVERY)).toBeUndefined();
    expect(text(K.UNAUTHORIZED, P.SIGNING)).toBe(UNAUTHORIZED_TEXT);
  });
});

const UNAUTHORIZED_TEXT =
  '{{wallet}} has not allowed DFX to use your account on {{network}}. Connect {{wallet}} again and confirm your account, then sign the message.';

// #2225 follow-up, MetaMask 13.61 measured on DEV: a network the wallet adds for the site (wallet_addEthereumChain) is
// granted without the site's account, so personal_sign on it fails at once with 4100 and no window. The simulated
// wallet keeps MetaMask's permission per network: wallet_requestPermissions grants the confirmed account on every
// network of the site.
describe('a wallet that has not authorized the account on a network it just added', () => {
  const MM_UNAUTHORIZED = {
    code: 4100,
    message: 'The requested account and/or method has not been authorized by the user.',
  };
  const NOTE = 'dfx.walletLogin.openSignatures';

  function metaMask13({ confirms = [ADDRESS] as string[] | (() => never), keepsRefusing = false } = {}) {
    const wallet = simulatedWallet('0x1');
    let chain = '0x1';
    const known = new Set(['0x1']);
    // the accounts the site may use, per network (MetaMask's CAIP-25 scopes)
    const permitted = new Map<string, string[]>([['0x1', [ADDRESS]]]);
    let account = ADDRESS;

    wallet.answer('eth_chainId', () => chain);
    wallet.answer('eth_requestAccounts', () => [account]);
    wallet.answer('wallet_switchEthereumChain', (params) => {
      const target = (params as [{ chainId: string }])[0].chainId;
      if (!known.has(target)) throw { code: 4902, message: `Unrecognized chain ID "${target}".` };
      chain = target;
      return null;
    });
    wallet.answer('wallet_addEthereumChain', (params) => {
      const target = (params as [{ chainId: string }])[0].chainId;
      known.add(target);
      // granted automatically with the new network, but with no account
      if (!permitted.has(target)) permitted.set(target, []);
      chain = target;
      return null;
    });
    wallet.answer('wallet_requestPermissions', () => {
      if (typeof confirms === 'function') confirms();
      account = (confirms as string[])[0];
      if (!keepsRefusing) for (const network of permitted.keys()) permitted.set(network, [...(confirms as string[])]);
      return [{ parentCapability: 'eth_accounts' }];
    });
    wallet.answer('personal_sign', (params) => {
      const from = String((params as unknown[])[1]).toLowerCase();
      if (!(permitted.get(chain) ?? []).some((a) => a.toLowerCase() === from)) throw MM_UNAUTHORIZED;
      return '0xsignature';
    });
    return wallet;
  }

  const count = (wallet: Wallet, method: string) => wallet.methods().filter((m) => m === method).length;

  async function refusedAfterAdd(wallet: Wallet): Promise<void> {
    announce({ uuid: 'mm', name: 'MetaMask', rdns: 'io.metamask', provider: wallet });
    renderScreen({ blockchain: 'Polygon' });
    expect(
      await screen.findByText(
        'MetaMask has not allowed DFX to use your account on Polygon. Connect MetaMask again and confirm your account, then sign the message.',
      ),
    ).toBeInTheDocument();
  }

  it('explains the refusal instead of the raw wallet text, asks nothing on its own, then signs in once after Connect again', async () => {
    const wallet = metaMask13();
    await refusedAfterAdd(wallet);

    expect(screen.queryByText(/has not been authorized/)).not.toBeInTheDocument();
    expect(screen.queryByText('Try again')).not.toBeInTheDocument();
    expect(wallet.methods()).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
      'wallet_switchEthereumChain',
      'wallet_addEthereumChain',
      'eth_chainId',
      'personal_sign',
    ]);
    // the refused request opened nothing in the wallet, so no open signature request is noted
    expect(sessionStorage.getItem(NOTE)).toBeNull();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(metrics()).toEqual([expect.objectContaining({ outcome: 'unknown', phase: P.SIGNING, retry: 0 })]);

    fireEvent.click(screen.getByText('Connect MetaMask again'));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(count(wallet, 'wallet_requestPermissions')).toBe(1);
    expect(count(wallet, 'personal_sign')).toBe(2);
    // the wallet is on the added network already: it is neither added nor switched again
    expect(count(wallet, 'wallet_addEthereumChain')).toBe(1);
    expect(count(wallet, 'wallet_switchEthereumChain')).toBe(1);
    expect(signed).toBe('0xsignature');
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockLogin.mock.calls[1].slice(1, 3)).toEqual([ADDRESS, 'Polygon']);
    expect(metrics().map((m) => [m.outcome, m.phase, m.retry])).toEqual([
      ['unknown', P.SIGNING, 0],
      ['success', P.SESSION, 1],
    ]);
  });

  it('signs in with the account the visitor confirms in the wallet, and asks only that one to sign', async () => {
    const wallet = metaMask13({ confirms: [OTHER] });
    await refusedAfterAdd(wallet);

    fireEvent.click(screen.getByText('Connect MetaMask again'));

    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin.mock.calls[1][1]).toBe(OTHER);
    const signers = wallet.request.mock.calls
      .filter(([args]) => args.method === 'personal_sign')
      .map(([args]) => String(args.params[1]).toLowerCase());
    expect(signers).toEqual([ADDRESS.toLowerCase(), OTHER.toLowerCase()]);
  });

  it('goes back without a signature when the visitor rejects the confirmation in the wallet', async () => {
    const wallet = metaMask13({
      confirms: () => {
        throw { code: 4001, message: 'User rejected the request.' };
      },
    });
    await refusedAfterAdd(wallet);

    fireEvent.click(screen.getByText('Connect MetaMask again'));

    await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    expect(count(wallet, 'personal_sign')).toBe(1);
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(metrics().map((m) => [m.outcome, m.phase, m.retry])).toEqual([
      ['unknown', P.SIGNING, 0],
      [K.REJECTED, P.PERMISSION, 1],
    ]);
  });

  it('explains it again when the wallet still refuses after the confirmation, and never retries on its own', async () => {
    const wallet = metaMask13({ keepsRefusing: true });
    await refusedAfterAdd(wallet);

    fireEvent.click(screen.getByText('Connect MetaMask again'));

    await waitFor(() => expect(metrics()).toHaveLength(2));
    expect(screen.getByText('Connect MetaMask again')).toBeInTheDocument();
    expect(count(wallet, 'personal_sign')).toBe(2);
    expect(count(wallet, 'wallet_requestPermissions')).toBe(1);
    expect(mockOnLogin).not.toHaveBeenCalled();
    // Back and another wallet stay offered: the visitor is never held on the error
    expect(screen.getByText('Back')).toBeInTheDocument();
  });

  it('stops the reconfirmed attempt when the network changes before the signature is answered', async () => {
    const wallet = metaMask13();
    await refusedAfterAdd(wallet);
    const signature = deferred<string>();
    wallet.answer('personal_sign', () => signature.promise);

    fireEvent.click(screen.getByText('Connect MetaMask again'));
    await waitFor(() => expect(count(wallet, 'personal_sign')).toBe(2));
    act(() => wallet.emit('chainChanged', '0x1'));
    signature.resolve('0xlate');

    expect(await screen.findByText('The network in MetaMask is not Polygon. Please try again.')).toBeInTheDocument();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('asks again for the account the wallet shares with a wallet without wallet_requestPermissions', async () => {
    const wallet = metaMask13();
    wallet.answer('wallet_requestPermissions', () => {
      throw { code: -32601, message: 'The method "wallet_requestPermissions" does not exist / is not available.' };
    });
    await refusedAfterAdd(wallet);

    fireEvent.click(screen.getByText('Connect MetaMask again'));

    // such a wallet keeps refusing: the same explanation comes back, after exactly one more request of each kind
    await waitFor(() => expect(metrics()).toHaveLength(2));
    expect(count(wallet, 'eth_requestAccounts')).toBe(2);
    expect(count(wallet, 'personal_sign')).toBe(2);
    expect(screen.getByText('Connect MetaMask again')).toBeInTheDocument();
  });

  it('has its texts in every catalog with the same placeholders', () => {
    for (const catalog of [de, fr, itLang]) {
      const home = (catalog as Record<string, Record<string, string>>)['screens/home'];
      for (const key of [UNAUTHORIZED_TEXT, 'Connect {{wallet}} again']) {
        expect(home[key]).toBeTruthy();
        expect(new Set(home[key].match(/{{\w+}}/g))).toEqual(new Set(key.match(/{{\w+}}/g)));
      }
    }
  });
});
