// The question before the passkey wallet's DFX sign-in replaces the live DFX session of another account, through the
// real desk and the real usePasskeyDfxAccount: only the DFX SDK's session, the wallet context's login and the wallet
// SDK's signer stand in. A customer signed in to DFX by mail or with a crypto wallet who uses a wallet function that
// needs the wallet's DFX account (Bank purchase, To bank, /wallet/buy, /wallet/sell, an invitation) is asked first:
// Continue signs the wallet's own account in over that session (SEC-275: replacesSession), Cancel signs nothing in or
// out and opens nothing.
const mockNavigate = jest.fn();
const mockGetConfig = jest.fn();
const mockGetAccount = jest.fn();
const mockUseWalletApi = jest.fn();
const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSignerCreated = jest.fn();
// The history grant reads the DFX token of the login: a grant asked for shows as a call of it.
const mockGetAuthToken = jest.fn();
// The wallet context's check of the token stored on this device (util/stored-session.ts).
const mockReplacesStored = jest.fn();
// The DFX API as the choice of the account asks it: the login message and whether it knows the address.
const mockCall = jest.fn();
// The signed-in DFX account as the DFX API describes it (GET /v2/user).
let mockUser: Record<string, unknown> | undefined;
let mockUserLoading = false;
// The DFX session of this device as the SDK reports it.
let mockLoggedIn = false;
let mockActiveWallet: string | undefined;
let mockSessionAddress: string | undefined;

const mockClient = {
  bitcoinSend: jest.fn(),
  syncAddresses: jest.fn(),
  walletSettings: jest.fn(),
};

