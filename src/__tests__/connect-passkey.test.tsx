jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: { METAMASK: 'MetaMask', ALBY: 'Alby', WALLET_BROWSER: 'WalletBrowser', RABBY: 'Rabby' },
}));

const mockLogout = jest.fn(() => Promise.resolve());
const mockGetAuthToken = jest.fn((): string | undefined => undefined);
const mockReloadUser = jest.fn();
const mockIsUserLoading = jest.fn(() => false);
let mockCurrency: { name: string } | undefined;
let mockLocale = 'en-US';
const mockChangeCurrency = jest.fn();
function interpolate(text: string, values?: Record<string, string | number>): string {
  return text.replace(/{{(\w+)}}/g, (match, key: string) =>
    values?.[key] === undefined ? match : String(values[key]),
  );
}
const mockTranslate = jest.fn((_key: string, text: string, values?: Record<string, string | number>) =>
  interpolate(text, values),
);

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  Utils: { isJwt: () => false },
  useSessionContext: () => ({
    isInitialized: false,
    isLoggedIn: false,
    logout: () => mockLogout(),
    authenticate: () => undefined,
  }),
  useAuthContext: () => ({ getAuthToken: () => mockGetAuthToken() }),
  useUserContext: () => ({ reloadUser: () => mockReloadUser(), isUserLoading: mockIsUserLoading() }),
}));

const mockNavigate = jest.fn();
const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: { get: () => undefined, set: () => undefined, remove: () => undefined },
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: () => undefined }),
}));

jest.mock('browser-lang', () => ({
  __esModule: true,
  default: () => 'en',
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isInitialized: true, params: {}, setRedirectPath: () => undefined }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: mockTranslate,
    availableLanguages: [],
    locale: mockLocale,
    currency: mockCurrency,
    changeCurrency: mockChangeCurrency,
  }),
}));

jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr-code">{data}</div>,
}));

const mockCheckPasskeyPlatform = jest.fn(() => new Promise(() => undefined));
const mockRegister = jest.fn();
const mockLogin = jest.fn();
const mockRevoke = jest.fn();
const mockExport = jest.fn();
const mockVerify = jest.fn();
const mockWallets = jest.fn();
const mockCredentialStatus = jest.fn();
const mockDiagnostics = jest.fn();
const mockOpenInSystemBrowser = jest.fn();
const mockSetSession = jest.fn(() => Promise.resolve());
const mockWalletLogin = jest.fn(() => Promise.resolve());
let mockBuildLoginRing = (_mnemonic: unknown): { wipe: () => void } => {
  throw new Error('unexpected login ring');
};
const mockLoginSignerConstructed: unknown[][] = [];
const mockLoginSignerSigns: unknown[][] = [];
const mockBitcoinAddressCalls: unknown[][] = [];

const mockPasskeyDiagnosticCalls: { input: unknown; result: Record<string, unknown> }[] = [];

// Plain function, not jest.fn(). This Jest drops mock implementations in clearAllMocks.
function mockPasskeyDiagnostic(input: unknown): Record<string, unknown> {
  const source = input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const result: Record<string, unknown> = {};
  for (const key of ['stage', 'outcome', 'prf', 'os', 'clientCapabilities'] as const) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  mockPasskeyDiagnosticCalls.push({ input, result });
  return result;
}

// Plain constructors, not jest.fn(). This Jest drops mock implementations in clearAllMocks,
// which runs before every test and would remove register, login and the account routes.
jest.mock(
  '@dfx.swiss/wallet',
  () => ({
    RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
    checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
    openInSystemBrowser: (...args: unknown[]) => mockOpenInSystemBrowser(...args),
    KeyRing: {
      fromMnemonic: (mnemonic: unknown) => mockBuildLoginRing(mnemonic),
    },
    LoginAutoSigner: class LoginAutoSigner {
      readonly ring: unknown;
      constructor(ring: unknown, env: unknown) {
        this.ring = ring;
        mockLoginSignerConstructed.push([ring, env]);
      }
      sign(family: string, address: string, message: string): string {
        mockLoginSignerSigns.push([this.ring, family, address, message]);
        return 'signature';
      }
    },
    passkeyDiagnostic: (input: unknown) => mockPasskeyDiagnostic(input),
  }),
  { virtual: true },
);

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({
    setSession: (...args: unknown[]) => mockSetSession(...args),
    login: (...args: unknown[]) => mockWalletLogin(...args),
  }),
}));

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    login: (...args: unknown[]) => mockLogin(...args),
    register: (...args: unknown[]) => mockRegister(...args),
    revoke: (...args: unknown[]) => mockRevoke(...args),
    exportMnemonic: (...args: unknown[]) => mockExport(...args),
    verifyServerAddresses: (...args: unknown[]) => mockVerify(...args),
    wallets: (...args: unknown[]) => mockWallets(...args),
    credentialStatus: (...args: unknown[]) => mockCredentialStatus(...args),
    diagnostics: (...args: unknown[]) => mockDiagnostics(...args),
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children, full }: { children?: unknown; full?: boolean }) => (
    <div data-full={full ? 'true' : undefined}>{children}</div>
  ),
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} data-disabled={disabled ? 'true' : undefined}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'FULL' },
  StyledButtonColor: { GRAY: 'GRAY', RED: 'RED' },
}));

jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => <div data-testid="qr-code">{value}</div>,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { RP_IDS } from '@dfx.swiss/wallet';
import ConnectPasskey, { passkeyPlatformBlock, walletEnvForHost } from '../components/home/wallet/connect-passkey';
import PasskeyDesk from '../components/home/wallet/passkey-desk';
import {
  PASSKEY_GENERIC_ERROR,
  PASSKEY_IN_APP_BODY,
  PASSKEY_UNKNOWN_BODY,
  passkeyDismissed,
  passkeyMessage,
  passkeyOsTooOld,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeyShowIosHint,
  passkeyUnknownCredential,
} from '../components/home/wallet/passkey-host';
import * as passkeySession from '../components/home/wallet/passkey-session';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { WalletType } from '../contexts/wallet.context';

const SEED = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const GENERIC = 'Something went wrong. Please try again.';
const PRF = 'This passkey cannot hold a wallet on this device.';
const DID_NOT_UNLOCK = 'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';

async function expectFailedLogin(keys?: { wipe: jest.Mock }): Promise<void> {
  expect(await screen.findByRole('alert')).toHaveTextContent(DID_NOT_UNLOCK);
  expect(screen.getByText('Log in with your device')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
  expect(passkeySession.getOpenPasskey()).toBeUndefined();
  expect(mockLogout).not.toHaveBeenCalled();
  if (keys) expect(keys.wipe).toHaveBeenCalledTimes(1);
}
const IOS_HINT = "On iPhone, you'll find the compass or Safari icon at the top right.";

const BITCOIN_RECEIVE = 'tb1qunitreceive0000000000000000000000001';
const SPARK_RECEIVE = 'spark1unitreceive';

function addressRows(): HTMLElement[] {
  const list = screen.getByRole('heading', { name: 'Addresses' }).nextElementSibling;
  if (!list) throw new Error('Missing address list');
  return within(list).getAllByRole('listitem');
}

function bitcoinAddressRow(): HTMLElement {
  const rows = addressRows().filter((item) => within(item).queryByText('Bitcoin', { exact: true, selector: 'b' }));
  expect(rows).toHaveLength(1);
  return rows[0];
}

function ring(address: string) {
  return {
    evm: () => ({ address }),
    bitcoinAddress: (chain: number, index: number) => {
      mockBitcoinAddressCalls.push([chain, index]);
      return { address: BITCOIN_RECEIVE };
    },
    sparkIdentity: () => ({ address: SPARK_RECEIVE }),
    wipe: jest.fn(),
  };
}

function requireWallet() {
  const session = passkeySession.getOpenPasskey();
  if (!session?.wallet) throw new Error('expected an open passkey wallet');
  return { session, wallet: session.wallet };
}

function authResult(state: string, keys?: unknown, includeBitcoin = true) {
  return {
    accessToken: 'token',
    state,
    keys,
    wallet: {
      id: 7,
      credentialId: 'cred',
      status: 'Active',
      created: '2026-11-04',
      derivationVersion: 'V1',
      seedCheckAddress: SEED,
      backupEligible: false,
      backedUp: false,
      backupRequired: true,
      addresses: [
        { address: SEED, family: 'Evm', path: "m/44'/60'/0'/0/0", status: 'Active', blockchains: [] },
        ...(includeBitcoin
          ? [{ address: 'bc1qlogin', family: 'Bitcoin', path: "m/84'/0'/0'/0/0", status: 'Active', blockchains: [] }]
          : []),
      ],
    },
  };
}

function namedError(name: string, message = name): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function setUserAgent(value: string): () => void {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value });
  return () => {
    if (previous) Object.defineProperty(navigator, 'userAgent', previous);
    else delete (navigator as { userAgent?: string }).userAgent;
  };
}

function stubExecCommand(impl: () => boolean): { exec: jest.Mock; restore: () => void } {
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand');
  const exec = jest.fn(impl);
  Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: exec });
  return {
    exec,
    restore: () => {
      if (previous) Object.defineProperty(document, 'execCommand', previous);
      else delete (document as { execCommand?: Document['execCommand'] }).execCommand;
    },
  };
}

