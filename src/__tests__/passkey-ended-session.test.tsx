// The way out of a DFX session of the wallet that DFX refused as ended or as one of a merged account, through the real
// desk, the real usePasskeyDfxAccount and the real orders of EVM assets (useEvmTrade): only the DFX SDK, the wallet
// context's login and the wallet SDK's signer stand in. The refused token still names the wallet's own address, so without
// a mark of it every later page would take it for the wallet's own session and never sign in again.
const mockNavigate = jest.fn();
const mockGetConfig = jest.fn();
const mockGetAccount = jest.fn();
const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockReplacesStored = jest.fn();
const mockCall = jest.fn();
const mockUseWalletApi = jest.fn();
// The DFX session of this device as the SDK reports it: the wallet's own from the start.
let mockToken: string | undefined;
let mockActiveWallet: string | undefined;
let mockSessionAddress: string | undefined;

const mockClient = {
  bitcoinSend: jest.fn(),
  syncAddresses: jest.fn(),
  walletSettings: jest.fn(),
};

// The SDK's own hooks of the sign-in and the orders run as published; only the request function below them is replaced.
jest.mock('@dfx.swiss/react/dist/hooks/api.hook', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react/dist/contexts/fiat.context', () => ({ useFiatContext: () => ({}) }));
jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  useBuy: jest.requireActual('@dfx.swiss/react/dist/hooks/buy.hook').useBuy,
  useSell: jest.requireActual('@dfx.swiss/react/dist/hooks/sell.hook').useSell,
  useUser: jest.requireActual('@dfx.swiss/react/dist/hooks/user.hook').useUser,
  useWalletApi: (token?: string) => mockUseWalletApi(token),
  useApi: () => ({ call: mockCall }),
  useAuth: jest.requireActual('@dfx.swiss/react/dist/hooks/auth.hook').useAuth,
  useUserContext: () => ({ user: undefined, isUserLoading: false }),
  useAuthContext: () => ({
    session: mockSessionAddress ? { address: mockSessionAddress } : undefined,
    getAuthToken: () => mockToken,
  }),
  useSessionContext: () => ({ isLoggedIn: mockToken !== undefined, logout: mockLogout }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: () => <div data-testid="empty-desk" />,
  StyledLoadingSpinner: () => <div data-testid="dfx-spinner" />,
  SpinnerSize: { LG: 'LG' },
  SpinnerVariant: { LIGHT_MODE: 'LIGHT_MODE' },
  AssetIconVariant: { BTC: 'BTC', ETH: 'ETH', EUR: 'EUR', CHF: 'CHF' },
  AssetIconSize: { MD: 'MEDIUM' },
  DfxAssetIcon: ({ asset }: { asset: string }) => <svg data-asset={asset} />,
}));
jest.mock('@dfx.swiss/wallet', () => {
  class LoginMessageMismatchError extends Error {}
  class LoginAutoSigner {
    sign(): string {
      return 'signature';
    }
  }
  return {
    RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
    LoginAutoSigner,
    LoginMessageMismatchError,
    checkPasskeyPlatform: jest.fn(),
    passkeyDiagnostic: (input: Record<string, unknown>) => input,
    bitcoinAccountDescriptor: () => ({ multipath: 'wpkh(x)', receive: 'wpkh(r)', change: 'wpkh(c)' }),
    bitcoinSegwitAccountKey: () => 'xpubACCOUNT',
    PASSWORD_MIN_LENGTH: 10,
    bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
    checkNewPassword: jest.fn(),
  };
});
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
    availableLanguages: [],
    language: undefined,
    changeLanguage: jest.fn(),
  }),
}));
jest.mock('../contexts/session-user.context', () => ({ useSessionUser: () => ({ user: undefined }) }));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', MAIL: 'Mail', META_MASK: 'MetaMask' },
  useWalletContext: () => ({
    login: mockLogin,
    activeWallet: mockActiveWallet,
    replacesStoredSession: (wallet: string, address: string) => mockReplacesStored(wallet, address),
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../components/home/wallet/passkey-payment', () => ({
  PASSKEY_LOCKED: 'Open your DFX Web Wallet first.',
  PASSKEY_PAYMENT_IN_FLIGHT: 'Another payment from this wallet is still being sent.',
  passkeySend: jest.fn(),
  passkeyResubmit: jest.fn(),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => mockClient,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type JSX } from 'react';
import { MemoryRouter, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import PasskeyDesk, { type WalletTradeEvm } from '../components/home/wallet/passkey-desk';
import { REPLACE_SESSION_TITLE } from '../components/home/wallet/passkey-replace-session-sheet';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { EvmLoginError, useEvmTrade } from '../components/home/wallet-trade-kit/evm-orders.hook';

const EVM_ADDRESS = '0x00000000000000000000000000000000000000e0';
const RECEIVE_ADDRESSES = Array.from({ length: 50 }, (_, index) => `bc1qreceiveaddress${index}`);
const LOGIN_ADDRESS = RECEIVE_ADDRESSES[0];

// Every token is another one, as the DFX API issues them: the wallet marks exactly the refused one.
let issued = 0;
function jwt(address: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  issued += 1;
  return `${part({ alg: 'none' })}.${part({ account: 7, address, exp: 4102444800, issued })}.x`;
}

const configuredFlags = { ...FeatureFlags };
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

let routerNavigate: NavigateFunction;
let routerLocation: Location;
function RouterProbe(): null {
  routerNavigate = useNavigate();
  routerLocation = useLocation();
  return null;
}

// Stands for the form of the page: it orders through the real hook and shows the fault it ends with.
function Trade({ kind, evm, onDone }: { kind: string; evm?: WalletTradeEvm; onDone: () => void }): JSX.Element {
  const { receiveBuy, receiveSell } = useEvmTrade(evm);
  const [result, setResult] = useState('');
  const order = () =>
    (kind === 'buy' ? receiveBuy({} as never) : receiveSell({} as never)).then(
      () => setResult('ordered'),
      (error: unknown) => setResult(error instanceof EvmLoginError ? error.fault : String(error)),
    );
  return (
    <div data-testid={`trade-${kind}`}>
      <button type="button" onClick={() => void order()}>
        Order
      </button>
      <button type="button" onClick={onDone}>
        Back to wallet
      </button>
      <p data-testid="result">{result}</p>
    </div>
  );
}

async function renderDesk(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <RouterProbe />
      <PasskeyDesk
        onCancel={jest.fn()}
        onRevoked={jest.fn()}
        trade={(kind, actions) => <Trade key={kind} kind={kind} evm={actions.evm} onDone={actions.onDone} />}
      />
    </MemoryRouter>,
  );
  await act(async () => undefined);
}

async function click(name: string, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

async function go(path: string): Promise<void> {
  await act(async () => {
    routerNavigate(path);
  });
}

const question = () => screen.queryByRole('dialog', { name: REPLACE_SESSION_TITLE });
const result = () => screen.getByTestId('result').textContent;
const sentWith = (url: string) =>
  mockCall.mock.calls.filter(([config]) => config.url === url).map(([config]) => config.token);

// DFX refuses the wallet's session when the EVM address is added with it, as the API does for `code`.
function refuseSession(token: string | undefined, code: string, statusCode = 401): void {
  mockCall.mockImplementation(async ({ url, token: used }: { url: string; token?: unknown }) => {
    if (url.startsWith('auth/signMessage')) return { message: 'login text' };
    if (url === 'user') return { accountId: 7, addresses: [], capabilities: { canAddLoginAddress: true } };
    if (url === 'auth') {
      if (used === token) throw Object.assign(new Error('refused'), { statusCode, code });
      return { accessToken: jwt(EVM_ADDRESS) };
    }
    return { id: 1 };
  });
}

const FAULTS = [
  ['SESSION_ACCOUNT_MISMATCH', 'session'],
  ['ACCOUNT_MERGED', 'merged'],
];
const KINDS = ['buy', 'sell'];
const CASES = FAULTS.flatMap(([code, fault]) => KINDS.map((kind) => [code, fault, kind]));

describe('the passkey wallet after DFX refused its session for the EVM address', () => {
  let ended: string;

  beforeEach(() => {
    FeatureFlags.walletTradePages = true;
    FeatureFlags.walletBusinessHistory = false;
    FeatureFlags.walletOfflineView = false;
    FeatureFlags.walletDataCentral = false;
    FeatureFlags.walletExpertMode = false;
    FeatureFlags.walletPullToRefresh = false;
    sessionStorage.clear();
    localStorage.clear();
    ended = jwt(LOGIN_ADDRESS);
    mockToken = ended;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    mockReplacesStored.mockReturnValue(false);
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: mockGetAccount,
      // Asked by the Send page, where Cancel leads back to from a sale.
      getBitcoinFees: () => new Promise(() => undefined),
      getBitcoinBalanceHistory: () => new Promise(() => undefined),
      getBtcPriceHistory: () => new Promise(() => undefined),
      getFiatBalances: () =>
        Promise.reject(Object.assign(new Error('off'), { statusCode: 403, code: 'WalletFeatureDisabled' })),
    }));
    mockGetConfig.mockResolvedValue({
      networks: { Bitcoin: true, Ethereum: true },
      families: { bitcoin: true, evm: true, spark: false },
    });
    mockGetAccount.mockResolvedValue({
      balance: { confirmed: 0, unconfirmed: 0, total: 0 },
      addresses: RECEIVE_ADDRESSES.slice(0, 5).map((address) => ({ address, used: false })),
      history: [],
      historyComplete: true,
      receiveIndex: 0,
      receiveAddress: RECEIVE_ADDRESSES[0],
      receiveAddressReused: false,
    });
    mockClient.bitcoinSend.mockImplementation(() => ({
      receiveAccount: () => mockGetAccount('Bitcoin', { receiveAddresses: RECEIVE_ADDRESSES }),
    }));
    mockClient.syncAddresses.mockResolvedValue(undefined);
    mockLogin.mockImplementation(async (wallet: string, address: string) => {
      mockActiveWallet = wallet;
      mockSessionAddress = address;
      mockToken = jwt(address);
    });
    mockNavigate.mockImplementation((to: string | number, options?: object) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
    setOpenPasskey({
      token: 'wallet-token',
      credentialId: 'cred',
      keys: {
        wipe: jest.fn(),
        evm: () => ({ address: EVM_ADDRESS }),
        bitcoinAddress: (_chain: number, index: number) => ({ address: `bc1qreceiveaddress${index}` }),
        bitcoinAccount: () => ({ path: "m/84'/0'/0'", xpub: 'xpubACCOUNT', fingerprint: '0badc0de' }),
      } as unknown as OpenPasskey['keys'],
      bitcoinNetwork: 'mainnet',
    });
  });

  it.each(CASES)('signs in again after %s (%s), at the next %s', async (code, fault, kind) => {
    refuseSession(ended, code);
    await renderDesk(`/wallet/${kind}`);
    await click('Order');

    // The page keeps what it says; nothing signs in without the customer going on.
    expect(result()).toBe(fault);
    expect(mockLogin).not.toHaveBeenCalled();
    await click('Back to wallet');
    expect(routerLocation.pathname).toBe('/wallet');
    expect(mockLogin).not.toHaveBeenCalled();

    await go(`/wallet/${kind}`);
    expect(question()).toBeNull();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0].slice(0, 2)).toEqual(['Passkey', LOGIN_ADDRESS]);
    // It replaces no other account's session and goes without the ended one, as after the merge of an account.
    expect(mockLogin.mock.calls[0][6]).toBe(false);
    expect(mockLogin.mock.calls[0][8]).toBe(true);
    expect(mockLogout).not.toHaveBeenCalled();

    await click('Order');
    expect(result()).toBe('ordered');
    expect(sentWith('auth')).toEqual([ended, mockToken]);

    // The new session is the wallet's own again.
    await go('/wallet');
    await go(`/wallet/${kind}`);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it.each(CASES)(
    'asks before the new sign-in after %s (%s) replaces the session another tab stored, at %s',
    async (code, _fault, kind) => {
      refuseSession(ended, code);
      await renderDesk(`/wallet/${kind}`);
      await click('Order');
      await click('Back to wallet');
      mockReplacesStored.mockReturnValue(true);

      await go(`/wallet/${kind}`);
      expect(question()).not.toBeNull();
      await click('Cancel', question() as HTMLElement);
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();

      await go(`/wallet/${kind}`);
      await click('Continue', question() as HTMLElement);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][6]).toBe(true);
      expect(mockLogin.mock.calls[0][8]).toBe(true);
      expect(screen.getByTestId(`trade-${kind}`)).toBeInTheDocument();
    },
  );

  it.each(FAULTS)(
    'leaves the page open now as it is when %s (%s) arrives after its own page was left',
    async (code, fault) => {
      refuseSession(ended, code);
      const answer = mockCall.getMockImplementation() as (config: { url: string }) => Promise<unknown>;
      let release: () => void = () => undefined;
      mockCall.mockImplementation((config: { url: string }) =>
        config.url === 'auth'
          ? new Promise<void>((resolve) => (release = resolve)).then(() => answer(config))
          : answer(config),
      );
      await renderDesk('/wallet/buy');
      await click('Order');
      expect(sentWith('auth')).toEqual([ended]);

      await go('/wallet/sell');
      await act(async () => release());
      expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
      expect(result()).toBe('');
      expect(question()).toBeNull();
      // Nor does a page opened after it sign in: nothing was marked.
      await go('/wallet');
      await go('/wallet/buy');
      expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockToken).toBe(ended);

      // The next order meets the refusal on its own page, and from there the way out is the usual one.
      mockCall.mockImplementation(answer);
      await click('Order');
      expect(result()).toBe(fault);
      await click('Back to wallet');
      await go('/wallet/buy');
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][8]).toBe(true);
    },
  );

  it.each([
    ['ACCOUNT_CANNOT_ADD_ADDRESS', 'denied', 403],
    ['LOGIN_DENIED', 'blocked', 403],
    ['IP_COUNTRY_NOT_ALLOWED', 'country', 403],
  ])('keeps the session after %s (%s), which says nothing of it', async (code, fault, statusCode) => {
    refuseSession(ended, code, statusCode);
    await renderDesk('/wallet/buy');
    await click('Order');
    expect(result()).toBe(fault);
    await click('Back to wallet');
    await go('/wallet/buy');

    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockToken).toBe(ended);
  });
});