// The SDK's own sign-in calls (`useAuth`) run as published; only the request function below them is replaced.
jest.mock('@dfx.swiss/react/dist/hooks/api.hook', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin' },
  useWalletApi: (token?: string) => mockUseWalletApi(token),
  useApi: () => ({ call: mockCall }),
  useAuth: jest.requireActual('@dfx.swiss/react/dist/hooks/auth.hook').useAuth,
  useUserContext: () => ({ user: mockUser, isUserLoading: mockUserLoading }),
  useAuthContext: () => ({
    session: mockSessionAddress ? { address: mockSessionAddress } : undefined,
    getAuthToken: () => mockGetAuthToken(),
  }),
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn, logout: mockLogout }),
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
    constructor(keys: unknown, env: unknown) {
      mockSignerCreated(keys, env);
    }
    sign(): Promise<string> {
      return Promise.resolve('signature');
    }
  }
  return {
    RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
    LoginAutoSigner,
    LoginMessageMismatchError,
    checkPasskeyPlatform: jest.fn(),
    passkeyDiagnostic: (input: Record<string, unknown>) => input,
    bitcoinAccountDescriptor: () => ({ multipath: 'wpkh(x)', receive: 'wpkh(r)', change: 'wpkh(c)' }),
    bitcoinSegwitAccountKey: () => 'vpubACCOUNT',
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
// The receive and send pages keep only their DFX tiles: Bank purchase and To bank.
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeyReceivePanel: (props: { onBuy?: () => void; buyDisabled?: boolean }) => (
    <button type="button" disabled={props.buyDisabled} onClick={props.onBuy}>
      Bank purchase
    </button>
  ),
  PasskeySendPanel: (props: { onSell?: () => void; sellDisabled?: boolean }) => (
    <button type="button" disabled={props.sellDisabled} onClick={props.onSell}>
      To bank
    </button>
  ),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { AddToAccountRefused, type AddToAccountRefusal } from '../util/login-address.util';
import {
  ACCOUNT_CHOICE_ADD,
  ACCOUNT_CHOICE_ADD_TEXT,
  ACCOUNT_CHOICE_SEPARATE,
  ACCOUNT_CHOICE_SEPARATE_TEXT,
  ACCOUNT_CHOICE_TITLE,
} from '../components/home/wallet/passkey-account-choice-sheet';
import { forgetFailedAdd } from '../components/home/wallet/passkey-account-question';
import PasskeyDesk from '../components/home/wallet/passkey-desk';
import {
  REPLACE_SESSION_CANCEL_TEXT,
  REPLACE_SESSION_TEXT,
  REPLACE_SESSION_TITLE,
} from '../components/home/wallet/passkey-replace-session-sheet';
import { SEPARATE_ACCOUNT_TEXT } from '../components/home/wallet/passkey-separate-account-sheet';
import {
  getOpenPasskey,
  setOpenPasskey,
  updateOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

const SESSION_KEY = 'dfx.authenticationToken';
const jwtOf = (account: number) => `x.${Buffer.from(JSON.stringify({ account })).toString('base64url')}.x`;

// The wallet's DFX login address: BIP-84 receive chain 0, index 0 of the ring below.
const LOGIN_ADDRESS = 'bcrt1qreceiveaddress0';
const RECEIVE_ADDRESSES = Array.from({ length: 50 }, (_, index) => `bcrt1qreceiveaddress${index}`);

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

function ring() {
  return {
    wipe: jest.fn(),
    evm: () => ({ address: '0x00000000000000000000000000000000000000e0' }),
    sparkIdentity: () => ({ address: 'spark1identityaddress000000' }),
    bitcoinAddress: (_chain: number, index: number) => ({ address: `bcrt1qreceiveaddress${index}` }),
    bitcoinAccount: () => ({ path: "m/84'/1'/0'", xpub: 'tpubACCOUNT', fingerprint: '0badc0de' }),
  };
}

function open(token = 'wallet-token'): OpenPasskey {
  const session = {
    token,
    credentialId: 'cred',
    keys: ring() as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest' as const,
  };
  setOpenPasskey(session);
  return session;
}

// A customer signed in to DFX by mail on this device: the live session of another account.
function mailSession(): void {
  mockLoggedIn = true;
  mockActiveWallet = 'Mail';
  mockSessionAddress = undefined;
}

// The wallet's own DFX session (signed in through the passkey wallet with its login address).
function ownSession(): void {
  mockLoggedIn = true;
  mockActiveWallet = 'Passkey';
  mockSessionAddress = LOGIN_ADDRESS;
}

async function renderDesk(path: string, invitation = false) {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <RouterProbe />
      <PasskeyDesk
        onCancel={jest.fn()}
        onRevoked={jest.fn()}
        invitation={invitation}
        trade={(kind) => <div data-testid={`trade-${kind}`} />}
        support={(page) => <div data-testid={page} />}
        referral={() => <div data-testid="referral" />}
        kyc={() => <div data-testid="kyc" />}
      />
    </MemoryRouter>,
  );
  await act(async () => undefined);
  return view;
}

async function click(name: string | RegExp, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

function question(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: REPLACE_SESSION_TITLE });
}