describe('ConnectPasskey', () => {
  beforeEach(() => {
    setOpenPasskey(undefined);
    localStorage.removeItem('dfx.wallet.currency');
    mockBuildLoginRing = () => {
      throw new Error('unexpected login ring');
    };
    jest.clearAllMocks();
    mockReloadUser.mockReset();
    mockIsUserLoading.mockReturnValue(false);
    mockPasskeyDiagnosticCalls.length = 0;
    mockTranslate.mockImplementation((_key, text, values) => interpolate(text, values));
    mockCurrency = undefined;
    mockLocale = 'en-US';
    mockLogout.mockResolvedValue(undefined);
    mockGetAuthToken.mockReturnValue(undefined);
    mockSetSession.mockResolvedValue(undefined);
    mockWalletLogin.mockImplementation(() => Promise.resolve());
    mockRevoke.mockResolvedValue({ id: 7, status: 'Lost' });
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
    mockOpenInSystemBrowser.mockReset();
  });

  function renderPasskey() {
    return render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={WalletType.PASSKEY}
        isConnect={false}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
  }

  async function goToChoice(): Promise<void> {
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Do you already have an account?')).toBeInTheDocument();
  }

  async function goToEmail(): Promise<void> {
    await goToChoice();
    fireEvent.click(screen.getByRole('button', { name: 'Open a new account' }));
    expect(await screen.findByText('Your email')).toBeInTheDocument();
  }

  it('uses an explicitly supplied handbook history fixture', async () => {
    window.__dfxHandbookPasskeyHistory = { items: [], hasMore: false, loadMore: async () => undefined };
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
      expect(await screen.findByText('No transactions yet.')).toBeInTheDocument();
    } finally {
      delete window.__dfxHandbookPasskeyHistory;
    }
  });

  it('uses an explicitly supplied handbook balance fixture', async () => {
    window.__dfxHandbookPasskeyBalance = { chf: 1234.5, eur: 1000 };
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
      expect(await screen.findByText('1,234')).toBeInTheDocument();
      expect(screen.getByText('.50')).toBeInTheDocument();
      expect(screen.getAllByText('Not available yet')).toHaveLength(1);
    } finally {
      delete window.__dfxHandbookPasskeyBalance;
    }
  });

  it('uses an explicitly supplied handbook assets fixture', async () => {
    window.__dfxHandbookPasskeyAssets = [
      { name: 'Bitcoin', amount: '0.1 BTC', chf: 6000, eur: 5800, network: 'Bitcoin' },
    ];
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show wallet' }));
      expect(screen.getByText('0.1 BTC')).toBeInTheDocument();
      expect(screen.getByText('CHF 6,000.00')).toBeInTheDocument();
    } finally {
      delete window.__dfxHandbookPasskeyAssets;
    }
  });

  it('uses an explicitly supplied handbook receive error', async () => {
    window.__dfxHandbookPasskeyReceiveError = 'spark';
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show wallet' }));
      expect(screen.getByTitle(SEED)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' })).toBeInTheDocument();
      expect(screen.getByTitle(BITCOIN_RECEIVE)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy address Bitcoin' })).toBeInTheDocument();
      expect(screen.getByText('Lightning (Spark)')).toBeInTheDocument();
      expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
      expect(screen.queryByTitle(SPARK_RECEIVE)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copy address Lightning (Spark)' })).not.toBeInTheDocument();
    } finally {
      delete window.__dfxHandbookPasskeyReceiveError;
    }
  });

  it('shows the spark address when no handbook receive error is set', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show wallet' }));
    expect(screen.getByTitle(SPARK_RECEIVE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy address Lightning (Spark)' })).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
  });

  it('does not use a handbook fixture when NODE_ENV is production', () => {
    const previous = process.env.NODE_ENV;
    window.__dfxHandbookPasskeyHistory = { items: [], hasMore: false, loadMore: async () => undefined };
    window.__dfxHandbookPasskeyBalance = { chf: 1234.5, eur: 1000 };
    window.__dfxHandbookPasskeyAssets = [
      { name: 'Bitcoin', amount: '0.1 BTC', chf: 6000, eur: 5800, network: 'Bitcoin' },
    ];
    window.__dfxHandbookPasskeyReceiveError = 'spark';
    process.env.NODE_ENV = 'production';
    try {
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      renderPasskey();
      expect(screen.getAllByText('Not available yet')).toHaveLength(2);
      expect(screen.queryByText('No transactions yet.')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      expect(screen.queryByText('0.1 BTC')).not.toBeInTheDocument();
      expect(screen.getByTitle(SPARK_RECEIVE)).toBeInTheDocument();
      expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
    } finally {
      process.env.NODE_ENV = previous;
      delete window.__dfxHandbookPasskeyHistory;
      delete window.__dfxHandbookPasskeyBalance;
      delete window.__dfxHandbookPasskeyAssets;
      delete window.__dfxHandbookPasskeyReceiveError;
    }
  });

  it('places the desk in a full-width stack', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    renderPasskey();
    expect(screen.getByRole('main').parentElement).toHaveAttribute('data-full', 'true');
    expect(screen.getByRole('main')).toHaveClass('w-full', 'max-w-[560px]');
  });

  it('shows a balance placeholder or the supplied balance and opens send', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.getAllByText('Not available yet')).toHaveLength(2);
    view.rerender(
      <PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} balance={{ chf: 1234.5, eur: 1000 }} />,
    );
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('.50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('dialog', { name: 'Send' })).toBeInTheDocument();
  });

  it('changes both balance and asset currency locally without a DFX user', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(
      <PasskeyDesk
        onCancel={mockOnCancel}
        onRevoked={mockOnSwitch}
        balance={{ chf: 100, eur: 90 }}
        assets={[{ name: 'Bitcoin', amount: '1 BTC', chf: 100, eur: 90 }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.getByText('CHF 100.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('90')).toBeInTheDocument();
    expect(screen.getByText('EUR 90.00')).toBeInTheDocument();
    expect(mockChangeCurrency).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'CHF' }));
    expect(screen.getByText('CHF 100.00')).toBeInTheDocument();
  });

  it('formats asset values with the same locale as the balance', () => {
    mockLocale = 'de-DE';
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(
      <PasskeyDesk
        onCancel={mockOnCancel}
        onRevoked={mockOnSwitch}
        balance={{ chf: 1234.5, eur: 1000 }}
        assets={[{ name: 'Bitcoin', amount: '1 BTC', chf: 1234.5, eur: 1000 }]}
      />,
    );
    expect(screen.getByText('1.234')).toBeInTheDocument();
    expect(screen.getByText(',50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.getByText('CHF 1.234,50')).toBeInTheDocument();
  });

  it('stores wallet currency without calling changeCurrency', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockChangeCurrency).not.toHaveBeenCalled();
    expect(localStorage.getItem('dfx.wallet.currency')).toBe('EUR');
    view.rerender(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'CHF' }));
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockChangeCurrency).not.toHaveBeenCalled();
  });

  it('does not call changeCurrency when selecting EUR', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockChangeCurrency).not.toHaveBeenCalled();
  });

  it('restores the wallet currency independently of the account currency', () => {
    mockCurrency = { name: 'EUR' };
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    view.unmount();
    mockCurrency = { name: 'CHF' };
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('uses CHF for invalid or unavailable storage and retains an in-memory choice', () => {
    localStorage.setItem('dfx.wallet.currency', 'USD');
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    view.unmount();
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage');
    });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage');
    });
    try {
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
      expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it('leaves buy, sell and swap on the desk and still shows assets and send', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(
      <PasskeyDesk
        onCancel={mockOnCancel}
        onRevoked={mockOnSwitch}
        assets={[{ name: 'Bitcoin', amount: '1 BTC', chf: 100, eur: 90, network: 'Bitcoin' }]}
      />,
    );
    for (const name of ['Buy', 'Sell', 'Swap']) {
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('dialog', { name: 'Send' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.getByText('1 BTC')).toBeInTheDocument();
    expect(screen.getByText('CHF 100.00')).toBeInTheDocument();
  });

  it('dismisses a toast after 4000 milliseconds', () => {
    jest.useFakeTimers();
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
      act(() => jest.advanceTimersByTime(3999));
      expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      view.unmount();
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
      jest.useRealTimers();
    }
  });

  it('restarts the toast timeout when a newer toast replaces it', () => {
    jest.useFakeTimers();
    let messages = 0;
    mockTranslate.mockImplementation((_namespace, text) =>
      text === 'Clipboard is not available.' ? `Message ${++messages}` : text,
    );
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(screen.getByRole('status')).toHaveTextContent('Message 1');
      act(() => jest.advanceTimersByTime(3000));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(screen.getByRole('status')).toHaveTextContent('Message 2');
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.getByRole('status')).toHaveTextContent('Message 2');
      act(() => jest.advanceTimersByTime(3000));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      view.unmount();
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
      jest.useRealTimers();
    }
  });

  it('dismisses a clicked toast and cancels its timeout', () => {
    jest.useFakeTimers();
    const clear = jest.spyOn(global, 'clearTimeout');
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      fireEvent.click(screen.getByRole('status'));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(clear).toHaveBeenCalledTimes(1);
      act(() => jest.advanceTimersByTime(4000));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      view.unmount();
      clear.mockRestore();
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
      jest.useRealTimers();
    }
  });

  it('clears a pending toast timeout when the desk unmounts', () => {
    jest.useFakeTimers();
    const clear = jest.spyOn(global, 'clearTimeout');
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
      view.unmount();
      expect(clear).toHaveBeenCalledTimes(1);
      act(() => jest.advanceTimersByTime(4000));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      clear.mockRestore();
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
      jest.useRealTimers();
    }
  });

  it('copies a listed address and reports clipboard failure', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('clipboard denied'));
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Address copied');
      expect(writeText).toHaveBeenCalledWith(SEED);
      expect(screen.getByTitle(SEED)).toHaveClass("[font-feature-settings:'calt'_0]");
      expect(screen.queryByTitle('bc1qlogin')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('status'));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(await screen.findByRole('status')).toHaveTextContent('clipboard denied');
      expect(mockTranslate).toHaveBeenCalledWith('screens/home', 'clipboard denied');
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
    }
  });

  it.each(['missing', 'throws'] as const)('reports a %s clipboard without throwing', async (mode) => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn(() => {
      throw new Error('clipboard denied');
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: mode === 'missing' ? undefined : { writeText },
    });
    try {
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address Ethereum & EVM' }));
      expect(await screen.findByRole('status')).toHaveTextContent(
        mode === 'missing' ? 'Clipboard is not available.' : 'clipboard denied',
      );
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
    }
  });

  it('labels Spark and EVM addresses and displays supplied EUR values', () => {
    mockTranslate.mockImplementation((_namespace, text) => {
      if (text === 'Lightning (Spark)') return 'Spark translated';
      if (text === 'Ethereum & EVM') return 'EVM translated';
      if (text === 'Copy address') return 'Copy translated';
      return text;
    });
    localStorage.setItem('dfx.wallet.currency', 'EUR');
    const session = authResult('unlocked', ring(SEED));
    session.wallet.addresses.push({
      address: 'spark1example',
      family: 'Spark',
      path: 'm/1',
      status: 'Active',
      blockchains: [],
    });
    setOpenPasskey(session as unknown as OpenPasskey);
    render(
      <PasskeyDesk
        onCancel={mockOnCancel}
        onRevoked={mockOnSwitch}
        assets={[{ name: 'Ether', amount: '1 ETH', chf: 100, eur: 90 }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.getByText('Spark translated')).toBeInTheDocument();
    expect(screen.getByText('EVM translated')).toBeInTheDocument();
    expect(screen.getByText('EUR 90.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy translated Spark translated' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy translated EVM translated' })).toBeInTheDocument();
    expect(addressRows()).toHaveLength(3);
    const bitcoinRow = bitcoinAddressRow();
    expect(within(bitcoinRow).getByTitle(BITCOIN_RECEIVE)).toBeInTheDocument();
    expect(within(bitcoinRow).getByRole('button', { name: 'Copy translated Bitcoin' })).toBeEnabled();
    expect(within(bitcoinRow).queryByRole('button', { name: 'Connect again' })).not.toBeInTheDocument();
    expect(within(bitcoinRow).queryByText('Not connected yet')).not.toBeInTheDocument();
    expect(screen.getByTitle(SPARK_RECEIVE)).toBeInTheDocument();
    expect(screen.queryByTitle('spark1example')).not.toBeInTheDocument();
    expect(screen.queryByTitle('bc1qlogin')).not.toBeInTheDocument();
  });

  it('shows no receive rows when the open session has no keys', () => {
    setOpenPasskey(authResult('unlocked') as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.queryByTitle(SEED)).not.toBeInTheDocument();
    expect(screen.queryByTitle('bc1qlogin')).not.toBeInTheDocument();
    expect(screen.queryByTitle(BITCOIN_RECEIVE)).not.toBeInTheDocument();
    expect(screen.queryByTitle(SPARK_RECEIVE)).not.toBeInTheDocument();
  });

  it('reports SDK errors inside the open settings dialog', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    mockCredentialStatus.mockRejectedValueOnce(new Error('status unavailable'));
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    expect(await screen.findByText('status unavailable')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toContainElement(screen.getByText('status unavailable'));
  });

  it('keeps settings open and shows a pending action error when dialog changes are disabled', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let reject: (error: Error) => void = () => undefined;
    mockDiagnostics.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
    const block = screen.getByRole('button', { name: 'Block passkey' });
    const words = screen.getByRole('button', { name: /Export recovery phrase/ });
    expect(block).toBeDisabled();
    expect(words).toBeDisabled();
    fireEvent.click(block);
    fireEvent.click(words);
    await act(async () => reject(new Error('diagnostic failed')));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toContainElement(screen.getByText('diagnostic failed'));
    expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
  });

  it('ignores a block request during the synchronous start of another action', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const block = screen.getByRole('button', { name: 'Block passkey' });
    mockCheckPasskeyPlatform.mockImplementation(() => {
      expect(block).toBeEnabled();
      fireEvent.click(block);
      expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
      return { available: true, prf: 'yes' };
    });
    mockDiagnostics.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
    expect(await screen.findByText('Diagnostic recorded.')).toBeInTheDocument();
  });

  it('returns focus to settings trigger after closing the block dialog', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    const settings = screen.getByRole('button', { name: 'Settings' });
    settings.focus();
    fireEvent.click(settings);
    const block = screen.getByRole('button', { name: 'Block passkey' });
    block.focus();
    fireEvent.click(block);
    expect(screen.getByRole('dialog', { name: 'Block passkey' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
    expect(settings).toHaveFocus();
  });

  it.each(['wallet', 'credential', 'token', 'missing'] as const)(
    'does not apply a late refresh after a %s change',
    async (change) => {
      const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
      setOpenPasskey(session);
      let finish: (value: unknown) => void = () => undefined;
      mockWallets.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
      const next = {
        ...session,
        accessToken: change === 'token' ? 'new-token' : session.accessToken,
        wallet: {
          ...session.wallet,
          id: change === 'wallet' ? 8 : session.wallet.id,
          credentialId: change === 'credential' ? 'other-credential' : session.wallet.credentialId,
        },
      };
      act(() => setOpenPasskey(change === 'missing' ? undefined : next));
      const before = passkeySession.getOpenPasskey();
      await act(async () => finish([{ ...session.wallet, backupSeenDate: 'old-result' }]));
      expect(passkeySession.getOpenPasskey()).toBe(before);
    },
  );

  it('applies a late refresh to the same session after the desk unmounts', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let finish: (value: unknown) => void = () => undefined;
    mockWallets.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    view.unmount();
    await act(async () => finish([{ ...session.wallet, backupSeenDate: 'old-result' }]));
    const open = passkeySession.getOpenPasskey();
    expect(open?.wallet?.backupSeenDate).toBe('old-result');
    expect(open?.wallet?.id).toBe(session.wallet.id);
    expect(open?.accessToken).toBe(session.accessToken);
  });

  it('does not show a verification result after the session changes during verification', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    const next = { ...session, wallet: { ...session.wallet, credentialId: 'new-credential' } };
    mockVerify.mockImplementationOnce(() => {
      setOpenPasskey(next);
      return [{ family: 'Evm', address: SEED, matches: true }];
    });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    await waitFor(() => expect(mockVerify).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('1 / 1 addresses match')).not.toBeInTheDocument();
    expect(passkeySession.getOpenPasskey()).toBe(next);
  });

  it('keeps settings open for a pending passkey status', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let finish: (value: unknown) => void = () => undefined;
    mockCredentialStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    expect(screen.getByRole('button', { name: 'Receive' })).toBeDisabled();
    await act(async () => finish([{ credentialId: 'cred', status: 'Active' }]));
    expect(screen.getByText('cred: Active')).toBeInTheDocument();
  });

  it('disables Use another passkey during a pending status check and keeps the open session and its keys', async () => {
    const keys = ring(SEED);
    const session = authResult('unlocked', keys) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let finish: (value: unknown) => void = () => undefined;
    mockCredentialStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    expect(mockCredentialStatus).toHaveBeenCalledWith(['cred']);
    expect(screen.getByRole('button', { name: 'Use another passkey' })).toBeDisabled();
    expect(passkeySession.getOpenPasskey()).toBe(session);
    expect(keys.wipe).not.toHaveBeenCalled();
    await act(async () => finish([{ credentialId: 'cred', status: 'Active' }]));
  });

  it('ignores passkey status after the desk unmounts', async () => {
    const react = jest.requireActual<typeof import('react')>('react');
    const originalUseState = react.useState;
    const staleWrite = jest.fn();
    const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
      const [value, setValue] = originalUseState<unknown>(initial);
      return [
        value,
        (next: unknown) => {
          if (next === 'cred: Active' || next === 'status') staleWrite(next);
          setValue(next);
        },
      ];
    }) as typeof react.useState);
    try {
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      let finish: (value: unknown) => void = () => undefined;
      mockCredentialStatus.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
      view.unmount();
      await act(async () => finish([{ credentialId: 'cred', status: 'Active' }]));
      expect(staleWrite).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['success', 'error'] as const)('discards a diagnostic %s after the desk unmounts', async (outcome) => {
    const react = jest.requireActual<typeof import('react')>('react');
    const originalUseState = react.useState;
    const staleWrite = jest.fn();
    const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
      const [value, setValue] = originalUseState<unknown>(initial);
      return [
        value,
        (next: unknown) => {
          if (next === 'Diagnostic recorded.' || next === 'late diagnostic error') staleWrite(next);
          setValue(next);
        },
      ];
    }) as typeof react.useState);
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      let finish: () => void = () => undefined;
      let fail: (error: Error) => void = () => undefined;
      mockDiagnostics.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            finish = resolve;
            fail = reject;
          }),
      );
      const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
      await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => {
        if (outcome === 'success') finish();
        else fail(new Error('late diagnostic error'));
      });
      expect(staleWrite).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['close', 'another', 'revoke'] as const)('clears address checks on %s', async (action) => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    mockVerify.mockReturnValueOnce([{ family: 'Evm', address: SEED, matches: true }]);
    mockRevoke.mockResolvedValueOnce({ id: 7, status: 'Lost' });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    expect(await screen.findByText('1 / 1 addresses match')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use another passkey' })).toBeEnabled());
    if (action === 'close') {
      fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    } else if (action === 'another') {
      fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
      act(() => setOpenPasskey(session));
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
      await waitFor(() => expect(passkeySession.getOpenPasskey()).toBeUndefined());
      act(() => setOpenPasskey(session));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByText('1 / 1 addresses match')).not.toBeInTheDocument();
  });

  it('keeps settings open and disables both close buttons while a diagnostic is pending', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let finish: () => void = () => undefined;
    mockDiagnostics.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(2);
    screen.getAllByRole('button', { name: 'Close' }).forEach((button) => expect(button).toBeDisabled());
    fireEvent.keyDown(document, { key: 'Escape' });
    if (!dialog.parentElement) throw new Error('Missing backdrop');
    fireEvent.mouseDown(dialog.parentElement);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(mockOnCancel).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(await screen.findByText('Diagnostic recorded.')).toBeInTheDocument();
  });

  it('shows an asynchronous export error in the recovery dialog', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    mockExport.mockRejectedValueOnce(new Error('export failed'));
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Export recovery phrase' });
    expect(await screen.findByText('export failed')).toBeInTheDocument();
    expect(dialog).toContainElement(screen.getByText('export failed'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a revocation failure in the still-open dialog', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let fail: (error: Error) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(screen.getByRole('button', { name: 'Receive' })).toBeDisabled();
    await act(async () => fail(new Error('late revoke error')));
    expect(screen.getByRole('dialog', { name: 'Block passkey' })).toBeInTheDocument();
    expect(screen.getByText('late revoke error')).toBeInTheDocument();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it.each([7, 8])('keeps the wallet open when revocation returns Active for wallet %s', async (id) => {
    const keys = ring(SEED);
    const session = authResult('unlocked', keys) as unknown as OpenPasskey;
    setOpenPasskey(session);
    mockRevoke.mockResolvedValueOnce({ id, status: 'Active' });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The passkey was not blocked. Please try again.');
    expect(screen.getByLabelText('I understand that this cannot be undone.')).toBeChecked();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Block', exact: true })).toBeEnabled());
    expect(screen.queryByText(/That passkey is now blocked/)).not.toBeInTheDocument();
    expect(passkeySession.getOpenPasskey()).toBe(session);
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it.each(['changed', 'unmounted'] as const)('does not show an Active result after the desk is %s', async (change) => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let finish: (value: { id: number; status: string }) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    const replacement = { ...session, wallet: { ...session.wallet, credentialId: 'other' } };
    if (change === 'unmounted') view.unmount();
    else act(() => setOpenPasskey(replacement));
    await act(async () => finish({ id: 7, status: 'Active' }));
    expect(screen.queryByText('The passkey was not blocked. Please try again.')).not.toBeInTheDocument();
    expect(passkeySession.getOpenPasskey()).toBe(change === 'unmounted' ? session : replacement);
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('does not close a newer dialog after late passkey revocation', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let finish: (value: unknown) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    view.unmount();
    act(() => setOpenPasskey({ ...session, wallet: { ...session.wallet, id: 8 } }));
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await act(async () => finish({ id: 7, status: 'Lost' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('clears the same session after late passkey revocation', async () => {
    const keys = ring(SEED);
    setOpenPasskey(authResult('unlocked', keys) as unknown as OpenPasskey);
    let finish: (value: unknown) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    view.unmount();
    await act(async () => finish({ id: 7, status: 'Lost' }));
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(mockOnSwitch).toHaveBeenCalledTimes(1);
  });

  it('does not wipe a session that disappeared during revocation', async () => {
    const keys = ring(SEED);
    setOpenPasskey(authResult('unlocked', keys) as unknown as OpenPasskey);
    let finish: (value: { id: number }) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise<{ id: number }>((resolve) => {
          finish = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    act(() => setOpenPasskey(undefined));
    await act(async () => finish({ id: 7 }));
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('clears a revoked session that has no keys', async () => {
    setOpenPasskey(authResult('unlocked') as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    await waitFor(() => expect(passkeySession.getOpenPasskey()).toBeUndefined());
    expect(mockOnSwitch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('preserves a replacement credential during revocation (unmounted: %s)', async (unmount) => {
    const keys = ring(SEED);
    const session = authResult('unlocked', keys) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let finish: (value: unknown) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    if (unmount) view.unmount();
    const replacement = { ...session, wallet: { ...session.wallet, credentialId: 'other' } };
    act(() => setOpenPasskey(replacement));
    await act(async () => finish({ id: 7, status: 'Lost' }));
    expect(passkeySession.getOpenPasskey()).toBe(replacement);
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('shows each verified address and marks mismatches red', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    mockVerify.mockReturnValue([
      { family: 'Bitcoin', address: 'bc1q12345678901234567890', matches: true },
      { family: 'Evm', address: SEED, matches: false },
    ]);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    expect(await screen.findByText('1 / 2 addresses match')).toHaveClass('text-dfxRed-150');
    const bitcoin = screen.getByText(/Bitcoin.*Matches/);
    expect(bitcoin).toHaveClass('text-dfxGreen-300');
    expect(bitcoin).toHaveTextContent('bc1q123456…34567890');
    const evm = screen.getByText(/Ethereum & EVM.*Differs/);
    expect(evm).toHaveClass('text-dfxRed-150');
    expect(evm).toHaveTextContent(`${SEED.slice(0, 10)}…${SEED.slice(-8)}`);
  });

  it('does not abandon the session while an SDK action remains in progress', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let resolve: () => void = () => undefined;
    mockDiagnostics.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Use another passkey' })[0]);
    expect(passkeySession.getOpenPasskey()).toBeDefined();
    await act(async () => resolve());
    fireEvent.click(screen.getAllByRole('button', { name: 'Use another passkey' })[0]);
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
  });

  it('refuses to verify if the session has no keys before the handler starts', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const stale = jest.spyOn(passkeySession, 'getOpenPasskey').mockReturnValue({ ...session, keys: undefined });
    try {
      fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
      expect(mockVerify).not.toHaveBeenCalled();
      await act(async () => undefined);
    } finally {
      stale.mockRestore();
    }
  });

  it('discards a recovery export after the keys disappear and does not reveal it during a later export', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let resolveFirst: (words: string[]) => void = () => undefined;
    let resolveSecond: (words: string[]) => void = () => undefined;
    mockExport.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    mockExport.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolveSecond = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
    act(() => setOpenPasskey({ ...session, keys: undefined }));
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    await act(async () => resolveFirst(['old-secret']));
    expect(screen.queryByText('old-secret')).not.toBeInTheDocument();
    act(() => setOpenPasskey(session));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    expect(screen.queryByText('old-secret')).not.toBeInTheDocument();
    await act(async () => resolveSecond(['new-secret']));
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('new-secret');
    expect(screen.queryByText('old-secret')).not.toBeInTheDocument();
  });

  it('never writes recovery words after the keys disappear into React state', async () => {
    const react = jest.requireActual<typeof import('react')>('react');
    const originalUseState = react.useState;
    const forbiddenWrite = jest.fn();
    const observedWrite = jest.fn();
    const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
      const [value, setValue] = originalUseState<unknown>(initial);
      return [
        value,
        (next: unknown) => {
          if (Array.isArray(next)) observedWrite(next);
          if (Array.isArray(next) && next.includes('late-secret')) forbiddenWrite(next);
          setValue(next);
        },
      ];
    }) as typeof react.useState);
    try {
      const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
      setOpenPasskey(session);
      let resolveExport: (words: string[]) => void = () => undefined;
      mockExport.mockImplementationOnce(
        () =>
          new Promise<string[]>((resolve) => {
            resolveExport = resolve;
          }),
      );
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
      act(() => setOpenPasskey({ ...session, keys: undefined }));
      await act(async () => resolveExport(['late-secret']));
      expect(forbiddenWrite).not.toHaveBeenCalled();
      act(() => setOpenPasskey(session));
      mockExport.mockResolvedValueOnce(['valid-secret']);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
      expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('valid-secret');
      expect(observedWrite).toHaveBeenCalledWith(['valid-secret']);
    } finally {
      spy.mockRestore();
    }
  });

  it('discards a recovery export if keys are lost before it completes', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let resolveExport: (words: string[]) => void = () => undefined;
    mockExport.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolveExport = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
    act(() => setOpenPasskey({ ...session, wallet: { ...session.wallet, backupSeenDate: '2026-11-06' } }));
    expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
    act(() => setOpenPasskey(undefined));
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    await act(async () => resolveExport(['lost-secret']));
    expect(screen.queryByText('lost-secret')).not.toBeInTheDocument();
    act(() => setOpenPasskey(session));
    mockExport.mockResolvedValueOnce(['fresh-secret']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('fresh-secret');
    expect(screen.queryByText('lost-secret')).not.toBeInTheDocument();
  });

  it('discards recovery words when the key ring changes during export', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    let resolveExport: (words: string[]) => void = () => undefined;
    mockExport.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolveExport = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    act(() => setOpenPasskey({ ...session, keys: ring(OTHER) as unknown as OpenPasskey['keys'] }));
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    await act(async () => resolveExport(['old-key-secret']));
    expect(screen.queryByText('old-key-secret')).not.toBeInTheDocument();
  });

  it('clears already displayed recovery words as soon as the keys disappear', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    mockExport.mockResolvedValueOnce(['private-words']);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('private-words');
    act(() => setOpenPasskey({ ...session, keys: undefined }));
    expect(screen.queryByText('private-words')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
  });

  it('does not reopen recovery words if keys disappear when export starts', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    mockExport.mockImplementationOnce(async () => {
      setOpenPasskey({ ...session, keys: undefined });
      return ['unavailable-secret'];
    });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    expect(screen.queryByText('unavailable-secret')).not.toBeInTheDocument();
  });

  it('ignores a second recovery export while the export is starting', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const words = screen.getByRole('button', { name: /Export recovery phrase/ });
    mockExport.mockImplementationOnce(() => {
      fireEvent.click(words);
      return Promise.resolve(['alpha']);
    });
    fireEvent.click(words);
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    expect(mockExport).toHaveBeenCalledTimes(1);
  });

  it('does not export or open receive if the keys disappear before the click is processed', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const words = screen.getByRole('button', { name: /Export recovery phrase/ });
    act(() => {
      setOpenPasskey({ ...session, keys: undefined });
      fireEvent.click(words);
    });
    expect(mockExport).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    expect(screen.queryByRole('dialog', { name: 'Receive' })).not.toBeInTheDocument();
  });

  it('ignores receive and recovery words when the open session cannot be read', () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    const missing = jest.spyOn(passkeySession, 'getOpenPasskey');
    try {
      missing.mockReturnValueOnce(undefined);
      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      expect(screen.queryByRole('dialog', { name: 'Receive' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      missing.mockReturnValueOnce(undefined);
      fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
      expect(mockExport).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    } finally {
      missing.mockRestore();
    }
  });

  it('does not export recovery words when the session loses its keys before the export starts', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const missing = jest.spyOn(passkeySession, 'getOpenPasskey');
    try {
      missing.mockReturnValueOnce(session);
      missing.mockReturnValueOnce({ ...session, keys: undefined });
      fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
      await act(async () => undefined);
      expect(mockExport).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    } finally {
      missing.mockRestore();
    }
  });

  it('does not reveal recovery words when the session read after export cannot be used', async () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    const otherKeys = ring(OTHER);
    const reads: (OpenPasskey | undefined)[] = [
      undefined,
      { ...session, keys: undefined },
      { ...session, keys: otherKeys as unknown as OpenPasskey['keys'] },
    ];
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    for (const read of reads) {
      let resolveExport: (words: string[]) => void = () => undefined;
      mockExport.mockImplementationOnce(
        () =>
          new Promise<string[]>((resolve) => {
            resolveExport = resolve;
          }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
      expect(screen.getByRole('dialog', { name: 'Export recovery phrase' })).toBeInTheDocument();
      const stale = jest.spyOn(passkeySession, 'getOpenPasskey').mockImplementationOnce(() => read);
      try {
        await act(async () => resolveExport(['hidden-secret']));
      } finally {
        stale.mockRestore();
      }
      expect(screen.queryByText('hidden-secret')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    }
    expect(mockExport).toHaveBeenCalledTimes(reads.length);
  });

  it('does not open the recovery dialog if export cannot start', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    mockExport.mockImplementationOnce(() => {
      throw new Error('export did not start');
    });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByText('export did not start')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });

  it('disables recovery words and block while another wallet request is running', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let resolveDiagnostic: () => void = () => undefined;
    mockDiagnostics.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDiagnostic = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: /Export recovery phrase/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Block passkey' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await act(async () => resolveDiagnostic());
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    let resolveRevoke: (value: { id: number; status: string }) => void = () => undefined;
    mockRevoke.mockImplementationOnce(
      () =>
        new Promise<{ id: number; status: string }>((resolve) => {
          resolveRevoke = resolve;
        }),
    );
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    expect(mockExport).not.toHaveBeenCalled();
    await act(async () => resolveRevoke({ id: 7, status: 'Lost' }));
  });

  it('renders translated wallet count and credential status in their settings rows', async () => {
    const translations: Record<string, string> = {
      'Wallets on this account: {{count}}.': 'Konten: {{count}}.',
      '{{credentialId}}: {{status}}': '{{credentialId}}: {{status}}',
      Active: 'Aktiv',
      Lost: 'Verloren',
      Compromised: 'Kompromittiert',
      Unknown: 'Unbekannt',
    };
    mockTranslate.mockImplementation((_namespace, text, values) => interpolate(translations[text] ?? text, values));
    const keys = ring(SEED);
    const wallet = authResult('unlocked', keys).wallet;
    setOpenPasskey(authResult('unlocked', keys) as unknown as OpenPasskey);
    mockWallets.mockResolvedValue([wallet]);
    mockCredentialStatus.mockResolvedValue([
      { credentialId: 'cred', status: 'Active' },
      { credentialId: 'lost', status: 'Lost' },
      { credentialId: 'bad', status: 'Compromised' },
      { credentialId: 'unknown', status: 'Unknown' },
    ]);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    expect(await screen.findByText('Konten: 1.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload data' })).toHaveTextContent('Konten: 1.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check passkey status' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    expect(
      await screen.findByText('cred: Aktiv, lost: Verloren, bad: Kompromittiert, unknown: Unbekannt'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check passkey status' })).toHaveTextContent('cred: Aktiv');
  });

  it('shows local EVM index zero and hides it when the dialog closes', () => {
    const keys = { evm: jest.fn((index: number) => ({ address: index === 0 ? SEED : OTHER })) };
    const session = authResult('unlocked', keys);
    session.wallet.addresses[0].address = '0x3333333333333333333333333333333333333333';
    setOpenPasskey(session as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);

    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(keys.evm).toHaveBeenCalledWith(0);
    expect(screen.getByTestId('passkey-receive-address').textContent).toBe(SEED);
    expect(screen.getByTestId('qr-code').textContent).toBe(SEED);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  });

  it('closes the receive dialog when the open session changes', () => {
    const first = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    const secondKeys = { ...ring(OTHER), bitcoinAddress: () => ({ address: 'tb1qanotherreceive' }) };
    const second = { ...authResult('unlocked', secondKeys), accessToken: 'other-token' } as unknown as OpenPasskey;
    setOpenPasskey(first);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);

    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent(BITCOIN_RECEIVE);
    act(() => setOpenPasskey(second));
    expect(screen.queryByRole('dialog', { name: 'Receive' })).not.toBeInTheDocument();
    expect(screen.queryByText(BITCOIN_RECEIVE)).not.toBeInTheDocument();
  });

  it('keeps an open dialog when the same session is updated', () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    act(() => setOpenPasskey({ ...session }));
    expect(screen.getByRole('dialog', { name: 'Receive' })).toBeInTheDocument();
  });

  it('closes settings when the open session changes', () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    const other = { ...authResult('unlocked', ring(OTHER)), accessToken: 'other-token' } as unknown as OpenPasskey;
    act(() => setOpenPasskey(other));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('does not render an address when key derivation throws', () => {
    const keys = {
      evm: () => {
        throw new Error('wiped');
      },
    };
    setOpenPasskey(authResult('unlocked', keys) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Receive' }))).not.toThrow();
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByRole('alert')).toHaveTextContent('wiped');
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  });

  it('shows a derivation error on the failed family and addresses on the others', () => {
    const keys = {
      evm: () => {
        throw new Error('evm failed');
      },
      bitcoinAddress: () => ({ address: BITCOIN_RECEIVE }),
      sparkIdentity: () => {
        throw new Error('spark failed');
      },
      wipe: jest.fn(),
    };
    setOpenPasskey(authResult('unlocked', keys) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    const rows = addressRows();
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Ethereum & EVM')).toBeInTheDocument();
    expect(within(rows[0]).getByText('evm failed')).toBeInTheDocument();
    expect(within(rows[0]).queryByRole('button', { name: 'Copy address Ethereum & EVM' })).not.toBeInTheDocument();
    expect(within(rows[1]).getByTitle(BITCOIN_RECEIVE)).toBeInTheDocument();
    expect(within(rows[1]).getByRole('button', { name: 'Copy address Bitcoin' })).toBeInTheDocument();
    expect(within(rows[2]).getByText('Lightning (Spark)')).toBeInTheDocument();
    expect(within(rows[2]).getByText('spark failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });

  it('shows an empty derived address without inventing a value', () => {
    setOpenPasskey(authResult('unlocked', ring('')) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByTestId('passkey-receive-address')).toBeEmptyDOMElement();
  });

  it.each(['Use another passkey', 'Block passkey as lost'])('resets receive after %s', async (action) => {
    const keys = ring(SEED);
    const session = authResult('unlocked', keys) as unknown as OpenPasskey;
    setOpenPasskey(session);
    mockRevoke.mockResolvedValue({ id: 7, status: 'Lost' });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
    expect(screen.getByTestId('passkey-receive-address')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    if (action === 'Use another passkey') {
      fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    }
    await waitFor(() => expect(passkeySession.getOpenPasskey()).toBeUndefined());
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    act(() => setOpenPasskey(session));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Receive' })).toBeInTheDocument());
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  });

  it('shows preparing while the platform check is pending', () => {
    renderPasskey();

    expect(screen.getByText('Preparing your login…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Passkey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);

    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
    expect(mockCheckPasskeyPlatform).toHaveBeenCalledWith('loc');
  });

  it('shows the platform block when the browser cannot use passkeys', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'no-webauthn', prf: 'unknown' });

    renderPasskey();

    expect(await screen.findByText('This browser has no passkey support')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Passkey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
  });

  it('registers a passkey and opens the desk', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = ring(SEED);
    mockLogin.mockRejectedValueOnce(namedError('NotAllowedError'));
    mockRegister.mockResolvedValue(authResult('unlocked', keys));

    renderPasskey();

    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Do you already have an account?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open a new account' }));
    expect(mockRegister).not.toHaveBeenCalled();

    fireEvent.change(await screen.findByLabelText('Email address'), { target: { value: 'user@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(mockRegister).toHaveBeenCalledWith({ mail: 'user@example.com' }));
    expect(await screen.findByRole('button', { name: 'Buy' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show wallet' }));
    expect(screen.getByTitle(SEED)).toBeInTheDocument();
    expect(screen.queryByTitle('bc1qlogin')).not.toBeInTheDocument();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
    expect(mockOnSwitch).not.toHaveBeenCalled();
  });

  it('logs in with an existing passkey without creating a DFX session', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', { id: 'keys' }));

    renderPasskey();

    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('navigates home without discarding the open passkey session', () => {
    const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
    setOpenPasskey(session);
    renderPasskey();
    fireEvent.click(screen.getByRole('link', { name: 'DFX home' }));
    expect(mockNavigate).toHaveBeenCalledWith('/');
    expect(passkeySession.getOpenPasskey()).toBe(session);
  });

  it('logs in from the choice card and opens the desk', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    mockLogin.mockResolvedValueOnce(authResult('unlocked', { id: 'keys' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing account' }));
    expect(await screen.findByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(passkeySession.getOpenPasskey()?.state).toBe('unlocked');
  });

  it('opens recovery words from settings and clears them after closing', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    mockExport.mockResolvedValue(['alpha', 'bravo']);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });

  it('clears the open passkey session from settings', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
  });

  it('handles a missing session when choosing another passkey', () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const missing = jest.spyOn(passkeySession, 'getOpenPasskey').mockReturnValueOnce(undefined);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    } finally {
      missing.mockRestore();
    }
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
  });

  it('copies the local receive address from its dialog', async () => {
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    const writeText = jest.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(writeText).toHaveBeenCalledWith(SEED);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: Clipboard }).clipboard;
    }
  });

  it('does not offer Settings when the unlocked session has no wallet', () => {
    act(() => {
      setOpenPasskey({ ...authResult('unlocked', { id: 'keys' }), wallet: undefined } as OpenPasskey);
    });
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('does not offer claim on the account choice card', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    expect(screen.queryByRole('button', { name: 'Add passkey to this account' })).not.toBeInTheDocument();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('sends diagnostics and displays recovery words', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = {
      id: 'keys',
      evm: () => ({ address: SEED }),
      bitcoinAddress: () => ({ address: BITCOIN_RECEIVE }),
      sparkIdentity: () => ({ address: SPARK_RECEIVE }),
    };
    mockLogin.mockResolvedValue(authResult('unlocked', keys, false));
    mockWallets.mockResolvedValue([authResult('unlocked', keys).wallet]);
    mockDiagnostics.mockResolvedValue(undefined);
    mockExport.mockResolvedValue(['alpha', 'bravo']);
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show wallet' }));
    expect(addressRows()).toHaveLength(3);
    const bitcoinRow = bitcoinAddressRow();
    expect(within(bitcoinRow).getByTitle(BITCOIN_RECEIVE)).toBeInTheDocument();
    expect(within(bitcoinRow).getByRole('button', { name: 'Copy address Bitcoin' })).toBeEnabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    await waitFor(() => expect(mockPasskeyDiagnosticCalls).toHaveLength(1));
    expect(mockPasskeyDiagnosticCalls[0].input).toEqual({
      stage: 'Capability',
      outcome: 'completed',
      prf: true,
    });
    expect(mockDiagnostics.mock.calls[0][0]).toBe(mockPasskeyDiagnosticCalls[0].result);
    expect(await screen.findByText('Diagnostic recorded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('bravo');
    expect(mockExport).toHaveBeenCalledWith(Uint8Array.from(atob('cred'), (char) => char.charCodeAt(0)));
    fireEvent.click(screen.getByRole('dialog').querySelector('button[aria-label="Close"]') as HTMLElement);
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });

  it('sends prf, os and client capabilities from the platform report', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'PublicKeyCredential');
    const getClientCapabilities = jest.fn().mockResolvedValue({ 'extension:prf': true, hybrid: false });
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: { getClientCapabilities },
    });
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes', os: '17.5' });
      mockDiagnostics.mockResolvedValue(undefined);
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
      await waitFor(() => expect(mockPasskeyDiagnosticCalls).toHaveLength(1));
      expect(mockPasskeyDiagnosticCalls[0].input).toEqual({
        stage: 'Capability',
        outcome: 'completed',
        prf: true,
        os: '17.5',
        clientCapabilities: { 'extension:prf': true, hybrid: false },
      });
      expect(mockDiagnostics.mock.calls[0][0]).toBe(mockPasskeyDiagnosticCalls[0].result);
    } finally {
      if (previous) Object.defineProperty(window, 'PublicKeyCredential', previous);
      else delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    }
  });

  it('passes prf false and omits os and capabilities when the method is missing', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'PublicKeyCredential');
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: {} });
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'no' });
      mockDiagnostics.mockResolvedValue(undefined);
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
      await waitFor(() => expect(mockPasskeyDiagnosticCalls).toHaveLength(1));
      const input = mockPasskeyDiagnosticCalls[0].input as Record<string, unknown>;
      expect(input).toEqual({ stage: 'Capability', outcome: 'completed', prf: false });
      expect(input.os).toBeUndefined();
      expect(input.clientCapabilities).toBeUndefined();
      const record = mockDiagnostics.mock.calls[0][0] as Record<string, unknown>;
      expect(record).toBe(mockPasskeyDiagnosticCalls[0].result);
      expect(record.os).toBeUndefined();
      expect(record.clientCapabilities).toBeUndefined();
    } finally {
      if (previous) Object.defineProperty(window, 'PublicKeyCredential', previous);
      else delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    }
  });

  it('omits prf and capabilities when the report is unknown and no credential exists', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'PublicKeyCredential');
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    try {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'unknown' });
      mockDiagnostics.mockResolvedValue(undefined);
      setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
      render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
      await waitFor(() => expect(mockPasskeyDiagnosticCalls).toHaveLength(1));
      const input = mockPasskeyDiagnosticCalls[0].input as Record<string, unknown>;
      expect(input).toEqual({ stage: 'Capability', outcome: 'completed' });
      expect(input.prf).toBeUndefined();
      expect(input.os).toBeUndefined();
      expect(input.clientCapabilities).toBeUndefined();
      const record = mockDiagnostics.mock.calls[0][0] as Record<string, unknown>;
      expect(record).toBe(mockPasskeyDiagnosticCalls[0].result);
      expect(record.prf).toBeUndefined();
      expect(record.os).toBeUndefined();
      expect(record.clientCapabilities).toBeUndefined();
    } finally {
      if (previous) Object.defineProperty(window, 'PublicKeyCredential', previous);
    }
  });

  it('checks the mainnet login ring for address verification when the open wallet uses testnet Bitcoin', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const wiped = jest.fn();
    const loginRing = { bitcoinNetwork: 'mainnet', wipe: wiped };
    const phrases: unknown[] = [];
    mockBuildLoginRing = (mnemonic: unknown) => {
      phrases.push(mnemonic);
      return loginRing;
    };
    const keys = {
      bitcoinNetwork: 'testnet4',
      mnemonic: () => 'seed phrase',
      wipe: jest.fn(),
      evm: () => ({ address: SEED }),
      bitcoinAddress: () => ({ address: BITCOIN_RECEIVE }),
      sparkIdentity: () => ({ address: SPARK_RECEIVE }),
    };
    mockLogin.mockResolvedValue(authResult('unlocked', keys, false));
    mockWallets.mockResolvedValue([authResult('unlocked', keys).wallet]);
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(keys.wipe).not.toHaveBeenCalled();
    mockVerify.mockReturnValue([{ address: 'bc1qlogin', family: 'Bitcoin', matches: true }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Check addresses/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    await waitFor(() => expect(mockVerify).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), loginRing));
    expect(screen.getByText('1 / 1 addresses match')).toBeInTheDocument();
    expect(wiped).toHaveBeenCalledTimes(1);
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(phrases).toEqual(['seed phrase']);
  });

  it('lists wallets and reads credential status', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = ring(SEED);
    const wallet = authResult('unlocked', keys).wallet;
    mockLogin.mockResolvedValue(authResult('unlocked', keys));
    mockWallets.mockResolvedValue([wallet]);
    mockCredentialStatus.mockResolvedValue([{ credentialId: 'cred', status: 'Active' }]);
    mockExport.mockResolvedValue(['alpha', 'bravo']);
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    await waitFor(() => expect(mockWallets).toHaveBeenCalledWith('token'));
    expect(await screen.findByText('Wallets on this account: 1.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check passkey status' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    await waitFor(() => expect(mockCredentialStatus).toHaveBeenCalledWith(['cred']));
    expect(await screen.findByText('cred: Active')).toBeInTheDocument();
  });

  it('returns to the form after the passkey revokes the wallet', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
    mockRevoke.mockResolvedValue({ id: 7, status: 'Lost' });
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(await screen.findByText('The passkey wallet was revoked.')).toBeInTheDocument();
    expect(screen.getByText('Log in with your device')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(mockRevoke).toHaveBeenCalledWith('Lost', 'cred');
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('shows the ceremony error and stays on the form', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValue(new Error('The authenticator returned no credential'));

    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText('The authenticator returned no credential')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('compares addresses and leaves the desk', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValueOnce(authResult('unlocked', ring(SEED)));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    await screen.findByRole('button', { name: 'Settings' });
    mockVerify.mockReturnValue([{ address: SEED, family: 'Evm', matches: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    expect(await screen.findByText('0 / 1 addresses match')).toBeInTheDocument();
    expect(mockVerify).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use another passkey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByText('Log in with your device')).toBeInTheDocument();
  });

  it('uses the generic sentence when the ceremony rejects without an error', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValue('nope');
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText('nope')).not.toBeInTheDocument();
  });

  it('does not log out when the tile is already a connect step', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
    render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={WalletType.PASSKEY}
        isConnect
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('button', { name: 'Buy' })).toBeInTheDocument();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('ignores a platform report that arrives after the tile unmounts', async () => {
    const react = jest.requireActual<typeof import('react')>('react');
    const originalUseState = react.useState;
    const lateReport = { available: false, reason: 'no-webauthn', prf: 'unknown' };
    const staleWrite = jest.fn();
    const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
      const [value, setValue] = originalUseState<unknown>(initial);
      return [
        value,
        (next: unknown) => {
          if (next === lateReport) staleWrite(next);
          setValue(next);
        },
      ];
    }) as typeof react.useState);
    let settle: (report: { available: boolean; reason: string; prf: string }) => void = () => undefined;
    mockCheckPasskeyPlatform.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );

    try {
      const { unmount } = renderPasskey();
      unmount();
      await act(async () => settle(lateReport));
      expect(staleWrite).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('covers the remaining ceremony and desk branches', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const first = renderPasskey();
    await goToEmail();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(mockRegister).not.toHaveBeenCalled();
    first.unmount();
    setOpenPasskey(undefined);
    mockLogin.mockClear();

    mockLogin.mockRejectedValueOnce(new Error('   '));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();

    let releaseLogin: (value: ReturnType<typeof authResult>) => void = () => undefined;
    mockLogin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLogin = resolve;
        }),
    );
    const retry = screen.getByRole('button', { name: 'Try again' });
    act(() => {
      retry.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      retry.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      releaseLogin(authResult('unlocked', ring(SEED)));
    });
    await screen.findByRole('button', { name: 'Buy' });
    expect(mockLogin).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    mockWallets.mockResolvedValueOnce([{ id: 8 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    expect(await screen.findByText('Wallets on this account: 1.')).toBeInTheDocument();

    mockVerify.mockReturnValue([{ address: SEED, family: 'Evm', matches: true }]);
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    expect(await screen.findByText('1 / 1 addresses match')).toBeInTheDocument();

    mockCredentialStatus.mockResolvedValueOnce([]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check passkey status' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    expect(await screen.findByText('No credential status.')).toBeInTheDocument();

    const open = requireWallet();
    act(() => {
      setOpenPasskey({
        ...open.session,
        wallet: { ...open.wallet, credentialId: '' },
      });
    });
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    mockExport.mockResolvedValueOnce(['one', 'two']);
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    expect(await screen.findByTestId('passkey-recovery-words')).toHaveTextContent('one');
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('two');
    await waitFor(() => expect(mockExport).toHaveBeenCalledWith(undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('Passkey compromised'));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    mockRevoke.mockResolvedValueOnce({ id: 7, status: 'Lost' });
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    expect(await screen.findByText('The passkey wallet was revoked.')).toBeInTheDocument();
    expect(mockRevoke).toHaveBeenCalledWith('Compromised', '');
  });

  it('ignores another ceremony while a diagnostic is pending and ignores a missing session', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    setOpenPasskey(authResult('unlocked', ring(SEED)) as unknown as OpenPasskey);
    let release: () => void = () => undefined;
    mockDiagnostics.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    expect(screen.getByRole('button', { name: 'Use another passkey' })).toBeDisabled();
    expect(passkeySession.getOpenPasskey()).toBeDefined();
    await waitFor(() => expect(mockDiagnostics).toHaveBeenCalledTimes(1));
    await act(async () => release());
    expect(await screen.findByText('Diagnostic recorded.')).toBeInTheDocument();
    const missing = jest.spyOn(passkeySession, 'getOpenPasskey').mockReturnValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    missing.mockRestore();
    expect(mockDiagnostics).toHaveBeenCalledTimes(1);
  });

  it('renders no desk without a session and ignores routes after the session is gone', async () => {
    const empty = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
    empty.unmount();
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValueOnce(authResult('unlocked', ring(SEED)));
    const view = renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    const originalSession = requireWallet().session;
    const gone = jest.spyOn(passkeySession, 'getOpenPasskey').mockReturnValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Block', exact: true }));
    gone.mockRestore();
    expect(mockRevoke).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
    view.unmount();
    renderPasskey();
    act(() => {
      const current = requireWallet();
      setOpenPasskey({
        ...current.session,
        keys: undefined,
        wallet: { ...current.wallet, status: undefined as unknown as string, addresses: undefined },
      });
    });
    expect(screen.getByRole('button', { name: 'Show wallet' })).toBeInTheDocument();
    const current = requireWallet();
    act(() => setOpenPasskey({ ...current.session, wallet: undefined }));
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
    act(() => setOpenPasskey(originalSession));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    mockWallets.mockImplementationOnce(() => {
      setOpenPasskey(undefined);
      return [{ id: 7 }];
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows idle login when the platform is ready', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    expect(await screen.findByText('Log in with your device')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a new account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add passkey to this account' })).not.toBeInTheDocument();
  });

  it('opens choice after a dismissed first login', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in with existing account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open a new account' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add passkey to this account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('opens choice after an aborted first login', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValueOnce(namedError('AbortError'));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Do you already have an account?')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
  });

  it('stays on choice when an existing-account login is dismissed', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValue(namedError('NotAllowedError'));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Do you already have an account?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing account' }));
    expect(await screen.findByText('Do you already have an account?')).toBeInTheDocument();
    expect(screen.queryByText('This passkey is not an account')).not.toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Log in$/ })).not.toBeInTheDocument();
  });

  it('opens the unknown card from an authenticate login', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    mockLogin.mockRejectedValueOnce({ statusCode: 400, message: 'Unknown credential' });
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing account' }));
    expect(await screen.findByText('This passkey is not an account')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('shows the PRF sentence when authenticate cannot hold a wallet', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    mockLogin.mockRejectedValueOnce({ code: 'prf-unavailable', message: 'no' });
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing account' }));
    expect(await screen.findByText(PRF)).toBeInTheDocument();
    mockLogin.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(3));
  });

  it('keeps the typed email when register is dismissed', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToEmail();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'user@example.com' } });
    mockRegister.mockRejectedValueOnce(namedError('NotAllowedError'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByLabelText('Email address')).toHaveValue('user@example.com');
    expect(screen.getByText('Your email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('retries a generic login error without showing the raw message', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValue(new Error('boom'));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText('boom')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(2));
  });

  it('returns to the email form after a PRF failure during register', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToEmail();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'user@example.com' } });
    mockRegister.mockRejectedValueOnce({ code: 'prf-unavailable', message: 'no' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(PRF)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Your email')).toBeInTheDocument();
    expect(mockRegister).toHaveBeenCalledTimes(1);
  });

  it('keeps the unknown card when a later login is dismissed', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin
      .mockRejectedValueOnce({ statusCode: 400, message: 'Unknown credential' })
      .mockRejectedValueOnce(namedError('NotAllowedError'));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('This passkey is not an account')).toBeInTheDocument();
    expect(screen.getByText(PASSKEY_UNKNOWN_BODY)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('This passkey is not an account')).toBeInTheDocument();
    expect(screen.queryByText('Do you already have an account?')).not.toBeInTheDocument();
  });

  it('treats UnknownCredential as an unknown passkey', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValueOnce({ code: 'UnknownCredential', message: 'nope' });
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('This passkey is not an account')).toBeInTheDocument();
  });

  it('shows a generic error when register reports an unknown credential', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToEmail();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'user@example.com' } });
    mockRegister.mockRejectedValueOnce({ statusCode: 400, message: 'Unknown credential' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText('This passkey is not an account')).not.toBeInTheDocument();
  });

  it('shows the PRF sentence when the first login cannot hold a wallet', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValueOnce({ code: 'prf-unavailable', message: 'no' });
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(PRF)).toBeInTheDocument();
  });

  it('opens the email form from the unknown card without registering', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockRejectedValueOnce({ code: 'UnknownCredential', message: 'nope' });
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('This passkey is not an account')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open a new account' }));
    expect(await screen.findByText('Your email')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('shows the in-app card and opens the hash-stripped url', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const previousHref = window.location.href;
    try {
      // Assigning location.href in this jsdom does not leave the fragment in place; replaceState writes the full URL.
      window.history.replaceState(undefined, '', 'http://localhost/login?feature=Passkey#frag');
      renderPasskey();
      expect(await screen.findByText('Open this page in your browser')).toBeInTheDocument();
      expect(screen.getByText(PASSKEY_IN_APP_BODY)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
      expect(screen.queryByText(IOS_HINT)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open in browser' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      expect(window.location.href).toBe('http://localhost/login?feature=Passkey#frag');
      fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
      expect(mockOpenInSystemBrowser).toHaveBeenCalledTimes(1);
      expect(mockOpenInSystemBrowser).toHaveBeenCalledWith('http://localhost/login?feature=Passkey');
    } finally {
      window.history.replaceState(undefined, '', previousHref);
    }
  });

  it('shows the iOS hint only for an iPhone user agent', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const restore = setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
    try {
      renderPasskey();
      expect(await screen.findByText(IOS_HINT)).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('copies the link and restores the label after 1200ms', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const writeText = jest.fn(() => Promise.resolve());
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    jest.useFakeTimers();
    const { unmount } = renderPasskey();
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Copied' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledTimes(2);
      act(() => {
        jest.advanceTimersByTime(1200);
      });
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    } finally {
      unmount();
      jest.useRealTimers();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('leaves the copy label when writeText rejects and execCommand returns false', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const writeText = jest.fn(() => Promise.reject(new Error('denied')));
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { exec, restore } = stubExecCommand(() => false);
    try {
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(exec).toHaveBeenCalledWith('copy');
      expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
    } finally {
      restore();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('copies with execCommand when clipboard is missing', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    let textarea: HTMLTextAreaElement | undefined;
    const { exec, restore } = stubExecCommand(() => {
      const node = document.querySelector('textarea');
      if (node instanceof HTMLTextAreaElement && document.body.contains(node)) textarea = node;
      return true;
    });
    const { unmount } = renderPasskey();
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(exec).toHaveBeenCalledWith('copy');
      expect(textarea?.hasAttribute('hidden')).toBe(false);
      expect(textarea?.style.position).toBe('fixed');
      expect(textarea?.style.left).toBe('-9999px');
      expect(textarea?.readOnly).toBe(true);
      expect(textarea?.value).toBe(window.location.href.split('#')[0]);
    } finally {
      unmount();
      restore();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('copies with execCommand when writeText is missing', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} });
    const { exec, restore } = stubExecCommand(() => true);
    const { unmount } = renderPasskey();
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(exec).toHaveBeenCalledWith('copy');
    } finally {
      unmount();
      restore();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('copies with execCommand after writeText rejects', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const writeText = jest.fn(() => Promise.reject(new Error('denied')));
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { exec, restore } = stubExecCommand(() => true);
    const { unmount } = renderPasskey();
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(exec).toHaveBeenCalledWith('copy');
    } finally {
      unmount();
      restore();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('leaves the copy label when writeText and execCommand throw', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const writeText = jest.fn(() => Promise.reject(new Error('denied')));
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { exec, restore } = stubExecCommand(() => {
      throw new Error('nope');
    });
    try {
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(exec).toHaveBeenCalledWith('copy');
      expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
    } finally {
      restore();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('does not throw when unmounting while the copied timer is pending', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'in-app-browser', prf: 'unknown' });
    const writeText = jest.fn(() => Promise.resolve());
    const previous = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    jest.useFakeTimers();
    try {
      const { unmount } = renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
      await act(async () => {
        await Promise.resolve();
      });
      unmount();
      act(() => {
        jest.advanceTimersByTime(1200);
      });
    } finally {
      jest.useRealTimers();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  it('shows the OS version when the operating system is too old', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({
      available: false,
      reason: 'os-too-old',
      prf: 'unknown',
      os: '17.0',
    });
    renderPasskey();
    expect(await screen.findByText('This operating system (17.0) cannot sign in with a passkey.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
  });

  it('shows the OS sentence without parentheses when the version is omitted', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'os-too-old', prf: 'unknown' });
    renderPasskey();
    expect(await screen.findByText('This operating system cannot sign in with a passkey.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('shows the OS sentence without parentheses when the version is whitespace', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({
      available: false,
      reason: 'os-too-old',
      prf: 'unknown',
      os: '   ',
    });
    renderPasskey();
    expect(await screen.findByText('This operating system cannot sign in with a passkey.')).toBeInTheDocument();
  });

  it('treats a missing PRF as the blocked card', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: false, reason: 'no-prf', prf: 'no' });
    renderPasskey();
    expect(await screen.findByText('This browser has no passkey support')).toBeInTheDocument();
    expect(screen.queryByText('Open this page in your browser')).not.toBeInTheDocument();
    expect(screen.queryByText('This operating system cannot sign in with a passkey.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('hides the other controls while a ceremony is preparing', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockImplementation(() => new Promise(() => undefined));
    renderPasskey();
    const login = await screen.findByRole('button', { name: 'Log in' });
    fireEvent.click(login);
    expect(await screen.findByText('Preparing your login…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    const returned = mockLogin.mock.results[0];
    if (returned === undefined || returned.type !== 'return' || !(returned.value instanceof Promise)) {
      throw new Error('login did not return a promise');
    }
    const pending = returned.value as Promise<unknown>;
    let settled = false;
    pending.then(() => {
      settled = true;
    });
    pending.catch(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it.each([true, false])('discards a login result after unmount (keys: %s)', async (withKeys) => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = withKeys ? ring(SEED) : undefined;
    const gate: { promise?: Promise<unknown>; resolve?: (value: ReturnType<typeof authResult>) => void } = {};
    mockLogin.mockImplementation(() => {
      gate.promise = new Promise((resolve) => {
        gate.resolve = resolve;
      });
      return gate.promise;
    });
    const { unmount } = renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Preparing your login…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogout).not.toHaveBeenCalled();
    unmount();
    const resolve = gate.resolve;
    if (resolve === undefined) throw new Error('login gate was not opened');
    await act(async () => {
      resolve(authResult('unlocked', keys));
      await Promise.resolve();
    });
    expect(mockLogout).not.toHaveBeenCalled();
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
    if (keys) expect(keys.wipe).toHaveBeenCalledTimes(1);
  });

  it('keeps the keys of a stored login result and does not log out', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = ring(SEED);
    const result = authResult('unlocked', keys);
    mockLogin.mockResolvedValueOnce(result);
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(passkeySession.getOpenPasskey()).toBe(result));
    expect(mockLogout).not.toHaveBeenCalled();
    expect(keys.wipe).not.toHaveBeenCalled();
  });

  it('does not replace a session that opened while the sign-in was running', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const keys = ring(SEED);
    const result = authResult('unlocked', keys);
    const other = { ...authResult('unlocked', ring(OTHER)), accessToken: 'other-token' } as unknown as OpenPasskey;
    let resolveLogin: (value: typeof result) => void = () => undefined;
    mockLogin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve;
        }),
    );
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(mockLogin).toHaveBeenCalledTimes(1);
    act(() => setOpenPasskey(other));
    await act(async () => {
      resolveLogin(result);
      await Promise.resolve();
    });
    expect(passkeySession.getOpenPasskey()).toBe(other);
    expect(keys.wipe).toHaveBeenCalledTimes(1);
  });

  it.each(['locked', 'seed-mismatch'] as const)(
    'keeps a %s login on the login card and stores no session',
    async (state) => {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      const keys = state === 'seed-mismatch' ? ring(SEED) : undefined;
      mockLogin.mockResolvedValueOnce(authResult(state, keys));
      renderPasskey();
      fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
      await expectFailedLogin(keys);
    },
  );

  it.each(['locked', 'seed-mismatch'] as const)(
    'keeps a %s registration on the login card and stores no session',
    async (state) => {
      mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
      const keys = state === 'seed-mismatch' ? ring(SEED) : undefined;
      renderPasskey();
      await goToEmail();
      mockRegister.mockResolvedValueOnce(authResult(state, keys));
      fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'wallet@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(mockRegister).toHaveBeenCalledWith({ mail: 'wallet@example.com' });
      await expectFailedLogin(keys);
    },
  );

  it('keeps a locked authenticate on the login card and stores no session', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    renderPasskey();
    await goToChoice();
    mockLogin.mockResolvedValueOnce(authResult('locked'));
    fireEvent.click(screen.getByRole('button', { name: 'Log in with existing account' }));
    await expectFailedLogin();
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });

  it('keeps an unlocked login without keys on the login card and stores no session', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValueOnce(authResult('unlocked'));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    await expectFailedLogin();
  });

  it('A login that rejects after unmount does not log out and does not store a session.', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const gate: { promise?: Promise<unknown>; reject?: (reason: unknown) => void } = {};
    mockLogin.mockImplementation(() => {
      gate.promise = new Promise((_resolve, reject) => {
        gate.reject = reject;
      });
      return gate.promise;
    });
    const { unmount } = renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Preparing your login…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockLogout).not.toHaveBeenCalled();
    unmount();
    const reject = gate.reject;
    if (reject === undefined) throw new Error('login gate was not opened');
    await act(async () => {
      reject(new Error('login failed'));
      await Promise.resolve();
    });
    expect(mockLogout).not.toHaveBeenCalled();
    expect(passkeySession.getOpenPasskey()).toBeUndefined();
  });

  describe('desk transfer actions', () => {
    it('clears receive and send state when their dialogs close', () => {
      const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      try {
        openDesk({ evm: () => ({ path: 'm/0', address: '0xabc' }) });
        fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
        fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
        expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('0xabc');
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
        expect(screen.getByRole('button', { name: 'EVM' })).toHaveAttribute('aria-pressed', 'false');
        expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'bc1qdest' } });
        fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
        expect(screen.getByText('Paste is not available in this browser.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        expect(screen.getByLabelText('Destination')).toHaveValue('');
        expect(screen.queryByText('Paste is not available in this browser.')).not.toBeInTheDocument();
      } finally {
        if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
        else delete (navigator as { clipboard?: Clipboard }).clipboard;
      }
    });

    it('ignores a camera rejection from an older scan', async () => {
      const previousDetectorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector');
      const previousMediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      let rejectFirst: (reason?: unknown) => void = () => undefined;
      const firstRequest = new Promise<MediaStream>((_, reject) => {
        rejectFirst = reject;
      });
      const getUserMedia = jest.fn().mockReturnValueOnce(firstRequest).mockRejectedValue(new Error('denied'));

      class MockBarcodeDetector {
        detect = jest.fn().mockResolvedValue([]);
      }

      Object.defineProperty(globalThis, 'BarcodeDetector', {
        configurable: true,
        value: MockBarcodeDetector,
      });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });

      try {
        openDesk({ evm: () => ({ path: 'm/0', address: '0xabc' }) });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

        const unavailable = 'QR scanning is not available in this browser.';
        expect(await screen.findByText(unavailable)).toBeInTheDocument();

        await act(async () => {
          rejectFirst(new Error('older scan failed'));
          await firstRequest.catch(() => undefined);
        });

        expect(screen.getAllByText(unavailable)).toHaveLength(1);
        expect(screen.getByLabelText('Destination')).toHaveValue('');
      } finally {
        if (previousDetectorDescriptor) {
          Object.defineProperty(globalThis, 'BarcodeDetector', previousDetectorDescriptor);
        } else {
          Reflect.deleteProperty(globalThis, 'BarcodeDetector');
        }
        if (previousMediaDevicesDescriptor) {
          Object.defineProperty(navigator, 'mediaDevices', previousMediaDevicesDescriptor);
        } else {
          Reflect.deleteProperty(navigator, 'mediaDevices');
        }
      }
    });

    function renderDesk() {
      return render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    }

    function openDesk(keys?: unknown) {
      act(() => {
        setOpenPasskey(authResult('unlocked', keys) as OpenPasskey);
      });
      return renderDesk();
    }

    test.each(['resolved play', 'rejected play'])('scans after a %s promise', async (playCase) => {
      const stop = jest.fn();
      const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => {
        if (playCase === 'resolved play') return Promise.resolve();
        const rejected = Promise.reject(new Error('no play'));
        rejected.catch(() => undefined);
        return rejected;
      });

      class MockBarcodeDetector {
        detect(): Promise<{ rawValue: string }[]> {
          return Promise.resolve([{ rawValue: 'bc1qplayed' }]);
        }
      }
      globalWithDetector.BarcodeDetector = MockBarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(screen.getByLabelText('Destination')).toHaveValue('bc1qplayed'));
        expect(play).toHaveBeenCalled();
      } finally {
        play.mockRestore();
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    test('ignores a detection result from an earlier scan', async () => {
      const firstStop = jest.fn();
      const secondStop = jest.fn();
      const getUserMedia = jest
        .fn()
        .mockResolvedValueOnce({ getTracks: () => [{ stop: firstStop }] })
        .mockResolvedValueOnce({ getTracks: () => [{ stop: secondStop }] });
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const previousCancelRaf = window.cancelAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      const requestAnimationFrame = jest.fn((_callback: FrameRequestCallback) => 7);
      const cancelAnimationFrame = jest.fn();
      let resolveFirst: (codes: { rawValue: string }[]) => void = () => undefined;
      const firstDetect = new Promise<{ rawValue: string }[]>((resolve) => {
        resolveFirst = resolve;
      });
      const detect = jest
        .fn()
        .mockImplementationOnce(() => firstDetect)
        .mockResolvedValueOnce([]);

      class MockBarcodeDetector {
        detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> {
          return detect(source);
        }
      }
      globalWithDetector.BarcodeDetector = MockBarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      window.requestAnimationFrame = requestAnimationFrame;
      window.cancelAnimationFrame = cancelAnimationFrame;

      const view = openDesk({ id: 'keys' });
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
        await act(async () => {
          resolveFirst([{ rawValue: 'bc1qignored' }]);
          await firstDetect;
        });

        await waitFor(() => expect(requestAnimationFrame).toHaveBeenCalled());
        expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument();
        expect(screen.getByLabelText('Destination')).toHaveValue('');
        expect(firstStop).toHaveBeenCalled();
      } finally {
        view.unmount();
        window.requestAnimationFrame = previousRaf;
        window.cancelAnimationFrame = previousCancelRaf;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });
    it('shows a receive derivation failure inside the dialog', () => {
      openDesk({
        evm: () => {
          throw new Error('derivation failed');
        },
        sparkIdentity: () => ({ address: 'spark1local' }),
      });
      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
      expect(screen.getByRole('dialog', { name: 'Receive' })).toContainElement(screen.getByRole('alert'));
      expect(screen.getByRole('alert')).toHaveTextContent('derivation failed');
      expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
      expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Spark', exact: true }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('spark1local');
      expect(screen.getByTestId('qr-code')).toHaveTextContent('spark1local');
    });

    it.each(['missing', 'without-keys'] as const)(
      'shows a receive error when the session is %s at derivation',
      (state) => {
        const session = authResult('unlocked', ring(SEED)) as unknown as OpenPasskey;
        setOpenPasskey(session);
        renderDesk();
        fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
        const stale = jest.spyOn(passkeySession, 'getOpenPasskey');
        try {
          stale.mockReturnValueOnce(state === 'missing' ? undefined : { ...session, keys: undefined });
          fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
          const alert = screen.getByRole('alert');
          expect(alert).toHaveTextContent('locked');
          expect(screen.getByRole('dialog', { name: 'Receive' })).toContainElement(alert);
          expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
          expect(screen.queryByTestId('passkey-receive-qr')).not.toBeInTheDocument();
        } finally {
          stale.mockRestore();
        }
      },
    );

    it('shows receive and send on an unlocked desk with the existing actions', () => {
      openDesk({ id: 'keys' });

      expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Buy' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Receive' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    });

    it('shows the evm(0) receive address and qr without using the account index field', () => {
      const evm = jest.fn((index: number) => ({ path: `m/${index}`, address: `addr-${index}` }));
      openDesk({ evm });

      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: /^EVM$/ }));

      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('addr-0');
      expect(screen.getByTestId('passkey-receive-address')).toHaveClass("[font-feature-settings:'calt'_0]");
      expect(screen.getByTestId('qr-code')).toHaveTextContent('addr-0');
      expect(evm).toHaveBeenCalledWith(0);
      expect(evm).not.toHaveBeenCalledWith(1);
    });

    it('keeps the address without deriving again when the selected family is clicked twice', () => {
      const evm = jest.fn(() => ({ address: 'addr-0' }));
      openDesk({ evm });
      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('addr-0');
      fireEvent.click(screen.getByRole('button', { name: 'EVM' }));
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('addr-0');
      expect(evm).toHaveBeenCalledTimes(1);
    });

    it('hides the previous receive address before the next family is read', () => {
      const evm = jest.fn((index: number) => ({ path: `m/${index}`, address: `addr-${index}` }));
      const bitcoinAddress = jest.fn(() => {
        expect(screen.queryByText('addr-0')).not.toBeInTheDocument();
        return { path: "m/84'/0'/0'/0/1", address: 'bc1qnext', publicKey: new Uint8Array() };
      });
      openDesk({ evm, bitcoinNetwork: 'mainnet', bitcoinAddress });

      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: /^EVM$/ }));
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('addr-0');

      fireEvent.click(screen.getByRole('button', { name: /^Bitcoin$/ }));

      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('bc1qnext');
      expect(screen.queryByText('addr-0')).not.toBeInTheDocument();
      expect(bitcoinAddress).toHaveBeenCalledWith(0, 1);
      expect(evm).toHaveBeenCalledWith(0);
      expect(evm).not.toHaveBeenCalledWith(1);
    });

    it('shows the spark identity receive address', () => {
      openDesk({
        sparkIdentity: () => ({ path: "m/879'/0'/0'", publicKey: new Uint8Array(), address: 'spark1identity' }),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: 'Spark' }));

      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('spark1identity');
    });

    it('shows bitcoinAddress(0, 1) on a mainnet ring without building a login ring', () => {
      const bitcoinAddress = jest.fn((_chain: 0 | 1, _index: number) => ({
        path: "m/84'/0'/0'/0/1",
        address: 'bc1qreceive',
        publicKey: new Uint8Array(),
      }));
      openDesk({ bitcoinNetwork: 'mainnet', bitcoinAddress });

      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: /^Bitcoin$/ }));

      expect(bitcoinAddress).toHaveBeenCalledWith(0, 1);
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('bc1qreceive');
    });

    it('shows bitcoinAddress(0, 1) on a testnet4 ring without building a login ring', () => {
      const sessionBitcoinAddress = jest.fn(() => ({
        path: "m/84'/0'/0'/0/1",
        address: 'tb1qsession',
        publicKey: new Uint8Array(),
      }));
      openDesk({
        bitcoinNetwork: 'testnet4',
        mnemonic: () => 'seed phrase',
        bitcoinAddress: sessionBitcoinAddress,
      });

      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      fireEvent.click(screen.getByRole('button', { name: /^Bitcoin$/ }));

      expect(sessionBitcoinAddress).toHaveBeenCalledWith(0, 1);
      expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent('tb1qsession');
      expect(screen.queryByText('bc1qmain')).not.toBeInTheDocument();
    });

    it('copies the shown receive address', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

      try {
        openDesk({ evm: () => ({ path: 'm/0', address: '0xcopyme' }) });
        fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
        fireEvent.click(screen.getByRole('button', { name: /^EVM$/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith('0xcopyme'));
      } finally {
        if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
        else delete (navigator as { clipboard?: Clipboard }).clipboard;
      }
    });

    it('keeps a typed send destination and amount without sending', () => {
      openDesk({ id: 'keys' });

      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'bc1qdest' } });
      fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1.5abc' } });

      expect(screen.getByLabelText('Destination')).toHaveValue('bc1qdest');
      expect(screen.getByLabelText('Amount')).toHaveValue('1.5abc');
      expect(screen.getByText('Sending is not active yet.')).toBeInTheDocument();
      expect(mockWallets).not.toHaveBeenCalled();
      expect(mockDiagnostics).not.toHaveBeenCalled();
    });

    it('pastes into the destination and leaves a typed value when paste is rejected', async () => {
      const readText = jest.fn();
      const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        readText.mockResolvedValueOnce('bc1qpasted');
        fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
        await waitFor(() => expect(screen.getByLabelText('Destination')).toHaveValue('bc1qpasted'));

        fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'keep-typed' } });
        readText.mockRejectedValueOnce(new Error('denied'));
        fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
        await waitFor(() => expect(screen.getByText('Paste is not available in this browser.')).toBeInTheDocument());
        expect(screen.getByLabelText('Destination')).toHaveValue('keep-typed');
      } finally {
        if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
        else delete (navigator as { clipboard?: Clipboard }).clipboard;
      }
    });

    it('fills the destination from a scanned qr and stops the camera', async () => {
      const stop = jest.fn();
      const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;

      class MockBarcodeDetector {
        detect(): Promise<{ rawValue: string }[]> {
          return Promise.resolve([{ rawValue: 'bc1qfromqr' }]);
        }
      }
      globalWithDetector.BarcodeDetector = MockBarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }) as typeof requestAnimationFrame;

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(screen.getByLabelText('Destination')).toHaveValue('bc1qfromqr'));
        expect(stop).toHaveBeenCalled();
      } finally {
        window.requestAnimationFrame = previousRaf;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('ignores a late QR detection after the send dialog closes', async () => {
      const react = jest.requireActual<typeof import('react')>('react');
      const originalUseState = react.useState;
      const destinationWrite = jest.fn();
      const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
        const [value, setValue] = originalUseState<unknown>(initial);
        return [
          value,
          (next: unknown) => {
            if (next === 'bc1qlate') destinationWrite(next);
            setValue(next);
          },
        ];
      }) as typeof react.useState);
      const stop = jest.fn();
      let finish: (codes: { rawValue: string }[]) => void = () => undefined;
      const detect = jest.fn(
        () =>
          new Promise<{ rawValue: string }[]>((resolve) => {
            finish = resolve;
          }),
      );
      const schedule = jest.fn(() => 42);
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      globalWithDetector.BarcodeDetector = class {
        detect = detect;
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) },
      });
      window.requestAnimationFrame = schedule;
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(stop).toHaveBeenCalledTimes(1);
        await act(async () => finish([{ rawValue: 'bc1qlate' }]));
        expect(destinationWrite).not.toHaveBeenCalled();
        expect(schedule).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
        window.requestAnimationFrame = previousRaf;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('retries a failed detect on the next frame and uses a later result', async () => {
      const stop = jest.fn();
      const detect = jest
        .fn()
        .mockRejectedValueOnce(new Error('frame failed'))
        .mockResolvedValueOnce([{ rawValue: 'bc1qretry' }]);
      let nextFrame: FrameRequestCallback | undefined;
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const previousCancel = window.cancelAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      globalWithDetector.BarcodeDetector = class {
        detect = detect;
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) },
      });
      window.requestAnimationFrame = (callback) => {
        nextFrame = callback;
        return 17;
      };
      window.cancelAnimationFrame = jest.fn();
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(nextFrame).toBeDefined());
        expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument();
        const callback = nextFrame;
        if (!callback) throw new Error('Expected a retry frame');
        await act(async () => callback(0));
        expect(detect).toHaveBeenCalledTimes(2);
        expect(screen.getByLabelText('Destination')).toHaveValue('bc1qretry');
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        window.requestAnimationFrame = previousRaf;
        window.cancelAnimationFrame = previousCancel;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it.each(['missing', 'undefined', 'throws', 'rejects'] as const)(
      'continues scanning when video play is %s and stream assignment throws',
      async (mode) => {
        const stop = jest.fn();
        const detect = jest.fn().mockResolvedValue([{ rawValue: 'bc1qvideo' }]);
        const assign = jest.fn((value: unknown) => {
          if (value !== null) throw new Error('stream rejected');
        });
        const play = jest.fn(() => {
          if (mode === 'throws') throw new Error('play failed');
          if (mode === 'rejects') return Promise.reject(new Error('play rejected'));
          return undefined;
        });
        const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
        const previousSource = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
        const previousPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play');
        const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
        const previousDetector = globalWithDetector.BarcodeDetector;
        globalWithDetector.BarcodeDetector = class {
          detect = detect;
        };
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) },
        });
        Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, set: assign });
        Object.defineProperty(HTMLMediaElement.prototype, 'play', {
          configurable: true,
          value: mode === 'missing' ? undefined : play,
        });
        try {
          openDesk({ id: 'keys' });
          fireEvent.click(screen.getByRole('button', { name: 'Send' }));
          fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
          await waitFor(() => expect(screen.getByLabelText('Destination')).toHaveValue('bc1qvideo'));
          expect(assign).toHaveBeenCalled();
          expect(detect).toHaveBeenCalledTimes(1);
          expect(stop).toHaveBeenCalledTimes(1);
          expect(play).toHaveBeenCalledTimes(mode === 'missing' ? 0 : 1);
        } finally {
          if (previousSource) Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', previousSource);
          else delete (HTMLMediaElement.prototype as { srcObject?: unknown }).srcObject;
          if (previousPlay) Object.defineProperty(HTMLMediaElement.prototype, 'play', previousPlay);
          else delete (HTMLMediaElement.prototype as { play?: unknown }).play;
          if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
          else globalWithDetector.BarcodeDetector = previousDetector;
          if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
          else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
        }
      },
    );

    it('stops the acquired stream if BarcodeDetector disappears before the camera effect', async () => {
      const stop = jest.fn();
      const stopSecond = jest.fn();
      const detect = jest.fn();
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      globalWithDetector.BarcodeDetector = class {
        detect = detect;
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: () => {
            delete globalWithDetector.BarcodeDetector;
            return Promise.resolve({ getTracks: () => [{ stop }, { stop: stopSecond }] });
          },
        },
      });
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
        expect(stopSecond).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
        expect(screen.getByLabelText('Destination')).toHaveValue('');
        expect(detect).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it.each(['next frame', 'scan again', 'close'] as const)('handles a scheduled scan frame on %s', async (action) => {
      const stop = jest.fn();
      const detect = jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(action === 'close' ? [] : [{ rawValue: 'bc1qsecond' }]);
      const getUserMedia = jest
        .fn()
        .mockResolvedValueOnce({ getTracks: () => [{ stop }] })
        .mockImplementationOnce(() => new Promise(() => undefined));
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const previousCancel = window.cancelAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      let frame: FrameRequestCallback | undefined;
      const cancel = jest.fn();
      globalWithDetector.BarcodeDetector = class {
        detect = detect;
      };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
      const schedule = jest.fn((callback: FrameRequestCallback) => {
        frame = callback;
        return 42;
      });
      window.requestAnimationFrame = schedule;
      window.cancelAnimationFrame = cancel;
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() => expect(frame).toBeDefined());
        expect(detect).toHaveBeenCalledTimes(1);
        if (action === 'next frame') {
          const callback = frame;
          if (!callback) throw new Error('Expected a scheduled frame');
          await act(async () => callback(0));
          expect(detect).toHaveBeenCalledTimes(2);
          expect(screen.getByLabelText('Destination')).toHaveValue('bc1qsecond');
        } else if (action === 'scan again') {
          fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
          expect(getUserMedia).toHaveBeenCalledTimes(2);
        } else {
          const firstFrame = frame;
          if (!firstFrame) throw new Error('Expected a scheduled frame');
          await act(async () => firstFrame(0));
          expect(detect).toHaveBeenCalledTimes(2);
          expect(schedule).toHaveBeenCalledTimes(2);
          expect(screen.getByLabelText('Destination')).toHaveValue('');
          fireEvent.click(screen.getByRole('button', { name: 'Close' }));
          expect(screen.queryByRole('dialog', { name: 'Send' })).not.toBeInTheDocument();
          const callback = frame;
          if (!callback) throw new Error('Expected a scheduled frame');
          act(() => callback(0));
          expect(detect).toHaveBeenCalledTimes(2);
        }
        expect(cancel).toHaveBeenCalledWith(42);
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        window.requestAnimationFrame = previousRaf;
        window.cancelAnimationFrame = previousCancel;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('stops the first camera when scan is pressed again', async () => {
      const firstStop = jest.fn();
      const secondStop = jest.fn();
      let resolveFirst: (stream: { getTracks: () => { stop: () => void }[] }) => void = () => undefined;
      const getUserMedia = jest
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValueOnce({ getTracks: () => [{ stop: secondStop }] });
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;

      class MockBarcodeDetector {
        detect(): Promise<{ rawValue: string }[]> {
          return Promise.resolve([]);
        }
      }
      globalWithDetector.BarcodeDetector = MockBarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      window.requestAnimationFrame = ((_callback: FrameRequestCallback) => 1) as typeof requestAnimationFrame;

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        resolveFirst({ getTracks: () => [{ stop: firstStop }] });
        await waitFor(() => expect(firstStop).toHaveBeenCalled());
        expect(getUserMedia).toHaveBeenCalledTimes(2);
        expect(secondStop).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Destination')).toHaveValue('');
      } finally {
        window.requestAnimationFrame = previousRaf;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it.each(['running', 'pending'] as const)('stops a %s camera when the send dialog closes', async (state) => {
      const stop = jest.fn();
      let finish: (stream: unknown) => void = () => undefined;
      const stream = { getTracks: () => [{ stop }] };
      const getUserMedia = jest.fn(() =>
        state === 'pending'
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : Promise.resolve(stream),
      );
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const previousRaf = window.requestAnimationFrame;
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      globalWithDetector.BarcodeDetector = class {
        detect() {
          return Promise.resolve([]);
        }
      };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
      window.requestAnimationFrame = ((_callback: FrameRequestCallback) => 1) as typeof requestAnimationFrame;
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        if (state === 'running') await screen.findByTestId('passkey-send-scan');
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        if (state === 'pending') await act(async () => finish(stream));
        await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('dialog', { name: 'Send' })).not.toBeInTheDocument();
      } finally {
        window.requestAnimationFrame = previousRaf;
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('ignores a camera rejection after the send dialog closes', async () => {
      const react = jest.requireActual<typeof import('react')>('react');
      const originalUseState = react.useState;
      const staleWrite = jest.fn();
      const spy = jest.spyOn(react, 'useState').mockImplementation(((initial: unknown) => {
        const [value, setValue] = originalUseState<unknown>(initial);
        return [
          value,
          (next: unknown) => {
            if (next === 'QR scanning is not available in this browser.') staleWrite(next);
            setValue(next);
          },
        ];
      }) as typeof react.useState);
      let fail: (error: Error) => void = () => undefined;
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      globalWithDetector.BarcodeDetector = class {
        detect() {
          return Promise.resolve([]);
        }
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: () =>
            new Promise((_resolve, reject) => {
              fail = reject;
            }),
        },
      });
      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await act(async () => fail(new Error('camera denied')));
        expect(staleWrite).not.toHaveBeenCalled();
        expect(screen.queryByText('QR scanning is not available in this browser.')).not.toBeInTheDocument();
      } finally {
        spy.mockRestore();
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('explains when qr scanning is not available', () => {
      const getUserMedia = jest.fn();
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;
      delete globalWithDetector.BarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        expect(screen.getByText('QR scanning is not available in this browser.')).toBeInTheDocument();
        expect(getUserMedia).not.toHaveBeenCalled();
      } finally {
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('explains when the camera rejects the scan', async () => {
      const getUserMedia = jest.fn().mockRejectedValue(new Error('denied'));
      const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      const globalWithDetector = globalThis as { BarcodeDetector?: unknown };
      const previousDetector = globalWithDetector.BarcodeDetector;

      class MockBarcodeDetector {
        detect(): Promise<{ rawValue: string }[]> {
          return Promise.resolve([]);
        }
      }
      globalWithDetector.BarcodeDetector = MockBarcodeDetector;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
        await waitFor(() =>
          expect(screen.getByText('QR scanning is not available in this browser.')).toBeInTheDocument(),
        );
        expect(getUserMedia).toHaveBeenCalledTimes(1);
      } finally {
        if (previousDetector === undefined) delete globalWithDetector.BarcodeDetector;
        else globalWithDetector.BarcodeDetector = previousDetector;
        if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
        else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
      }
    });

    it('explains when paste has no clipboard', () => {
      const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });

      try {
        openDesk({ id: 'keys' });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'keep-typed' } });
        fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
        expect(screen.getByText('Paste is not available in this browser.')).toBeInTheDocument();
        expect(screen.getByLabelText('Destination')).toHaveValue('keep-typed');
      } finally {
        if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
        else delete (navigator as { clipboard?: Clipboard }).clipboard;
      }
    });
  });
});

describe('passkey platform helpers', () => {
  it('maps the page host onto the wallet environment', () => {
    expect(walletEnvForHost('localhost')).toBe('loc');
    expect(walletEnvForHost('127.0.0.1')).toBe('loc');
    expect(walletEnvForHost('dev.app.dfx.swiss')).toBe('dev');
    expect(String(walletEnvForHost('stg.app.dfx.swiss'))).toBe('stg');
    expect(walletEnvForHost('app.dfx.swiss')).toBe('prd');
    expect(walletEnvForHost('example.test')).toBe('prd');
  });

  it('keeps an older wallet package on the production check for the staging host', () => {
    const ids = RP_IDS as { stg?: string };
    const previous = ids.stg;
    delete ids.stg;
    try {
      expect(walletEnvForHost('stg.app.dfx.swiss')).toBe('prd');
    } finally {
      ids.stg = previous;
    }
  });

  it('explains only an unavailable platform', () => {
    expect(passkeyPlatformBlock(undefined)).toBeUndefined();
    expect(passkeyPlatformBlock({ available: true, prf: 'yes' })).toBeUndefined();
    expect(passkeyPlatformBlock({ available: false, prf: 'unknown' })).toBeUndefined();
    expect(passkeyPlatformBlock({ available: false, reason: 'no-webauthn', prf: 'unknown' })).toBe(
      'This browser has no passkey support',
    );
    expect(passkeyPlatformBlock({ available: false, reason: 'no-prf', prf: 'no' })).toBe(
      'This browser has no passkey support',
    );
    expect(passkeyPlatformBlock({ available: false, reason: 'in-app-browser', prf: 'unknown' })).toBe(
      'This browser has no passkey support',
    );
    expect(passkeyPlatformBlock({ available: false, reason: 'embedded', prf: 'unknown' })).toBe(
      'This browser has no passkey support',
    );
    expect(passkeyPlatformBlock({ available: false, reason: 'wrong-origin', prf: 'unknown' })).toBe(
      'This browser has no passkey support',
    );
    expect(passkeyPlatformBlock({ available: false, reason: 'os-too-old', prf: 'unknown', os: '17.5' })).toBe(
      'This browser has no passkey support',
    );
  });
});