describe('the passkey wallet asks before its DFX sign-in replaces another account', () => {
  beforeEach(() => {
    FeatureFlags.walletTradePages = true;
    FeatureFlags.walletBusinessHistory = false;
    FeatureFlags.walletOfflineView = false;
    FeatureFlags.walletDataCentral = false;
    // Expert mode is tested in passkey-desk.test.tsx; here the wallet shows Mainnet as without it.
    FeatureFlags.walletExpertMode = false;
    FeatureFlags.walletPullToRefresh = false;
    setOpenPasskey(undefined);
    sessionStorage.clear();
    localStorage.removeItem(SESSION_KEY);
    mockCall.mockReset();
    mockUser = undefined;
    mockUserLoading = false;
    forgetFailedAdd(LOGIN_ADDRESS);
    mockLoggedIn = false;
    mockActiveWallet = undefined;
    mockSessionAddress = undefined;
    mockGetAuthToken.mockReset();
    mockReplacesStored.mockReset();
    mockReplacesStored.mockReturnValue(false);
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: mockGetAccount,
      getBitcoinFees: jest.fn(),
      getBitcoinBalanceHistory: () => new Promise(() => undefined),
      getBtcPriceHistory: () => new Promise(() => undefined),
      getFiatBalances: () =>
        Promise.reject(Object.assign(new Error('off'), { statusCode: 403, code: 'WalletFeatureDisabled' })),
    }));
    mockGetConfig.mockResolvedValue({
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
      families: { bitcoin: true, evm: false, spark: false },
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
      receiveAccount: () => mockGetAccount('BitcoinRegtest', { receiveAddresses: RECEIVE_ADDRESSES }),
    }));
    mockClient.syncAddresses.mockResolvedValue(undefined);
    // The wallet context's login: the wallet's own DFX session is live afterwards (it replaced any other).
    mockLogin.mockImplementation(async (wallet: string, address: string) => {
      mockLoggedIn = true;
      mockActiveWallet = wallet;
      mockSessionAddress = address;
    });
    mockNavigate.mockImplementation((to: string | number, options?: object) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
  });

  it('asks before Bank purchase signs in over the DFX session of another account, and Continue replaces it', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    // the question names what happens and shows nothing of the other login
    const dialog = question() as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveTextContent(REPLACE_SESSION_TEXT);
    expect(dialog).toHaveTextContent(REPLACE_SESSION_CANCEL_TEXT);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/receive');

    await click('Continue', dialog);

    expect(question()).toBeNull();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][0]).toBe('Passkey');
    expect(mockLogin.mock.calls[0][1]).toBe(LOGIN_ADDRESS);
    // SEC-275: the sign-in replaces the live session and carries only this page load's own link
    expect(mockLogin.mock.calls[0][6]).toBe(true);
    // the DFX session is replaced by the sign-in itself; the wallet ends no session on its own
    expect(mockLogout).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/buy');
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
  });

  it('does not ask again within the open wallet once a confirmed sign-in made the session its own', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/send');
    await click('To bank');
    await click('Continue', question() as HTMLElement);
    expect(routerLocation.pathname).toBe('/wallet/sell');

    await act(async () => {
      routerNavigate('/wallet/receive');
    });
    await click('Bank purchase');

    expect(question()).toBeNull();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(routerLocation.pathname).toBe('/wallet/buy');
  });

  it('Cancel signs nothing in or out, opens nothing and asks again at the next action', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/send');

    await click('To bank');
    await click('Cancel', question() as HTMLElement);

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/send');
    // the other account stays signed in as before, and the tile is free again
    expect(mockActiveWallet).toBe('Mail');
    expect(screen.getByRole('button', { name: 'To bank' })).toBeEnabled();

    // the choice is per action: nothing remembers it
    await click('To bank');
    expect(question()).not.toBeNull();
  });

  it.each([
    ['the X', (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('%s cancels like Cancel', async (_name, close) => {
    mailSession();
    open();
    await renderDesk('/wallet/receive');
    await click('Bank purchase');

    await act(async () => {
      close(question() as HTMLElement);
    });

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/receive');
  });

  it('asks on a trade page reached by its address, and Cancel leads back to its parent without a sign-in', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/buy');

    const dialog = question() as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(screen.queryByTestId('trade-buy')).toBeNull();

    await click('Cancel', dialog);

    expect(mockLogin).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/receive');
    expect(question()).toBeNull();
  });

  it('leaving the page closes the question as a cancel', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/sell');
    expect(question()).not.toBeNull();

    await act(async () => {
      routerNavigate('/wallet');
    });

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet');
  });

  it('another passkey closes the question as a cancel; a change of the same session keeps it', async () => {
    mailSession();
    open();
    await renderDesk('/wallet/receive');
    await click('Bank purchase');

    await act(async () => {
      updateOpenPasskey(getOpenPasskey() as OpenPasskey, { receiveIndex: 1 });
    });
    expect(question()).not.toBeNull();

    await act(async () => {
      open('another-wallet-token');
    });

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('an invitation link asks before its sign-in replaces the other account, and Cancel leaves it due', async () => {
    mailSession();
    open();
    await renderDesk('/wallet', true);

    const dialog = question() as HTMLElement;
    expect(dialog).not.toBeNull();
    await click('Cancel', dialog);

    expect(mockLogin).not.toHaveBeenCalled();
    expect(question()).toBeNull();
    // not asked again for this passkey; the next wallet function that signs in carries the invitation
    await act(async () => undefined);
    expect(question()).toBeNull();
  });

  it('an invitation link signs in over the other account after Continue', async () => {
    mailSession();
    open();
    await renderDesk('/wallet', true);

    await click('Continue', question() as HTMLElement);

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
    expect(routerLocation.pathname).toBe('/wallet');
  });

  it('does not ask without a live DFX session', async () => {
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    expect(question()).toBeNull();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][6]).toBe(false);
    expect(routerLocation.pathname).toBe('/wallet/buy');
  });

  it("does not ask over the wallet's own DFX session and signs nothing in", async () => {
    ownSession();
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/buy');
  });

  // Point 1 of the review: this tab's SDK has no session, another tab stored the mail account's.
  it('asks before Bank purchase replaces a session another tab stored', async () => {
    mockReplacesStored.mockReturnValue(true);
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    expect(question()).not.toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    await click('Continue', question() as HTMLElement);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
  });

  // Point 2 of the review: a session stored between the desk's check and the sign-in (another tab, the same moment).
  // connect refuses it; the desk stops quietly: no sign-in, no history grant, no page, no message.
  it('stops without a sign-in, a grant or a page when connect refuses a session stored after the check', async () => {
    mockReplacesStored.mockReturnValueOnce(false).mockReturnValue(true);
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
    expect(mockGetAuthToken).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/receive');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeEnabled();
  });

  it('a trade page that signs in on its own goes back to its parent when connect refuses', async () => {
    mockReplacesStored.mockReturnValueOnce(false).mockReturnValue(true);
    open();
    await renderDesk('/wallet/sell');

    expect(question()).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockGetAuthToken).not.toHaveBeenCalled();
    expect(routerLocation.pathname).toBe('/wallet/send');
  });

  it('asks over the session of another crypto wallet as well', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'MetaMask';
    mockSessionAddress = '0x00000000000000000000000000000000000000aa';
    open();
    await renderDesk('/wallet/receive');

    await click('Bank purchase');

    expect(question()).not.toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // The DFX API lets the signed-in account take a further login address and does not know the wallet's yet.
  describe('a wallet DFX does not know chooses its account', () => {
    function joinableSession(account = 7): void {
      mailSession();
      mockGetAuthToken.mockReturnValue(jwtOf(account));
      localStorage.setItem(SESSION_KEY, jwtOf(account));
      mockUser = { accountId: account, mail: 'jane@example.com', capabilities: { canAddLoginAddress: true } };
    }

    function addressStatus(answer: () => Promise<unknown>): void {
      mockCall.mockImplementation(({ url }: { url: string }) =>
        url === 'auth/addressStatus' ? answer() : Promise.resolve({ message: 'login text' }),
      );
    }

    const choice = () => screen.queryByRole('dialog', { name: ACCOUNT_CHOICE_TITLE });
    const separateSheet = () => screen.queryByRole('dialog', { name: ACCOUNT_CHOICE_SEPARATE });

    // The desk renders again with the DFX session as the SDK reports it now.
    async function rerenderDesk(): Promise<void> {
      await act(async () => {
        updateOpenPasskey(getOpenPasskey() as OpenPasskey, { receiveIndex: 1 });
      });
    }

    // Add to this account while the DFX session ends: DFX refuses, and no session is left.
    async function refusedWithoutSession(): Promise<void> {
      const login = held<void>();
      await renderDesk('/wallet/buy');
      mockLogin.mockReturnValueOnce(login.promise);
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);
      mockLoggedIn = false;
      mockGetAuthToken.mockReturnValue(undefined);
      mockUser = undefined;
      await rerenderDesk();
      await act(async () => login.reject(new AddToAccountRefused('session-changed', false)));
    }

    // Holds an answer back until the test gives it.
    function held<T>() {
      let resolve: (value: T) => void = () => undefined;
      let reject: (error: unknown) => void = () => undefined;
      const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      return { promise, resolve, reject };
    }

    beforeEach(() => {
      joinableSession();
      addressStatus(async () => ({ known: false }));
      open();
    });

    it.each([
      ['/wallet/buy', 'trade-buy'],
      ['/wallet/sell', 'trade-sell'],
      ['/wallet/kyc', 'kyc'],
      ['/wallet/referral', 'referral'],
      ['/wallet/support', 'support'],
      ['/wallet/support/new', 'support-new'],
      ['/wallet/support/ticket', 'support-ticket'],
    ])('on %s, and Add to this account signs in with the account shown', async (path, content) => {
      await renderDesk(path);

      const dialog = choice() as HTMLElement;
      expect(dialog).toHaveTextContent('j***@example.com');
      expect(dialog).not.toHaveTextContent('jane');
      expect(dialog).toHaveTextContent(ACCOUNT_CHOICE_ADD_TEXT);
      expect(dialog).toHaveTextContent(ACCOUNT_CHOICE_SEPARATE_TEXT);
      expect(question()).toBeNull();
      expect(mockLogin).not.toHaveBeenCalled();

      await click(ACCOUNT_CHOICE_ADD, dialog);

      expect(choice()).toBeNull();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][8]).toBe(false);
      expect(mockLogin.mock.calls[0][9]).toMatchObject({ accountId: 7, token: jwtOf(7) });
      expect(screen.getByTestId(content)).toBeInTheDocument();
      expect(routerLocation.pathname).toBe(path);
    });

    it.each([
      ['Bank purchase', '/wallet/receive', '/wallet/buy'],
      ['To bank', '/wallet/send', '/wallet/sell'],
    ])('at %s, and Open a separate account signs in as Continue does', async (tile, from, to) => {
      await renderDesk(from);
      await click(tile);
      await click(ACCOUNT_CHOICE_SEPARATE, choice() as HTMLElement);

      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0]).toHaveLength(9);
      expect(mockLogin.mock.calls[0][6]).toBe(true);
      expect(mockLogin.mock.calls[0][8]).toBe(true);
      expect(routerLocation.pathname).toBe(to);
    });

    it('chooses nothing for the customer', async () => {
      await renderDesk('/wallet/buy');
      const dialog = choice() as HTMLElement;
      const add = within(dialog).getByRole('button', { name: ACCOUNT_CHOICE_ADD });
      const separate = within(dialog).getByRole('button', { name: ACCOUNT_CHOICE_SEPARATE });

      // the dialog itself has the focus, so Enter confirms neither, and the two look alike
      expect(dialog).toHaveFocus();
      expect(add.className).toBe(separate.className);
      expect(add).toHaveAccessibleDescription(ACCOUNT_CHOICE_ADD_TEXT);
      expect(separate).toHaveAccessibleDescription(ACCOUNT_CHOICE_SEPARATE_TEXT);
    });

    it.each([
      ['Cancel', (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))],
      ['the X', (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))],
      ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ])('%s signs nothing in and keeps the open session', async (_name, close) => {
      await renderDesk('/wallet/buy');
      await act(async () => {
        close(choice() as HTMLElement);
      });

      expect(choice()).toBeNull();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBe(jwtOf(7));
      expect(routerLocation.pathname).toBe('/wallet/receive');
    });

    it('asks as before for a wallet DFX knows', async () => {
      addressStatus(async () => ({ known: true }));
      await renderDesk('/wallet/buy');

      expect(choice()).toBeNull();
      expect(question()).not.toBeNull();
      await click('Continue', question() as HTMLElement);
      expect(mockLogin.mock.calls[0]).toHaveLength(9);
      expect(mockLogin.mock.calls[0][8]).toBe(true);
    });

    it.each([
      ['no capability', {}],
      ['the capability off', { canAddLoginAddress: false }],
      ['a malformed capability', { canAddLoginAddress: 'true' }],
    ])('asks as before, without a request, with %s', async (_name, capabilities) => {
      mockUser = { ...mockUser, capabilities };
      await renderDesk('/wallet/buy');

      expect(choice()).toBeNull();
      expect(question()).not.toBeNull();
      expect(mockCall).not.toHaveBeenCalled();
    });

    it('an invitation asks as before, without a request', async () => {
      await renderDesk('/wallet', true);

      expect(choice()).toBeNull();
      expect(question()).not.toBeNull();
      expect(mockCall).not.toHaveBeenCalled();
    });

    it.each([
      ['the network', () => Promise.reject(Object.assign(new Error('down'), { statusCode: 0 }))],
      ['a refusal', () => Promise.reject(Object.assign(new Error('refused'), { statusCode: 400 }))],
      ['a malformed answer', () => Promise.resolve({})],
    ])('signs nothing in when DFX cannot say whether it knows the wallet: %s', async (_name, answer) => {
      addressStatus(answer);
      await renderDesk('/wallet/buy');

      expect(choice()).toBeNull();
      expect(question()).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(mockLogin).not.toHaveBeenCalled();

      addressStatus(async () => ({ known: false }));
      await click('Try again');
      expect(choice()).not.toBeNull();
    });

    it('asks nothing for a page left while DFX was asked', async () => {
      const status = held<unknown>();
      addressStatus(() => status.promise);
      await renderDesk('/wallet/buy');
      await act(async () => {
        routerNavigate('/wallet');
      });
      await act(async () => status.resolve({ known: false }));

      expect(choice()).toBeNull();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(routerLocation.pathname).toBe('/wallet');
    });

    it('offers the account signed in now when the session changed after the question', async () => {
      await renderDesk('/wallet/buy');
      mockLogin.mockRejectedValueOnce(new AddToAccountRefused('session-changed', false));
      joinableSession(8);
      await act(async () => {
        updateOpenPasskey(getOpenPasskey() as OpenPasskey, { receiveIndex: 1 });
      });
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);

      const again = choice() as HTMLElement;
      expect(within(again).getByRole('alert')).toHaveTextContent('Your DFX login changed or ended');
      expect(mockLogin).toHaveBeenCalledTimes(1);

      await click(ACCOUNT_CHOICE_ADD, again);
      expect(mockLogin.mock.calls[1][9]).toMatchObject({ accountId: 8, token: jwtOf(8) });
    });

    it.each<[AddToAccountRefusal, string]>([
      ['session-changed', 'Your DFX login changed or ended'],
      ['account-merged', 'was merged with another one'],
      ['not-allowed', 'cannot be added to your DFX account'],
    ])('opens a separate account only by its name when the DFX API refuses: %s', async (reason, notice) => {
      await renderDesk('/wallet/buy');
      mockLogin.mockRejectedValueOnce(new AddToAccountRefused(reason, true));
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);

      // that account is not offered again
      expect(choice()).toBeNull();
      expect(question()).toBeNull();
      const dialog = separateSheet() as HTMLElement;
      expect(within(dialog).getByRole('alert')).toHaveTextContent(notice);
      expect(dialog).toHaveTextContent(ACCOUNT_CHOICE_SEPARATE_TEXT);
      expect(dialog).toHaveTextContent(REPLACE_SESSION_CANCEL_TEXT);
      expect(dialog).toHaveFocus();
      expect(mockLogin).toHaveBeenCalledTimes(1);

      await click('Cancel', dialog);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(routerLocation.pathname).toBe('/wallet/receive');
    });

    it('asks as for every known wallet when DFX has linked it to another account', async () => {
      await renderDesk('/wallet/buy');
      mockLogin.mockRejectedValueOnce(new AddToAccountRefused('address-linked', true));
      addressStatus(async () => ({ known: true }));
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);

      expect(choice()).toBeNull();
      expect(within(question() as HTMLElement).getByRole('alert')).toHaveTextContent(
        'already belongs to another DFX account',
      );
      expect(mockLogin).toHaveBeenCalledTimes(1);
      await click('Continue', question() as HTMLElement);
      expect(mockLogin).toHaveBeenCalledTimes(2);
      expect(mockLogin.mock.calls[1][8]).toBe(true);
    });

    describe('while the user of the open session still loads', () => {
      const loaded = { accountId: 7, mail: 'jane@example.com' };

      beforeEach(() => {
        mockUser = undefined;
        mockUserLoading = true;
      });

      async function endLoad(user?: Record<string, unknown>): Promise<void> {
        mockUser = user;
        mockUserLoading = false;
        await rerenderDesk();
      }

      it('waits for it and then offers the choice', async () => {
        await renderDesk('/wallet/buy');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mockCall).not.toHaveBeenCalled();
        expect(mockLogin).not.toHaveBeenCalled();

        await endLoad({ ...loaded, capabilities: { canAddLoginAddress: true } });
        expect(choice()).toHaveTextContent('j***@example.com');
        expect(question()).toBeNull();
      });

      it.each<[string, Record<string, unknown> | undefined]>([
        ['ends without the capability', loaded],
        ['fails', undefined],
      ])('asks as before, without a request, when the load %s', async (_name, user) => {
        await renderDesk('/wallet/buy');
        expect(question()).toBeNull();

        await endLoad(user);
        expect(choice()).toBeNull();
        expect(question()).not.toBeNull();
        expect(mockCall).not.toHaveBeenCalled();
      });

      it('asks nothing for a page left meanwhile', async () => {
        await renderDesk('/wallet/buy');
        await act(async () => {
          routerNavigate('/wallet');
        });
        await endLoad({ ...loaded, capabilities: { canAddLoginAddress: true } });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mockLogin).not.toHaveBeenCalled();
      });

      it('signs in without a question when the session ended meanwhile', async () => {
        await renderDesk('/wallet/buy');
        mockLoggedIn = false;
        await endLoad();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mockLogin).toHaveBeenCalledTimes(1);
        expect(mockLogin.mock.calls[0][6]).toBe(false);
      });
    });

    describe('after the add failed for the moment and the session ended', () => {
      beforeEach(async () => {
        await renderDesk('/wallet/buy');
        mockLogin.mockRejectedValueOnce(Object.assign(new Error('down'), { statusCode: 503 }));
        await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);
        mockLoggedIn = false;
        mockGetAuthToken.mockReturnValue(undefined);
        mockUser = undefined;
        await rerenderDesk();
      });

      it('opens a separate account after Try again only by its name', async () => {
        await click('Try again');
        const dialog = separateSheet() as HTMLElement;
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Your DFX login changed or ended');
        expect(dialog).toHaveTextContent(SEPARATE_ACCOUNT_TEXT);
        expect(mockLogin).toHaveBeenCalledTimes(1);

        await click(ACCOUNT_CHOICE_SEPARATE, dialog);
        expect(mockLogin).toHaveBeenCalledTimes(2);
        expect(mockLogin.mock.calls[1]).toHaveLength(9);
        expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
      });

      it('asks at the next action as well, and Cancel signs nothing in', async () => {
        await act(async () => {
          routerNavigate('/wallet/receive');
        });
        await click('Bank purchase');
        await click('Cancel', separateSheet() as HTMLElement);
        expect(separateSheet()).toBeNull();
        expect(mockLogin).toHaveBeenCalledTimes(1);
        expect(routerLocation.pathname).toBe('/wallet/receive');
      });

      it('signs a wallet in that DFX knows by now', async () => {
        addressStatus(async () => ({ known: true }));
        await click('Try again');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mockLogin).toHaveBeenCalledTimes(2);
        expect(mockLogin.mock.calls[1]).toHaveLength(9);
      });
    });

    describe('after a refused add no session is left', () => {
      it('says why and opens a separate account only after a click that names it', async () => {
        await refusedWithoutSession();
        const dialog = separateSheet() as HTMLElement;
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Your DFX login changed or ended');
        expect(dialog).toHaveTextContent(SEPARATE_ACCOUNT_TEXT);
        expect(dialog).not.toHaveTextContent(REPLACE_SESSION_CANCEL_TEXT);
        expect(mockLogin).toHaveBeenCalledTimes(1);

        await click(ACCOUNT_CHOICE_SEPARATE, dialog);
        expect(mockLogin).toHaveBeenCalledTimes(2);
        expect(mockLogin.mock.calls[1]).toHaveLength(9);
        expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
      });

      it('asks again at the next action after the page was left without an answer', async () => {
        await refusedWithoutSession();
        await act(async () => {
          routerNavigate('/wallet/receive');
        });
        expect(separateSheet()).toBeNull();

        await click('Bank purchase');
        expect(separateSheet()).toHaveTextContent('Your DFX login changed or ended');
        expect(mockLogin).toHaveBeenCalledTimes(1);
      });

      it('signs in as before at the next action once the customer cancelled', async () => {
        await refusedWithoutSession();
        await click('Cancel', separateSheet() as HTMLElement);
        expect(mockLogin).toHaveBeenCalledTimes(1);
        expect(routerLocation.pathname).toBe('/wallet/receive');

        await click('Bank purchase');
        expect(separateSheet()).toBeNull();
        expect(mockLogin).toHaveBeenCalledTimes(2);
      });

      it('asks again when the sign-in to the separate account failed', async () => {
        await refusedWithoutSession();
        mockLogin.mockRejectedValueOnce(Object.assign(new Error('down'), { statusCode: 503 }));
        await click(ACCOUNT_CHOICE_SEPARATE, separateSheet() as HTMLElement);
        await click('Try again');
        expect(separateSheet()).not.toBeNull();
        expect(mockLogin).toHaveBeenCalledTimes(2);
      });

      it('only says why when DFX knows the wallet by now', async () => {
        const statuses = [false, true];
        addressStatus(async () => ({ known: statuses.shift() }));
        await refusedWithoutSession();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('Your DFX login changed or ended');
        expect(mockLogin).toHaveBeenCalledTimes(1);
        expect(routerLocation.pathname).toBe('/wallet/receive');
      });
    });

    it('asks nothing again on a page left while DFX refused', async () => {
      const login = held<void>();
      await renderDesk('/wallet/buy');
      mockLogin.mockReturnValueOnce(login.promise);
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);
      await act(async () => {
        routerNavigate('/wallet');
      });
      await act(async () => login.reject(new AddToAccountRefused('not-allowed', true)));

      expect(choice()).toBeNull();
      expect(question()).toBeNull();
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(routerLocation.pathname).toBe('/wallet');
    });

    it.each([
      ['no connection', { statusCode: 503 }],
      ['an account that is being changed', { statusCode: 409, code: 'ACCOUNT_UPDATE_IN_PROGRESS' }],
      ['a conflict without a code', { statusCode: 409 }],
      ['too many requests', { statusCode: 429 }],
    ])('shows a failed sign-in as every other one, and Try again asks afresh: %s', async (_name, failure) => {
      await renderDesk('/wallet/buy');
      mockLogin.mockRejectedValueOnce(Object.assign(new Error('failed'), failure));
      await click(ACCOUNT_CHOICE_ADD, choice() as HTMLElement);

      expect(screen.getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(screen.queryByRole('dialog')).toBeNull();
      const requests = mockCall.mock.calls.length;
      await click('Try again');
      expect(mockCall.mock.calls.length).toBeGreaterThan(requests);
      expect(choice()).not.toBeNull();
      expect(within(choice() as HTMLElement).queryByRole('alert')).toBeNull();
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });
  });
});