describe('passkey ceremony helpers', () => {
  it('classifies dismissed, unknown, prf and platform reports', () => {
    expect(passkeyDismissed(null)).toBe(false);
    expect(passkeyDismissed('nope')).toBe(false);
    expect(passkeyDismissed(1)).toBe(false);
    expect(passkeyDismissed(namedError('TimeoutError'))).toBe(false);
    expect(passkeyDismissed(namedError('UserActivationMissingError'))).toBe(false);
    expect(passkeyDismissed(new Error('boom'))).toBe(false);
    expect(passkeyDismissed(namedError('NotAllowedError'))).toBe(true);
    expect(passkeyDismissed(namedError('AbortError'))).toBe(true);
    expect(passkeyDismissed({ code: 'ceremony-cancelled' })).toBe(true);

    expect(passkeyUnknownCredential(null)).toBe(false);
    expect(passkeyUnknownCredential('unknown credential')).toBe(false);
    expect(passkeyUnknownCredential(1)).toBe(false);
    expect(passkeyUnknownCredential({ message: 'Unknown credential' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'UNKNOWN CREDENTIAL' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'UnknownCredential', message: 'nope' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'UnknownCredential' })).toBe(true);
    expect(passkeyUnknownCredential({ code: 'unknown' })).toBe(false);
    expect(passkeyUnknownCredential({ message: 1 })).toBe(false);

    expect(passkeyPrfUnsupported(null)).toBe(false);
    expect(passkeyPrfUnsupported('no prf')).toBe(false);
    expect(passkeyPrfUnsupported(1)).toBe(false);
    expect(passkeyPrfUnsupported({ message: 'no PRF' })).toBe(true);
    expect(passkeyPrfUnsupported({ code: 'prf-unavailable' })).toBe(true);

    expect(passkeyOsTooOld(undefined)).toEqual({ key: 'This operating system cannot sign in with a passkey.' });
    expect(passkeyOsTooOld('')).toEqual({ key: 'This operating system cannot sign in with a passkey.' });
    expect(passkeyOsTooOld('   ')).toEqual({ key: 'This operating system cannot sign in with a passkey.' });
    expect(passkeyOsTooOld('17.0')).toEqual({
      key: 'This operating system ({{version}}) cannot sign in with a passkey.',
      version: '17.0',
    });
    expect(passkeyOsTooOld(' 17.0 ')).toEqual({
      key: 'This operating system ({{version}}) cannot sign in with a passkey.',
      version: '17.0',
    });

    expect(passkeyShowIosHint('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(passkeyShowIosHint('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe(true);
    expect(passkeyShowIosHint('Mozilla/5.0 (iPod touch; CPU iPhone OS 16_0 like Mac OS X)')).toBe(true);
    expect(passkeyShowIosHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(false);

    expect(passkeyPlatformView(undefined)).toBe('pending');
    expect(passkeyPlatformView({ available: false, reason: 'in-app-browser', prf: 'unknown' })).toBe('in-app');
    expect(passkeyPlatformView({ available: true, reason: 'in-app-browser', prf: 'yes' })).toBe('in-app');
    expect(passkeyPlatformView({ available: false, reason: 'os-too-old', prf: 'unknown', os: '16.0' })).toBe('os-old');
    expect(passkeyPlatformView({ available: false, reason: 'no-webauthn', prf: 'unknown' })).toBe('blocked');
    expect(passkeyPlatformView({ available: false, prf: 'unknown' })).toBe('blocked');
    expect(passkeyPlatformView({ available: false, reason: 'no-prf', prf: 'no' })).toBe('blocked');
    expect(passkeyPlatformView({ available: true, prf: 'yes' })).toBe('ready');
  });

  it('returns the generic sentence for a non-error and a blank message', () => {
    expect(passkeyMessage('nope')).toBe(PASSKEY_GENERIC_ERROR);
    expect(passkeyMessage(new Error('  '))).toBe(PASSKEY_GENERIC_ERROR);
  });
});

const OTHER_ACCOUNT = 'This Bitcoin address belongs to another DFX account. Please contact support.';
const EVM_OTHER_ACCOUNT = 'This Ethereum address belongs to another DFX account. Please contact support.';
const DESK_ACTIONS = ['Buy', 'Sell', 'Swap', 'Send', 'Receive', 'Pay'] as const;

function claimToken(claims: object): string {
  return ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.');
}

function accountToken(account: number): string {
  return claimToken({ account });
}

describe('ConnectPasskey opt-in', () => {
  beforeEach(() => {
    setOpenPasskey(undefined);
    localStorage.removeItem('dfx.wallet.currency');
    mockBuildLoginRing = () => {
      throw new Error('unexpected login ring');
    };
    jest.clearAllMocks();
    mockReloadUser.mockReset();
    mockIsUserLoading.mockReturnValue(false);
    mockPasskeyDiagnosticCalls.length = 0;
    mockLoginSignerConstructed.length = 0;
    mockLoginSignerSigns.length = 0;
    mockBitcoinAddressCalls.length = 0;
    mockTranslate.mockImplementation((_key, text, values) => interpolate(text, values));
    mockCurrency = undefined;
    mockLocale = 'en-US';
    mockLogout.mockResolvedValue(undefined);
    mockGetAuthToken.mockReturnValue(undefined);
    mockSetSession.mockResolvedValue(undefined);
    mockWalletLogin.mockImplementation(() => Promise.resolve());
    mockRevoke.mockResolvedValue({ id: 7, status: 'Lost' });
    mockCheckPasskeyPlatform.mockImplementation(() => new Promise(() => undefined));
    mockOpenInSystemBrowser.mockReset();
  });

  afterEach(() => {
    passkeySession.setPasskeySigningIn(false);
  });

  function renderPasskey(isConnect = false) {
    return render(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={WalletType.PASSKEY}
        isConnect={isConnect}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
  }

  async function openDesk(isConnect = false) {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', ring(SEED)));
    const view = renderPasskey(isConnect);
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    await screen.findByRole('button', { name: 'Buy' });
    return view;
  }

  function replacedSession(): OpenPasskey {
    const next = authResult('unlocked', ring(OTHER)) as OpenPasskey;
    next.wallet = { ...next.wallet, id: 99 };
    return next;
  }

  async function expectSigner(call: unknown[]): Promise<void> {
    const sign = call[3] as (address: string, message: string) => Promise<string>;
    expect(await sign(String(call[1]), 'message')).toBe('signature');
  }

  function loggedOutBeforeFirstLogin(): boolean {
    const loginAt = mockWalletLogin.mock.invocationCallOrder[0];
    return mockLogout.mock.invocationCallOrder.some((order) => order < loginAt);
  }

  function loggedOutAfter(callIndex: number): boolean {
    const at = mockWalletLogin.mock.invocationCallOrder[callIndex];
    return mockLogout.mock.invocationCallOrder.some((order) => order > at);
  }

  function stateUpdateWarnings(spy: jest.SpyInstance): string {
    return spy.mock.calls
      .map((args) => args.map(String).join(' '))
      .join('\n')
      .split('\n')
      .filter((line) => line.includes('unmounted') || line.includes("Can't perform a React state update"))
      .join('\n');
  }

  it.each([
    ['Buy', '/buy'],
    ['Sell', '/sell'],
    ['Swap', '/swap'],
  ] as const)(
    'logs out before signing Ethereum, Bitcoin and Ethereum for %s and opens %s without an alert',
    async (action, path) => {
      mockGetAuthToken.mockReturnValue(accountToken(7));
      await openDesk();
      fireEvent.click(screen.getByRole('button', { name: action }));
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(path));
      expect(loggedOutBeforeFirstLogin()).toBe(true);
      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(mockWalletLogin).toHaveBeenCalledTimes(3);
      expect(mockWalletLogin).toHaveBeenNthCalledWith(
        1,
        WalletType.PASSKEY,
        SEED,
        'Ethereum',
        expect.any(Function),
        undefined,
        false,
      );
      expect(mockWalletLogin).toHaveBeenNthCalledWith(
        2,
        WalletType.PASSKEY,
        BITCOIN_RECEIVE,
        'Bitcoin',
        expect.any(Function),
        undefined,
        false,
      );
      expect(mockWalletLogin).toHaveBeenNthCalledWith(
        3,
        WalletType.PASSKEY,
        SEED,
        'Ethereum',
        expect.any(Function),
        undefined,
        false,
      );
      expect(mockReloadUser).toHaveBeenCalledTimes(1);
      expect(mockReloadUser.mock.invocationCallOrder[0]).toBeGreaterThan(mockWalletLogin.mock.invocationCallOrder[2]);
      expect(mockNavigate.mock.invocationCallOrder[0]).toBeGreaterThan(mockReloadUser.mock.invocationCallOrder[0]);
      await expectSigner(mockWalletLogin.mock.calls[0]);
      await expectSigner(mockWalletLogin.mock.calls[1]);
      await expectSigner(mockWalletLogin.mock.calls[2]);
      const keys = passkeySession.getOpenPasskey()?.keys;
      expect(mockLoginSignerConstructed).toEqual([
        [keys, 'loc'],
        [keys, 'loc'],
        [keys, 'loc'],
      ]);
      expect(mockLoginSignerSigns).toEqual([
        [keys, 'evm', SEED, 'message'],
        [keys, 'bitcoin', BITCOIN_RECEIVE, 'message'],
        [keys, 'evm', SEED, 'message'],
      ]);
      expect(mockBitcoinAddressCalls).toEqual([[0, 0]]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it('keeps the sign-in flag set during each opt-in login and clears it after navigation', async () => {
    const duringLogin: boolean[] = [];
    mockGetAuthToken.mockReturnValue(accountToken(7));
    mockWalletLogin.mockImplementation(() => {
      duringLogin.push(passkeySession.isPasskeySigningIn());
      return Promise.resolve();
    });
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/buy'));
    expect(duringLogin).toEqual([true, true, true]);
    expect(passkeySession.isPasskeySigningIn()).toBe(false);
  });

  it('clears the sign-in flag after a login rejection', async () => {
    const duringLogin: boolean[] = [];
    mockWalletLogin.mockImplementation(() => {
      duringLogin.push(passkeySession.isPasskeySigningIn());
      return Promise.reject(new Error('Login failed'));
    });
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Login failed');
    expect(duringLogin).toEqual([true]);
    expect(passkeySession.isPasskeySigningIn()).toBe(false);
  });

  it('does not log out before the first login, calls onLogin and onCancel once, and does not navigate', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(mockReloadUser.mock.invocationCallOrder[0]).toBeLessThan(mockOnLogin.mock.invocationCallOrder[0]);
    expect(loggedOutBeforeFirstLogin()).toBe(false);
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('disables all six actions while the first login is pending, ignores a second Buy click, then enables them', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(7));
    let releaseLogin: () => void = () => undefined;
    mockLogout.mockImplementationOnce(() => {
      // Reaches openApp while busyRef is set, before React paints opening.
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      return Promise.resolve();
    });
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogin = resolve;
        }),
    );
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
    for (const name of DESK_ACTIONS) expect(screen.getByRole('button', { name })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseLogin();
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy' })).toBeEnabled());
    for (const name of DESK_ACTIONS) expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('disables all six actions while the DFX user is loading', async () => {
    mockIsUserLoading.mockReturnValue(true);
    await openDesk();
    for (const name of DESK_ACTIONS) expect(screen.getByRole('button', { name })).toBeDisabled();
  });

  it('keeps Settings enabled and lets its dialog open and close while the DFX user is loading', async () => {
    mockIsUserLoading.mockReturnValue(true);
    await openDesk();
    const settings = screen.getByRole('button', { name: 'Settings' });
    expect(settings).toBeEnabled();
    fireEvent.click(settings);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('enables Buy after the DFX user finishes loading and completes the opt-in', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(7));
    mockIsUserLoading.mockReturnValue(true);
    const view = await openDesk();
    expect(screen.getByRole('button', { name: 'Buy' })).toBeDisabled();
    mockIsUserLoading.mockReturnValue(false);
    view.rerender(
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={WalletType.PASSKEY}
        isConnect={false}
        onLogin={mockOnLogin}
        onCancel={mockOnCancel}
        onSwitch={mockOnSwitch}
      />,
    );
    const buy = screen.getByRole('button', { name: 'Buy' });
    expect(buy).toBeEnabled();
    fireEvent.click(buy);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/buy'));
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
  });

  it('logs out after a Bitcoin login for another account, alerts, and does not start the second Ethereum login', async () => {
    mockGetAuthToken.mockReturnValueOnce(accountToken(7)).mockReturnValueOnce(accountToken(8));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(2);
    expect(mockWalletLogin.mock.calls[1][2]).toBe('Bitcoin');
    expect(loggedOutAfter(1)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('logs out after the second Ethereum login for another account, alerts, and does not navigate', async () => {
    mockGetAuthToken
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(accountToken(8));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(mockWalletLogin.mock.calls[2][2]).toBe('Ethereum');
    expect(loggedOutAfter(2)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('logs out and alerts when the first Ethereum login fails, without a Bitcoin login or navigation', async () => {
    mockWalletLogin.mockRejectedValueOnce(new Error('Login failed'));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Login failed');
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(mockWalletLogin.mock.calls[0][2]).toBe('Ethereum');
    expect(loggedOutAfter(0)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without navigating when the EVM login returns no token', async () => {
    mockGetAuthToken.mockReturnValueOnce(undefined);
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(loggedOutAfter(0)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without navigating when the EVM login returns a token without an account', async () => {
    mockGetAuthToken.mockReturnValueOnce(claimToken({}));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(loggedOutAfter(0)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without a further login when the Bitcoin login returns no token', async () => {
    mockGetAuthToken.mockReturnValueOnce(accountToken(7)).mockReturnValueOnce(undefined);
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(screen.getByRole('alert')).not.toHaveTextContent(OTHER_ACCOUNT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(2);
    expect(loggedOutAfter(1)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without a further login when the Bitcoin login returns a non-numeric account claim', async () => {
    mockGetAuthToken.mockReturnValueOnce(accountToken(7)).mockReturnValueOnce(claimToken({ account: '7' }));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(screen.getByRole('alert')).not.toHaveTextContent(OTHER_ACCOUNT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(2);
    expect(loggedOutAfter(1)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without a further login when the last Ethereum login returns no token', async () => {
    mockGetAuthToken
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(undefined);
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(screen.getByRole('alert')).not.toHaveTextContent(OTHER_ACCOUNT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(loggedOutAfter(2)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('alerts the generic error and logs out without a further login when the last Ethereum login returns a non-numeric account claim', async () => {
    mockGetAuthToken
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(accountToken(7))
      .mockReturnValueOnce(claimToken({ account: '7' }));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(screen.getByRole('alert')).not.toHaveTextContent(OTHER_ACCOUNT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(loggedOutAfter(2)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('still shows the login error when the cleanup logout rejects', async () => {
    mockWalletLogin.mockRejectedValueOnce(new Error('Login failed'));
    mockLogout.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('logout failed'));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Login failed');
    expect(mockLogout).toHaveBeenCalledTimes(2);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not sign in when the page unmounts while the first logout is pending', async () => {
    let releaseLogout: () => void = () => undefined;
    mockLogout.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogout = resolve;
        }),
    );
    const view = await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
    expect(mockWalletLogin).not.toHaveBeenCalled();
    view.unmount();
    await act(async () => {
      releaseLogout();
      await Promise.resolve();
    });
    expect(mockWalletLogin).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('stops before the Bitcoin login after unmount, then logs out without navigating, calling onLogin, or a state update warning', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let releaseLogin: () => void = () => undefined;
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogin = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    try {
      const view = await openDesk();
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => {
        releaseLogin();
      });
      await waitFor(() => expect(loggedOutAfter(0)).toBe(true));
      expect(mockWalletLogin).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(stateUpdateWarnings(spy)).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('stops before the second Ethereum login after unmount during the Bitcoin login, then logs out without navigating, calling onLogin, or a state update warning', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let releaseBitcoin: () => void = () => undefined;
    mockWalletLogin
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseBitcoin = resolve;
          }),
      );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    try {
      const view = await openDesk();
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(2));
      expect(mockWalletLogin.mock.calls[1][2]).toBe('Bitcoin');
      view.unmount();
      await act(async () => {
        releaseBitcoin();
      });
      await waitFor(() => expect(loggedOutAfter(1)).toBe(true));
      expect(mockWalletLogin).toHaveBeenCalledTimes(2);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(stateUpdateWarnings(spy)).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('clears the sign-in flag when the form unmounts during a pending login', async () => {
    let releaseLogin: () => void = () => undefined;
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogin = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    const view = await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
    expect(passkeySession.isPasskeySigningIn()).toBe(true);
    view.unmount();
    expect(passkeySession.isPasskeySigningIn()).toBe(false);
    await act(async () => {
      releaseLogin();
    });
    await waitFor(() => expect(loggedOutAfter(0)).toBe(true));
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(passkeySession.isPasskeySigningIn()).toBe(false);
  });

  it('does not clear a sign-in flag set after its form unmounted', async () => {
    let releaseLogin: () => void = () => undefined;
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogin = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    const view = await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
    view.unmount();
    passkeySession.setPasskeySigningIn(true);
    await act(async () => {
      releaseLogin();
    });
    await waitFor(() => expect(loggedOutAfter(0)).toBe(true));
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(passkeySession.isPasskeySigningIn()).toBe(true);
    passkeySession.setPasskeySigningIn(false);
  });

  it('does not alert, navigate, or call onLogin when the page unmounts before a failed EVM login settles', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let rejectLogin: (error: Error) => void = () => undefined;
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectLogin = reject;
        }),
    );
    try {
      const view = await openDesk();
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => {
        rejectLogin(new Error('Login failed'));
        await Promise.resolve();
      });
      expect(loggedOutAfter(0)).toBe(true);
      expect(mockWalletLogin).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(stateUpdateWarnings(spy)).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not sign in when the open session is replaced while the first logout is pending', async () => {
    let releaseLogout: () => void = () => undefined;
    mockLogout.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogout = resolve;
        }),
    );
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
    act(() => setOpenPasskey(replacedSession()));
    await act(async () => {
      releaseLogout();
      await Promise.resolve();
    });
    expect(mockWalletLogin).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('logs out without navigating when the open session is replaced while the first login runs', async () => {
    let releaseLogin: () => void = () => undefined;
    mockWalletLogin.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseLogin = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(1));
    act(() => setOpenPasskey(replacedSession()));
    await act(async () => {
      releaseLogin();
    });
    await waitFor(() => expect(loggedOutAfter(0)).toBe(true));
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('logs out without navigating when the open session is replaced while the Bitcoin login runs', async () => {
    let releaseBitcoin: () => void = () => undefined;
    mockWalletLogin
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseBitcoin = resolve;
          }),
      );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(2));
    expect(mockWalletLogin.mock.calls[1][2]).toBe('Bitcoin');
    act(() => setOpenPasskey(replacedSession()));
    await act(async () => {
      releaseBitcoin();
    });
    await waitFor(() => expect(loggedOutAfter(1)).toBe(true));
    expect(mockWalletLogin).toHaveBeenCalledTimes(2);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('logs out without navigating when the page unmounts during the second Ethereum login', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let releaseThird: () => void = () => undefined;
    mockWalletLogin
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseThird = resolve;
          }),
      );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    try {
      const view = await openDesk();
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(3));
      expect(mockWalletLogin.mock.calls[2][2]).toBe('Ethereum');
      view.unmount();
      await act(async () => {
        releaseThird();
      });
      await waitFor(() => expect(loggedOutAfter(2)).toBe(true));
      expect(mockWalletLogin).toHaveBeenCalledTimes(3);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(stateUpdateWarnings(spy)).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not navigate while reloadUser is pending after three logins and navigates once to /buy after it resolves', async () => {
    let releaseReload: () => void = () => undefined;
    mockReloadUser.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseReload = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(mockReloadUser).toHaveBeenCalledTimes(1));
    expect(mockNavigate).not.toHaveBeenCalled();
    await act(async () => {
      releaseReload();
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    expect(mockNavigate).toHaveBeenCalledWith('/buy');
  });

  it('logs out after reloadUser resolves when the page unmounted while it was pending, without navigating, calling onLogin, or a state update warning', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let releaseReload: () => void = () => undefined;
    mockReloadUser.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseReload = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    try {
      const view = await openDesk();
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await waitFor(() => expect(mockReloadUser).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => {
        releaseReload();
      });
      await waitFor(() =>
        expect(
          mockLogout.mock.invocationCallOrder.some((order) => order > mockReloadUser.mock.invocationCallOrder[0]),
        ).toBe(true),
      );
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnLogin).not.toHaveBeenCalled();
      expect(stateUpdateWarnings(spy)).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('logs out without navigating when the open session is replaced while reloadUser is pending', async () => {
    let releaseReload: () => void = () => undefined;
    mockReloadUser.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseReload = resolve;
        }),
    );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockReloadUser).toHaveBeenCalledTimes(1));
    act(() => setOpenPasskey(replacedSession()));
    await act(async () => {
      releaseReload();
    });
    await waitFor(() =>
      expect(
        mockLogout.mock.invocationCallOrder.some((order) => order > mockReloadUser.mock.invocationCallOrder[0]),
      ).toBe(true),
    );
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('logs out after the third login and shows reload failed without navigating when reloadUser rejects', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(7));
    mockReloadUser.mockRejectedValueOnce(new Error('reload failed'));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('reload failed');
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(loggedOutAfter(2)).toBe(true);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('logs out without navigating when the open session is replaced during the second Ethereum login', async () => {
    let releaseThird: () => void = () => undefined;
    mockWalletLogin
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseThird = resolve;
          }),
      );
    mockGetAuthToken.mockReturnValue(accountToken(7));
    await openDesk();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockWalletLogin).toHaveBeenCalledTimes(3));
    act(() => setOpenPasskey(replacedSession()));
    await act(async () => {
      releaseThird();
    });
    await waitFor(() => expect(loggedOutAfter(2)).toBe(true));
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
  });

  it('signs Bitcoin with the mainnet login address and wipes the login ring once after success and once after a failed Bitcoin login, never the session keys', async () => {
    const wiped = jest.fn();
    const sessionWiped = jest.fn();
    const phrases: unknown[] = [];
    const loginRing = {
      bitcoinNetwork: 'mainnet',
      wipe: wiped,
      bitcoinAddress: (chain: number, index: number) => {
        mockBitcoinAddressCalls.push([chain, index]);
        return { address: 'bc1qlogin' };
      },
    };
    mockBuildLoginRing = (mnemonic: unknown) => {
      phrases.push(mnemonic);
      return loginRing;
    };
    const keys = {
      bitcoinNetwork: 'testnet4',
      mnemonic: () => 'seed phrase',
      wipe: sessionWiped,
      evm: () => ({ address: SEED }),
      bitcoinAddress: () => ({ address: BITCOIN_RECEIVE }),
      sparkIdentity: () => ({ address: SPARK_RECEIVE }),
    };
    let bitcoinLogins = 0;
    mockWalletLogin.mockImplementation((_type: unknown, _address: unknown, chain: unknown) => {
      if (chain === 'Bitcoin') {
        bitcoinLogins += 1;
        if (bitcoinLogins > 1) return Promise.reject(new Error('Bitcoin login failed'));
      }
      return Promise.resolve();
    });
    mockGetAuthToken.mockReturnValue(accountToken(7));
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    mockLogin.mockResolvedValue(authResult('unlocked', keys));
    renderPasskey();
    fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    await screen.findByRole('button', { name: 'Buy' });
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/buy'));
    expect(mockWalletLogin.mock.calls[1][1]).toBe('bc1qlogin');
    expect(mockWalletLogin.mock.calls[1][2]).toBe('Bitcoin');
    await expectSigner(mockWalletLogin.mock.calls[0]);
    await expectSigner(mockWalletLogin.mock.calls[1]);
    await expectSigner(mockWalletLogin.mock.calls[2]);
    const sessionKeys = passkeySession.getOpenPasskey()?.keys;
    expect(mockLoginSignerConstructed).toEqual([
      [sessionKeys, 'loc'],
      [loginRing, 'loc'],
      [sessionKeys, 'loc'],
    ]);
    expect(mockLoginSignerSigns).toEqual([
      [sessionKeys, 'evm', SEED, 'message'],
      [loginRing, 'bitcoin', 'bc1qlogin', 'message'],
      [sessionKeys, 'evm', SEED, 'message'],
    ]);
    expect(mockBitcoinAddressCalls).toEqual([[0, 0]]);
    expect(wiped).toHaveBeenCalledTimes(1);
    expect(sessionWiped).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitcoin login failed');
    expect(wiped).toHaveBeenCalledTimes(2);
    expect(sessionWiped).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockWalletLogin).toHaveBeenCalledTimes(5);
    expect(mockWalletLogin.mock.calls[4][1]).toBe('bc1qlogin');
    expect(phrases).toEqual(['seed phrase', 'seed phrase']);
  });

  it('does not log out or sign in when Buy is clicked for a session without keys', () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    act(() => setOpenPasskey(authResult('unlocked') as OpenPasskey));
    renderPasskey();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockWalletLogin).not.toHaveBeenCalled();
  });

  it('does not log out or sign in when Buy runs with no open session', async () => {
    await openDesk();
    const missing = jest.spyOn(passkeySession, 'getOpenPasskey').mockReturnValueOnce(undefined);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    } finally {
      missing.mockRestore();
    }
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockWalletLogin).not.toHaveBeenCalled();
  });

  it('does nothing for Buy, Sell and Swap without an app opener, and Pay does nothing without keys', () => {
    act(() => setOpenPasskey(authResult('unlocked', ring(SEED)) as OpenPasskey));
    render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockWalletLogin).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    act(() => setOpenPasskey(authResult('unlocked') as OpenPasskey));
    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('disables all six actions and settings while opening, and an open sheet ignores Escape and does not start its actions', () => {
    const onOpenApp = jest.fn();
    act(() => setOpenPasskey(authResult('unlocked', ring(SEED)) as OpenPasskey));
    const view = render(
      <PasskeyDesk opening={false} onOpenApp={onOpenApp} onCancel={mockOnCancel} onRevoked={mockOnSwitch} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    view.rerender(
      <PasskeyDesk opening={true} onOpenApp={onOpenApp} onCancel={mockOnCancel} onRevoked={mockOnSwitch} />,
    );
    for (const name of DESK_ACTIONS) expect(screen.getByRole('button', { name })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    for (const name of DESK_ACTIONS) fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(screen.getByRole('button', { name: /Check addresses/ }));
    fireEvent.click(screen.getByRole('button', { name: /Export recovery phrase/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check passkey status' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record a diagnostic' }));
    expect(onOpenApp).not.toHaveBeenCalled();
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockExport).not.toHaveBeenCalled();
    expect(mockWallets).not.toHaveBeenCalled();
    expect(mockCredentialStatus).not.toHaveBeenCalled();
    expect(mockDiagnostics).not.toHaveBeenCalled();
    expect(mockRevoke).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Receive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });

  it('logs out and shows the Ethereum account alert when a connect login switches accounts, without a Bitcoin login', async () => {
    mockGetAuthToken.mockReturnValueOnce(accountToken(1)).mockReturnValueOnce(accountToken(2));
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(EVM_OTHER_ACCOUNT);
    expect(mockWalletLogin).toHaveBeenCalledTimes(1);
    expect(mockWalletLogin.mock.calls[0][2]).toBe('Ethereum');
    expect(loggedOutAfter(0)).toBe(true);
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('completes the connect flow when the prior token and the Ethereum login are both account 1', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(1));
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() => expect(mockOnLogin).toHaveBeenCalledTimes(1));
    expect(mockWalletLogin).toHaveBeenCalledTimes(3);
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(mockReloadUser.mock.invocationCallOrder[0]).toBeLessThan(mockOnLogin.mock.invocationCallOrder[0]);
    expect(mockWalletLogin.mock.calls[1][2]).toBe('Bitcoin');
    expect(loggedOutBeforeFirstLogin()).toBe(false);
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the generic error in connect mode without a prior token and does not log in, reload, call onLogin or onCancel, or navigate', async () => {
    mockGetAuthToken.mockReturnValueOnce(undefined);
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(mockWalletLogin).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows the generic error in connect mode when the prior token has a non-numeric account claim and does not log in, reload, call onLogin or onCancel, or navigate', async () => {
    mockGetAuthToken.mockReturnValueOnce(claimToken({ account: '1' }));
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSKEY_GENERIC_ERROR);
    expect(mockWalletLogin).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows reload failed and does not call onLogin or onCancel when reloadUser rejects in connect mode', async () => {
    mockGetAuthToken.mockReturnValue(accountToken(1));
    mockReloadUser.mockRejectedValueOnce(new Error('reload failed'));
    await openDesk(true);
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('reload failed');
    expect(mockOnLogin).not.toHaveBeenCalled();
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it('opens the payment camera for Pay when the session has keys and toasts Coming soon on paste', async () => {
    const stop = jest.fn();
    const getUserMedia = jest.fn(async () => ({ getTracks: () => [{ stop }] }));
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    try {
      act(() => setOpenPasskey(authResult('unlocked', ring(SEED)) as OpenPasskey));
      const view = render(<PasskeyDesk onCancel={mockOnCancel} onRevoked={mockOnSwitch} />);
      fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
      expect(screen.getByRole('dialog', { name: 'Scan QR code' })).toBeInTheDocument();
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } }));
      await act(async () => undefined);
      fireEvent.click(screen.getByRole('button', { name: 'Paste payment link' }));
      expect(screen.getByRole('status')).toHaveTextContent('Coming soon');
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockWalletLogin).not.toHaveBeenCalled();
      view.unmount();
      expect(stop).toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaDevices', previous);
      else delete (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
    }
  });
});
